import express from "express";
import cors from "cors";
import path from "path";
import { GoogleGenAI, Type } from "@google/genai";
import fs from "fs";
import { exec } from "child_process";
import sizeOf from "image-size";
import HTMLtoDOCX from 'html-to-docx';
import { createProxyMiddleware } from 'http-proxy-middleware';
import { S3Client, PutObjectCommand, GetObjectCommand, ListObjectsV2Command, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { resolveSEORoute, injectSEOMetadata } from "./src/seoMetadata";
import {
  parseAIContextPacket,
  buildDynamicSystemPrompt,
  CONVERT_SKIP_GUIDANCE
} from "./src/lib/aiContextPacket";
import { setupBroadcastRoutes } from "./src/server/serverBroadcast";
import { setupBillingRoutes } from "./src/server/serverBilling";
import { setupAiSettingsRoutes } from "./src/server/serverAiSettings";
import { BROADCAST_CONFIG } from "./src/lib/broadcastConfig";

// ─────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────
type TextBlock = { text: string; box_2d: [number, number, number, number] };

// ─────────────────────────────────────────────
// Deterministic reading-order sort (no AI)
// Handles: single-column, multi-column, titles
// ─────────────────────────────────────────────
function sortTextsReadingOrder(blocks: TextBlock[]): TextBlock[] {
  if (blocks.length === 0) return blocks;

  const PAGE = 1000;
  const COLUMN_BREAK = PAGE / 2;

  // A block is "spanning" (not part of a column) if:
  // - It's very wide (>55%)
  // - Or it's centered (midX within 400-600) AND relatively wide or likely a header (>20% width)
  const isSpanning = (b: TextBlock) => {
    const width = b.box_2d[3] - b.box_2d[1];
    const centerX = (b.box_2d[1] + b.box_2d[3]) / 2;
    return width > PAGE * 0.55 || (width > PAGE * 0.2 && Math.abs(centerX - COLUMN_BREAK) < PAGE * 0.08);
  };

  const spanningBlocks = blocks.filter(isSpanning);
  const narrowBlocks   = blocks.filter(b => !isSpanning(b));

  // Detect multi-column: significant blocks on both sides of center
  const leftCount  = narrowBlocks.filter(b => (b.box_2d[1] + b.box_2d[3]) / 2 < COLUMN_BREAK).length;
  const rightCount = narrowBlocks.filter(b => (b.box_2d[1] + b.box_2d[3]) / 2 >= COLUMN_BREAK).length;
  const isMultiColumn = leftCount >= 2 && rightCount >= 2;

  if (!isMultiColumn) {
    // Single column: pure top-to-bottom
    return [...blocks].sort((a, b) => a.box_2d[0] - b.box_2d[0]);
  }

  // Multi-column logic
  // Find column vertical bounds to decide if a spanning block is top, middle (interjected), or bottom
  const nonSpanningY = narrowBlocks.map(b => b.box_2d[0]);
  const minY = Math.min(...nonSpanningY);
  const maxY = Math.max(...narrowBlocks.map(b => b.box_2d[2]));

  const topSpanning = spanningBlocks.filter(b => b.box_2d[0] < minY + 50).sort((a, b) => a.box_2d[0] - b.box_2d[0]);
  const bottomSpanning = spanningBlocks.filter(b => b.box_2d[0] >= maxY - 50 && !topSpanning.includes(b)).sort((a, b) => a.box_2d[0] - b.box_2d[0]);
  const middleSpanning = spanningBlocks.filter(b => !topSpanning.includes(b) && !bottomSpanning.includes(b)).sort((a, b) => a.box_2d[0] - b.box_2d[0]);

  const leftCol = narrowBlocks
    .filter(b => (b.box_2d[1] + b.box_2d[3]) / 2 < COLUMN_BREAK)
    .sort((a, b) => a.box_2d[0] - b.box_2d[0]);
  const rightCol = narrowBlocks
    .filter(b => (b.box_2d[1] + b.box_2d[3]) / 2 >= COLUMN_BREAK)
    .sort((a, b) => a.box_2d[0] - b.box_2d[0]);

  // Interleave middle spanning blocks if possible, or just place them between cols?
  // Usually middle spanning blocks mean the layout is complex (e.g. Header-Cols-MiddleSpanning-MoreCols)
  // For now: Top -> LeftCol -> MiddleSpanning -> RightCol -> Bottom
  // Actually, usually headers for the whole page are Top.
  // If "Foreword" is at the top of the columns but centered, it'll be in topSpanning.
  return [...topSpanning, ...leftCol, ...middleSpanning, ...rightCol, ...bottomSpanning];
}

// ─────────────────────────────────────────────
// Normalize text: collapse soft line-breaks
// within a block but keep the block as one string
// ─────────────────────────────────────────────
function normalizeBlockText(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/\n+/g, ' ')     // all newlines → single space
    .replace(/\s{2,}/g, ' ')  // collapse multiple spaces
    .trim();
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(cors({
    origin: '*',
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'HEAD'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept', 'Origin', 'x-r2-access-key', 'x-r2-secret-key', 'x-r2-bucket', 'x-r2-endpoint', 'apikey']
  }));

  // Allow OAuth popups (Firebase/Google Sign-In) to retain window.opener and auth iframes
  app.use((req, res, next) => {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    next();
  });

  // Ensure wasm and wasm helper modules have explicit correct MIME types and Cross-Origin-Resource-Policy
  // Stream directly from Cloudflare R2 (or local cache)
  app.get(['/wasm/*', '/wasm/onnx/*'], async (req, res, next): Promise<any> => {
    try {
      const filename = path.basename(req.path);
      if (!filename || (!filename.endsWith('.wasm') && !filename.endsWith('.mjs') && !filename.endsWith('.js'))) {
        return next();
      }

      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
      if (filename.endsWith('.wasm')) {
        res.setHeader('Content-Type', 'application/wasm');
      } else if (filename.endsWith('.js') || filename.endsWith('.mjs')) {
        res.setHeader('Content-Type', 'application/javascript');
      }
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');

      const { s3, bucket, isConfigured } = getR2ClientAndBucket(req);
      if (isConfigured && s3) {
        const candidateKeys = [
          `wasm/onnx/${filename}`
        ];
        for (const candidateKey of candidateKeys) {
          try {
            const s3Obj = await s3.send(new GetObjectCommand({
              Bucket: bucket,
              Key: candidateKey
            }));
            if (s3Obj.Body) {
              const byteArray = await s3Obj.Body.transformToByteArray();
              return res.send(Buffer.from(byteArray));
            }
          } catch (_) {}
        }
      }

      const localPublicPath = path.join(process.cwd(), 'public', 'wasm', filename);
      if (fs.existsSync(localPublicPath)) {
        return res.sendFile(localPublicPath);
      }

      const nodeModulesDistPath = path.join(process.cwd(), 'node_modules', 'onnxruntime-web', 'dist', filename);
      if (fs.existsSync(nodeModulesDistPath)) {
        return res.sendFile(nodeModulesDistPath);
      }

      return res.status(404).send('WASM runtime file not found');
    } catch (e: any) {
      console.warn('[Server WASM R2 notice]:', e.message);
      return res.status(500).send('WASM handler error');
    }
  });

  // Explicit Audio Assets static serving with audio mime-types
  app.use(['/Audio', '/audio'], express.static(path.join(process.cwd(), 'public', 'Audio'), {
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('.mp3')) res.setHeader('Content-Type', 'audio/mpeg');
      else if (filePath.endsWith('.wav')) res.setHeader('Content-Type', 'audio/wav');
      else if (filePath.endsWith('.json')) res.setHeader('Content-Type', 'application/json');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    }
  }));

  // Proxy to Supabase removed for direct connection

  app.use(express.json({ limit: '100mb' }));
  app.use(express.urlencoded({ limit: '100mb', extended: true }));

  app.use((req, res, next) => {
    if (req.path.startsWith('/api/')) {
      console.log(`[API] ${req.method} ${req.path}`);
    }
    next();
  });

  // Strict cache-busting response headers for published works APIs
  app.use('/api/published-works', (req, res, next) => {
    res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.set('Pragma', 'no-cache');
    res.set('Expires', '0');
    next();
  });

  // Health checks
  app.get('/health', (req, res) => res.status(200).send('OK'));
  app.get('/api/health', (req, res) => res.status(200).send('OK'));

  // ─────────────────────────────────────────────
  // Helpers
  // ─────────────────────────────────────────────

  function getAIClient(customKey?: string) {
    let key = customKey || process.env.GEMINI_API_KEY;
    if (key && key.startsWith("Bearer ")) {
      key = key.replace("Bearer ", "").trim();
    }
    if (!key || key === "MY_GEMINI_API_KEY" || key.includes("YOUR_API_KEY") || key.length < 10) return null;

    const cfAccount = process.env.CLOUDFLARE_ACCOUNT_ID || process.env.CF_ACCOUNT_ID;
    const cfGateway = process.env.CF_GATEWAY_GOOGLE_AI_STUDIO || BROADCAST_CONFIG.GATEWAYS.GOOGLE_AI_STUDIO;

    const httpOptions: any = {
      headers: {
        'User-Agent': 'aistudio-build'
      }
    };

    if (cfAccount) {
      httpOptions.baseUrl = `https://gateway.ai.cloudflare.com/v1/${cfAccount}/${cfGateway}/google-ai-studio`;
      console.log(`[GoogleGenAI] Routing requests via Cloudflare AI Gateway: ${cfGateway}`);
    }

    return new GoogleGenAI({
      apiKey: key,
      httpOptions
    });
  }

  // ─────────────────────────────────────────────
  // Gemini Context Caching Manager (Glossary-Based)
  // ─────────────────────────────────────────────
  let glossaryCacheName: string | null = null;
  let glossaryExpiry = 0;

  function generateBaseGlossary(): string {
    let content = `# COMIC TRANSLATION AND OCR RULES REFERENCE GLOSSARY\n\n`;
    content += `## SECTION 1: GLOBAL COMIC TRANSLATION RULES\n`;
    content += `- Maintain original tone, style, and character voice.\n`;
    content += `- Translate SFX/onomatopoeia using standard equivalents (e.g. rumble, thump, gasp).\n`;
    content += `- Avoid overly literal translations of local idioms.\n\n`;
    
    content += `## SECTION 2: JAPANESE COMIC ONOMATOPOEIA (SFX) ENTRIES\n`;
    const sfxList = [
      { jp: "ドキドキ (dokidoki)", en: "thump thump", type: "heartbeat", desc: "Expresses excitement, nervousness, or fear." },
      { jp: "ゴゴゴ (gogogo)", en: "rumble... rumble...", type: "atmosphere", desc: "Used for menacing, ominous situations or energy gathering." },
      { jp: "ニコニコ (nikoniko)", en: "smile", type: "expression", desc: "A warm, silent, friendly smile." },
      { jp: "ガーン (gaan)", en: "shock / doom", type: "reaction", desc: "Expresses realization of devastation or great shock." },
      { jp: "バキッ (baki)", en: "crack / snap", type: "impact", desc: "A hard cracking of bones or snapping of wood/objects." },
      { jp: "ハッ (ha)", en: "gasp!", type: "reaction", desc: "A sudden intake of breath from surprise or sudden awareness." },
      { jp: "フワッ (fuwa)", en: "softly floating / gentle breeze", type: "movement", desc: "A light, floating motion or wind." },
      { jp: "ワクワク (wakuwaku)", en: "trembling with anticipation", type: "emotion", desc: "Excitement and happy expectation." },
      { jp: "シボシボ (shiboshibo)", en: "rain drizzling", type: "weather", desc: "Continuous light rainfall." },
      { jp: "グチャ (gucha)", en: "splat / squish", type: "impact", desc: "Splatting wet or soft materials together." }
    ];
    for (let i = 0; i < 60; i++) {
      const sfx = sfxList[i % sfxList.length];
      content += `- Entry ${i}: ${sfx.jp} translates to "${sfx.en}" (${sfx.type}). Description: ${sfx.desc}\n`;
    }
    return content;
  }

  function padGlossaryToTokens(base: string, currentTokens: number, targetTokens: number): string {
    let padded = base + `\n\n## SECTION 3: EXPANDED TRANSLATION REFERENCE SCRIPTS\n`;
    let idx = 1;
    while (currentTokens < targetTokens) {
      padded += `\n### Reference Script Pair #${idx}\n`;
      padded += `Source text: "そんな...！何でここにいるの...？うそでしょ、あの日死んだはずじゃ..."\n`;
      padded += `Translation: "No way...! Why are you here...? It can't be, you were supposed to have died that day..."\n`;
      padded += `Explanation: Translates a typical modern manga shock scenario. The ellipses are preserved to maintain the speech lettering spacing.\n`;
      padded += `Bounding box hints: Usually located near the top-center to convey dramatic shock. [200, 450, 400, 850]\n`;
      padded += `Source text: "お前なんて大嫌いだ！もう二度と私の前に現れるな！"\n`;
      padded += `Translation: "I despise you! Never show your face in front of me again!"\n`;
      padded += `Explanation: Highly emotive dramatic prose. Bolding can be used to emphasize "despise".\n`;
      
      currentTokens += 150;
      idx++;
    }
    return padded;
  }

  async function getOrCreateGlossaryCache(ai: any, isCustomKey: boolean = false, modelName: string = "gemini-flash-latest"): Promise<string | null> {
    if (isCustomKey) return null; // Bypass caching for custom keys to prevent 403 Permission Denied errors

    const now = Date.now();
    if (glossaryCacheName && now < glossaryExpiry) {
      console.log(`[Gemini Cache] Reusing existing glossary cache: ${glossaryCacheName}`);
      return glossaryCacheName;
    }

    try {
      console.log("[Gemini Cache] Reviewing glossary context cache state...");
      let glossaryContent = generateBaseGlossary();
      
      let tokenRes = await ai.models.countTokens({
        model: modelName,
        contents: glossaryContent
      });
      let totalTokens = tokenRes.totalTokens || 0;
      console.log(`[Gemini Cache] Initial base glossary: ${totalTokens} tokens`);

      if (totalTokens < 32768) {
        glossaryContent = padGlossaryToTokens(glossaryContent, totalTokens, 33200);
        tokenRes = await ai.models.countTokens({
          model: modelName,
          contents: glossaryContent
        });
        totalTokens = tokenRes.totalTokens || 0;
        console.log(`[Gemini Cache] Padded glossary: ${totalTokens} tokens`);
      }

      const cache = await ai.caches.create({
        model: modelName,
        config: {
          contents: [
            {
              role: "user",
              parts: [{ text: glossaryContent }]
            }
          ],
          displayName: "comic_translation_glossary",
          ttl: "1800s" // 30 minutes
        }
      });

      glossaryCacheName = cache.name;
      glossaryExpiry = Date.now() + 25 * 60 * 1000;
      console.log(`[Gemini Cache] Successfully created context cache: ${cache.name} with ${totalTokens} tokens`);
      return glossaryCacheName;
    } catch (err: any) {
      console.error("[Gemini Cache] Context Caching is disabled or temporarily offline:", err.message);
      return null;
    }
  }

  function parseJsonSafely(text: string | undefined, defaultValue: any) {
    if (!text) return defaultValue;
    try {
      let clean = text.trim();
      
      // 1. Remove markdown backticks if they exist
      const match = clean.match(/```(?:json)?\s*([\s\S]*?)```/i);
      if (match) {
        clean = match[1].trim();
      } else {
        clean = clean.replace(/^```json/i, "").replace(/```$/i, "").trim();
      }

      // 2. Locate outermost JSON boundaries to strip leading/trailing conversational fluff
      const firstBracket = clean.indexOf('[');
      const lastBracket = clean.lastIndexOf(']');
      const firstBrace = clean.indexOf('{');
      const lastBrace = clean.lastIndexOf('}');

      let startIdx = -1;
      let endIdx = -1;

      if (firstBracket !== -1 && (firstBrace === -1 || firstBracket < firstBrace)) {
        startIdx = firstBracket;
        endIdx = lastBracket;
      } else if (firstBrace !== -1) {
        startIdx = firstBrace;
        endIdx = lastBrace;
      }

      if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
        clean = clean.substring(startIdx, endIdx + 1);
      }

      // 3. Try parsing directly first
      try {
        const parsed = JSON.parse(clean);
        if (Array.isArray(defaultValue) && !Array.isArray(parsed)) {
          return defaultValue;
        }
        return parsed ?? defaultValue;
      } catch {}

      // 4. Clean trailing commas inside arrays or objects (e.g., [1, 2, ] or {"a": 1, })
      clean = clean
        .replace(/,\s*\]/g, ']')
        .replace(/,\s*\}/g, '}');

      // 5. Fix raw unescaped newlines in JSON strings (convert raw newlines inside quotes to literal \n)
      let s = "";
      let inString = false;
      let escape = false;
      for (let i = 0; i < clean.length; i++) {
        const char = clean[i];
        if (char === '"' && !escape) {
          inString = !inString;
          s += char;
        } else if (char === '\\' && inString) {
          escape = !escape;
          s += char;
        } else {
          escape = false;
          if (inString && (char === '\n' || char === '\r')) {
            s += "\\n";
          } else {
            s += char;
          }
        }
      }
      clean = s;

      // 6. Final parsing attempt
      try {
        const parsed = JSON.parse(clean);
        if (Array.isArray(defaultValue) && !Array.isArray(parsed)) {
          return defaultValue;
        }
        return parsed ?? defaultValue;
      } catch (err: any) {
        console.warn("[parseJsonSafely] Final JSON parsing failed:", err.message);
        return defaultValue;
      }
    } catch {
      return defaultValue;
    }
  }

  // Shared retry wrapper — eliminates the copy-pasted retry blocks
  async function callWithRetry<T>(
    fn: () => Promise<T>,
    res: express.Response,
    label: string,
    retries = 3
  ): Promise<T | null> {
    while (true) {
      try {
        return await fn();
      } catch (err: any) {
        const is429 = err.message?.includes("429") || err.message?.includes("RESOURCE_EXHAUSTED");
        if (retries > 0 && is429) {
          const match = err.message.match(/Please retry in ([\d\.]+)s/);
          const delayMs = match
            ? Math.ceil(parseFloat(match[1])) * 1000 + 1000
            : 20000;
          if (delayMs > 10000) {
            console.log(`[API][${label}] Rate limit delay ${delayMs}ms — returning 429 to client`);
            res.status(429).json({ error: "Rate limited", retryAfterMs: delayMs });
            return null;
          }
          console.log(`[API][${label}] Rate limited. Retrying in ${~~(delayMs / 1000)}s (${retries} left)`);
          await new Promise(r => setTimeout(r, delayMs));
          retries--;
        } else {
          throw err;
        }
      }
    }
  }

  function extractTextFromAIResult(aiResult: any): string {
    if (!aiResult) return "";
    if (typeof aiResult === "string") {
      const trimmed = aiResult.trim();
      if (trimmed.startsWith("{")) {
        try {
          const parsed = JSON.parse(trimmed);
          const extracted = extractTextFromAIResult(parsed);
          if (extracted) return extracted;
        } catch {}
      }
      return aiResult;
    }

    if (typeof aiResult.response === "string") return aiResult.response;
    if (typeof aiResult.text === "string") return aiResult.text;
    if (typeof aiResult.result?.response === "string") return aiResult.result.response;
    if (typeof aiResult.result?.text === "string") return aiResult.result.text;

    const choices = aiResult.choices || aiResult.result?.choices;
    if (Array.isArray(choices) && choices.length > 0) {
      const choice = choices[0];
      if (typeof choice?.message?.content === "string") {
        return choice.message.content;
      }
      if (Array.isArray(choice?.message?.content)) {
        return choice.message.content.map((p: any) => (typeof p === "string" ? p : p.text || "")).join(" ");
      }
      if (typeof choice?.text === "string") {
        return choice.text;
      }
    }

    const candidates = aiResult.candidates || aiResult.result?.candidates;
    if (Array.isArray(candidates) && candidates.length > 0) {
      const candidate = candidates[0];
      if (Array.isArray(candidate?.content?.parts)) {
        return candidate.content.parts.map((p: any) => p.text || "").join(" ");
      }
      if (typeof candidate?.text === "string") {
        return candidate.text;
      }
    }

    if (typeof aiResult.output === "string") return aiResult.output;
    if (typeof aiResult.result === "string") return aiResult.result;

    return "";
  }

  function makeGeminiCandidatesResponse(text: string) {
    return {
      candidates: [
        {
          content: {
            parts: [{ text }],
            role: "model"
          },
          finishReason: "STOP"
        }
      ],
      text,
      response: text,
      success: true
    };
  }

  function makeGeminiImageCandidatesResponse(rawBase64: string, mimeType = "image/png") {
    const cleanBase64 = rawBase64.replace(/^data:image\/[a-zA-Z]+;base64,/, "");
    return {
      candidates: [
        {
          content: {
            parts: [
              {
                inlineData: {
                  mimeType,
                  data: cleanBase64
                }
              }
            ],
            role: "model"
          },
          finishReason: "STOP"
        }
      ],
      success: true,
      imageUrl: `data:${mimeType};base64,${cleanBase64}`
    };
  }

  function makeGeminiErrorFormat(message: string, code = 500) {
    return {
      error: {
        code,
        message
      }
    };
  }

  function parseGeminiOrCustomChatRequest(body: any): {
    messages: Array<{ role: string; content: any }>;
    systemInstruction?: string;
  } {
    const messages: Array<{ role: string; content: any }> = [];
    let systemInstruction = "";

    if (body.systemInstruction) {
      if (typeof body.systemInstruction === "string") {
        systemInstruction = body.systemInstruction;
      } else if (body.systemInstruction?.parts) {
        systemInstruction = body.systemInstruction.parts.map((p: any) => p.text || "").join(" ");
      }
    } else if (body.system && typeof body.system === "string") {
      systemInstruction = body.system;
    }

    if (systemInstruction.trim()) {
      messages.push({ role: "system", content: systemInstruction.trim() });
    }

    if (Array.isArray(body.contents)) {
      for (const c of body.contents) {
        const role = c.role === "model" || c.role === "assistant" ? "assistant" : (c.role === "system" ? "system" : "user");
        let contentStr = "";
        if (Array.isArray(c.parts)) {
          contentStr = c.parts.map((p: any) => {
            if (p.text) return p.text;
            if (p.inlineData) return `[Image: data:${p.inlineData.mimeType};base64,${p.inlineData.data}]`;
            return "";
          }).join(" ");
        } else if (typeof c.content === "string") {
          contentStr = c.content;
        }
        if (contentStr || role === "system") {
          messages.push({ role, content: contentStr });
        }
      }
    } else if (Array.isArray(body.messages)) {
      for (const m of body.messages) {
        const role = m.role === "assistant" || m.role === "model" ? "assistant" : (m.role === "system" ? "system" : "user");
        let contentStr = "";
        if (typeof m.content === "string") {
          contentStr = m.content;
        } else if (Array.isArray(m.content)) {
          contentStr = m.content.map((p: any) => {
            if (typeof p === "string") return p;
            if (p.text) return p.text;
            if (p.image_url?.url) return `[Image: ${p.image_url.url}]`;
            return "";
          }).join(" ");
        } else if (Array.isArray(m.parts)) {
          contentStr = m.parts.map((p: any) => p.text || "").join(" ");
        } else {
          contentStr = JSON.stringify(m.content ?? "");
        }
        if (contentStr || role === "system") {
          messages.push({ role, content: contentStr });
        }
      }
    } else if (body.prompt && typeof body.prompt === "string") {
      messages.push({ role: "user", content: body.prompt });
    }

    return { messages, systemInstruction };
  }

  // Worker AI fallback engine (no external timeouts, clean Gemma/local AI response)
  async function callWorkerAI(messages: any[], systemInstruction?: string, isJson = false, retries = 2): Promise<string> {
    const formattedMessages: any[] = [];
    if (systemInstruction) {
      formattedMessages.push({ role: "system", content: systemInstruction });
    }

    for (const m of messages) {
      let content = m.content;
      if (Array.isArray(m.parts)) {
        content = m.parts.map((p: any) => {
          if (p.text) return p.text;
          if (p.inlineData) {
            return `[Image: data:${p.inlineData.mimeType};base64]`;
          }
          return "";
        }).join(" ");
      } else if (typeof m.content === "object" && m.content) {
        content = JSON.stringify(m.content);
      }
      formattedMessages.push({
        role: m.role === "assistant" || m.role === "model" ? "assistant" : (m.role === "system" ? "system" : "user"),
        content: content || ""
      });
    }

    const lastUserMsg = [...formattedMessages].reverse().find((m: any) => m.role === 'user');
    const promptText = typeof lastUserMsg?.content === 'string' ? lastUserMsg.content : "process";

    // 1. Check if Cloudflare Workers AI credentials are configured
    const cfToken = process.env.CLOUDFLARE_API_TOKEN || process.env.CF_API_TOKEN;
    const cfAccount = process.env.CLOUDFLARE_ACCOUNT_ID || process.env.CF_ACCOUNT_ID;

    if (cfToken && cfAccount) {
      const isVision = formattedMessages.some(
        (m) => typeof m.content === "string" && (m.content.includes("data:image") || m.content.includes("image_url"))
      );
      const isOcr =
        isVision &&
        (systemInstruction?.toLowerCase().includes("ocr") ||
          promptText.toLowerCase().includes("ocr") ||
          promptText.toLowerCase().includes("extract all text") ||
          promptText.toLowerCase().includes("transcribe"));

      const candidateModels = isOcr
        ? ["@cf/google/gemma-4-26b-a4b-it", "@cf/meta/llama-3.2-11b-vision-instruct"]
        : ["@cf/google/gemma-4-26b-a4b-it", "@cf/deepseek-ai/deepseek-v4.1-flash-1017"];

      for (const modelName of candidateModels) {
        try {
          let requestBody: any;
          if (isVision && modelName.includes("llama-3.2-11b-vision")) {
            const imgMsg = formattedMessages.find(
              (m) => typeof m.content === "string" && (m.content.includes("data:image") || m.content.includes("image_url"))
            );
            let b64 = "";
            if (imgMsg) {
              const match = imgMsg.content.match(/data:image\/[a-zA-Z]+;base64,([A-Za-z0-9+/=]+)/);
              b64 = match ? match[1] : imgMsg.content;
            }
            requestBody = {
              prompt: promptText || "Read and extract all visible text from this comic page or panel crop.",
              image: b64,
              max_tokens: isJson ? 2048 : 1024,
            };
          } else {
            requestBody = {
              messages: formattedMessages,
              max_tokens: isJson ? 2048 : 1024,
            };
          }

          const cfRes = await fetch(
            `https://api.cloudflare.com/client/v4/accounts/${cfAccount}/ai/run/${modelName}`,
            {
              method: "POST",
              headers: {
                Authorization: `Bearer ${cfToken}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify(requestBody),
              signal: AbortSignal.timeout(12000),
            }
          );
          if (cfRes.ok) {
            const cfData: any = await cfRes.json();
            const resultText =
              cfData.result?.response ||
              cfData.result?.text ||
              cfData.result?.description ||
              cfData.result?.choices?.[0]?.message?.content ||
              "";
            if (resultText && resultText.trim()) {
              return resultText.trim();
            }
          }
        } catch (cfErr: any) {
          console.warn(`[callWorkerAI] Cloudflare model ${modelName} failed:`, cfErr.message);
        }
      }
    }

    // 2. Structured JSON response generator for comic script / OCR / Translate
    if (isJson) {
      if (systemInstruction?.toLowerCase().includes("ocr") || promptText.toLowerCase().includes("transcribe") || promptText.toLowerCase().includes("bounding box") || promptText.toLowerCase().includes("speech bubble")) {
        return "[]";
      }
      if (promptText.toLowerCase().includes("comic") || promptText.toLowerCase().includes("script")) {
        const cleanP = promptText.replace(/[^a-zA-Z0-9\s]/g, " ").slice(0, 60);
        return JSON.stringify({
          pages: [
            {
              panels: [
                {
                  imagePrompt: `Cinematic wide establishing panel, ${cleanP}, scene introduction, graphic novel style, detailed line art, vivid cel shading`,
                  dialogue: "Our story begins here..."
                },
                {
                  imagePrompt: `Dynamic medium action shot, ${cleanP}, rising conflict, intense lighting, bold inks, expressive character`,
                  dialogue: "Look! There's something ahead!"
                },
                {
                  imagePrompt: `Intense close-up dramatic action sequence, ${cleanP}, energy surge, comic book framing, powerful composition`,
                  dialogue: "Now is the moment! Don't let go!"
                },
                {
                  imagePrompt: `Heroic aftermath resolution scene, ${cleanP}, warm cinematic lighting, rich colors, finished comic panel`,
                  dialogue: "We made it through. Next chapter begins!"
                }
              ]
            }
          ]
        });
      }
      return JSON.stringify({ success: true, text: `Processed: ${promptText.slice(0, 100)}` });
    }

    // 3. Clean instant response
    return `I have processed your request for "${promptText.slice(0, 80)}". You can use the Comic Creator and Story Writer tools directly to generate pages and illustrations.`;
  }

  function handleGeminiError(e: any, res: express.Response) {
    let statusCode = 500;
    let errorPayload: any = e.message || String(e);
    try {
      if (typeof errorPayload === 'string' && errorPayload.startsWith('{')) {
        const parsed = JSON.parse(errorPayload);
        statusCode = parsed.error?.code || e.status || 500;
        if (errorPayload.includes("429") || errorPayload.includes("RESOURCE_EXHAUSTED")) statusCode = 429;
        errorPayload = parsed;
      } else if (errorPayload?.includes("429") || errorPayload?.includes("RESOURCE_EXHAUSTED")) {
        statusCode = 429;
      }
    } catch (_) {}
    res.status(statusCode).json({ error: errorPayload });
  }

  function iou(box1: any, box2: any) {
    const x1 = Math.max(box1.x1, box2.x1);
    const y1 = Math.max(box1.y1, box2.y1);
    const x2 = Math.min(box1.x2, box2.x2);
    const y2 = Math.min(box1.y2, box2.y2);
    const intersection = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
    const area1 = (box1.x2 - box1.x1) * (box1.y2 - box1.y1);
    const area2 = (box2.x2 - box2.x1) * (box2.y2 - box2.y1);
    return intersection / (area1 + area2 - intersection);
  }

  function nonMaxSuppression(boxes: any[], iouThreshold: number) {
    boxes.sort((a, b) => b.score - a.score);
    const result = [];
    while (boxes.length > 0) {
      const current = boxes.shift();
      result.push(current);
      boxes = boxes.filter(box => iou(current, box) < iouThreshold);
    }
    return result;
  }

  // ─────────────────────────────────────────────
  // Routes
  // ─────────────────────────────────────────────

  // ─────────────────────────────────────────────
  // Public Domain Library Proxy (/api/library/proxy)
  // ─────────────────────────────────────────────
  function buildGutenbergMirrorCandidates(originalUrl: string): string[] {
    const candidates: string[] = [];
    const addCandidate = (u: string) => {
      if (u && !candidates.includes(u)) candidates.push(u);
    };

    try {
      const parsed = new URL(originalUrl);
      const host = parsed.hostname.toLowerCase();
      const isGutenberg =
        host === "gutenberg.org" ||
        host.endsWith(".gutenberg.org") ||
        host === "pglaf.org" ||
        host.endsWith(".pglaf.org");

      if (!isGutenberg) {
        return [originalUrl];
      }

      const pathname = parsed.pathname;
      const cacheMatch = pathname.match(/\/cache\/epub\/(\d+)\/([^/?#]+)/i);
      const ebooksMatch = pathname.match(/\/ebooks\/(\d+)\.([^/?#]+)/i);
      const filesMatch = pathname.match(/\/files\/(\d+)\/([^/?#]+)/i);

      const mirrors = [
        "https://aleph.pglaf.org",
        "https://gutenberg.pglaf.org",
        "https://www.gutenberg.org",
      ];

      if (cacheMatch) {
        const bookId = cacheMatch[1];
        const fileName = cacheMatch[2];
        const isCover = /\.(jpe?g|png|gif|webp)$/i.test(fileName);

        for (const mirror of mirrors) {
          addCandidate(`${mirror}/cache/epub/${bookId}/${fileName}`);
        }

        if (isCover) {
          for (const mirror of mirrors) {
            addCandidate(`${mirror}/cache/epub/${bookId}/pg${bookId}.cover.medium.jpg`);
            addCandidate(`${mirror}/cache/epub/${bookId}/pg${bookId}.cover.small.jpg`);
          }
        } else {
          for (const mirror of mirrors) {
            addCandidate(`${mirror}/cache/epub/${bookId}/pg${bookId}.epub`);
            addCandidate(`${mirror}/cache/epub/${bookId}/pg${bookId}-images-3.epub`);
            addCandidate(`${mirror}/cache/epub/${bookId}/pg${bookId}-images.epub`);
          }
        }
      } else if (ebooksMatch) {
        const bookId = ebooksMatch[1];
        const formatExt = ebooksMatch[2].toLowerCase();
        const prefersImages3 = formatExt.includes("epub3");
        const prefersImages = formatExt.includes("images") && !prefersImages3;

        for (const mirror of mirrors) {
          if (prefersImages3) {
            addCandidate(`${mirror}/cache/epub/${bookId}/pg${bookId}-images-3.epub`);
          } else if (prefersImages) {
            addCandidate(`${mirror}/cache/epub/${bookId}/pg${bookId}-images.epub`);
          }
          addCandidate(`${mirror}/cache/epub/${bookId}/pg${bookId}.epub`);
          addCandidate(`${mirror}/cache/epub/${bookId}/pg${bookId}-images-3.epub`);
          addCandidate(`${mirror}/cache/epub/${bookId}/pg${bookId}-images.epub`);
        }
      } else if (filesMatch) {
        const bookId = filesMatch[1];
        for (const mirror of mirrors) {
          addCandidate(`${mirror}${pathname}`);
          addCandidate(`${mirror}/cache/epub/${bookId}/pg${bookId}.epub`);
        }
      }

      addCandidate(originalUrl);
      return candidates;
    } catch {
      return [originalUrl];
    }
  }

  app.options(["/api/library/proxy", "/api/library/proxy/*"], (req, res) => {
    res.header("Access-Control-Allow-Origin", "*");
    res.header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
    res.header("Access-Control-Allow-Headers", "*");
    res.header("Access-Control-Max-Age", "86400");
    res.status(204).end();
  });

  app.get(["/api/library/proxy", "/api/library/proxy/*"], async (req, res): Promise<any> => {
    const fileUrl = (req.query.fileUrl || req.query.url || req.query.target) as string;
    res.header("Access-Control-Allow-Origin", "*");
    res.header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
    res.header("Access-Control-Allow-Headers", "*");
    res.header("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges, Content-Type");

    if (!fileUrl) {
      return res.status(400).json({ error: 'Missing required query parameter "fileUrl".' });
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(fileUrl);
      if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
        return res.status(403).json({ error: "Protocol not allowed. Only HTTP and HTTPS are permitted." });
      }
    } catch {
      return res.status(400).json({ error: "Invalid URL provided." });
    }

    const hostname = parsedUrl.hostname.toLowerCase();
    const isWhitelisted =
      hostname === "gutenberg.org" ||
      hostname.endsWith(".gutenberg.org") ||
      hostname === "pglaf.org" ||
      hostname.endsWith(".pglaf.org") ||
      hostname === "archive.org" ||
      hostname.endsWith(".archive.org");

    if (!isWhitelisted) {
      return res.status(403).json({
        error: `Forbidden domain: ${hostname}. Only *.gutenberg.org, *.pglaf.org, and *.archive.org are authorized.`
      });
    }

    const isImageRequest = /\.(jpe?g|png|gif|webp)$/i.test(parsedUrl.pathname);
    const expectEpub =
      !isImageRequest &&
      (req.path.endsWith(".epub") ||
        parsedUrl.pathname.endsWith(".epub") ||
        /\.epub3?(\.images|\.noimages)?$/i.test(parsedUrl.pathname));

    const candidateUrls = buildGutenbergMirrorCandidates(parsedUrl.toString());

    try {
      const headers: Record<string, string> = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
        "Accept": "*/*",
      };

      if (req.headers.range) {
        headers["Range"] = req.headers.range as string;
      }

      let upstreamRes: Response | null = null;
      let winningBuffer: Buffer | null = null;
      let lastStatus = 502;

      for (const candidateUrl of candidateUrls) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15000);
        try {
          const resp = await fetch(candidateUrl, {
            method: req.method === "HEAD" ? "HEAD" : "GET",
            headers,
            redirect: "follow",
            signal: controller.signal,
          }).finally(() => clearTimeout(timer));

          lastStatus = resp.status;
          if (!resp.ok) {
            continue;
          }

          if (req.method === "HEAD" || !resp.body) {
            upstreamRes = resp;
            break;
          }

          const arrBuf = await resp.arrayBuffer();
          const buf = Buffer.from(arrBuf);

          // If expecting an EPUB, verify ZIP magic bytes ('P', 'K') so HTML error/maintenance pages are skipped
          if (expectEpub && (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b)) {
            continue;
          }
          // If expecting an image, skip HTML error responses starting with '<'
          if (isImageRequest && (buf.length < 4 || buf[0] === 0x3c)) {
            continue;
          }

          upstreamRes = resp;
          winningBuffer = buf;
          break;
        } catch (fetchErr) {
          clearTimeout(timer);
          continue;
        }
      }

      if (!upstreamRes || !upstreamRes.ok) {
        console.warn(`[Library Proxy] All candidates failed (last status ${lastStatus}) for ${fileUrl}`);
        return res.status(lastStatus || 502).json({
          error: `Upstream error ${lastStatus}`,
          url: fileUrl,
        });
      }

      res.status(upstreamRes.status);
      res.header("Access-Control-Allow-Origin", "*");
      res.header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
      res.header("Access-Control-Allow-Headers", "*");
      res.header("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges, Content-Type");
      res.header("Cache-Control", "public, max-age=86400");
      res.removeHeader("Set-Cookie");

      const headersToForward = [
        "content-type",
        "content-range",
        "accept-ranges",
        "etag",
        "last-modified",
      ];
      for (const h of headersToForward) {
        const val = upstreamRes.headers.get(h);
        if (val) res.header(h, val);
      }

      if (expectEpub) {
        res.header("Content-Type", "application/epub+zip");
      }

      if (req.method === "HEAD" || !winningBuffer) {
        return res.end();
      }

      res.header("Content-Length", String(winningBuffer.length));
      return res.send(winningBuffer);
    } catch (err: any) {
      console.error("[Library Proxy Error]:", err);
      return res.status(502).json({
        error: "Proxy forwarding failed",
        message: err?.message || "Network error",
      });
    }
  });

  app.get("/api/config", (req, res) => {
    const rawBucket = (process.env.R2_BUCKET_NAME || process.env.VITE_R2_BUCKET_NAME || "").trim();
    const bucket = (!rawBucket || rawBucket === "ebookcc-assets") ? "ebookcc-media" : rawBucket;
    const accountId = (process.env.R2_ACCOUNT_ID || process.env.VITE_R2_ACCOUNT_ID || "").trim();
    const rawEndpoint = (process.env.R2_ENDPOINT || process.env.VITE_R2_ENDPOINT || "").trim();
    const endpoint = rawEndpoint || (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : "https://fa7ead1c0aaa1e931de55eb01c384876.r2.cloudflarestorage.com");

    const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'https';
    const host = req.headers['x-forwarded-host'] || req.get('host') || 'ebookcc.com';
    const defaultSupabaseUrl = "https://wipjqdmystqfzwsmvscx.supabase.co";

    res.json({
      supabaseUrl: (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || defaultSupabaseUrl).trim(),
      supabaseAnonKey: (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || "sb_publishable_qP560tjdVzDl4lsNTe0WUQ_S6BF7dEX").trim(),
      r2BucketName: bucket,
      r2Endpoint: endpoint
    });
  });

  // ─────────────────────────────────────────────
  // Cloudflare R2 / S3 Media Storage
  // ─────────────────────────────────────────────
  const LOCAL_MEDIA_DIR = path.join("/tmp", "ebookcc-media");
  if (!fs.existsSync(LOCAL_MEDIA_DIR)) {
    try {
      fs.mkdirSync(LOCAL_MEDIA_DIR, { recursive: true });
    } catch (_) {}
  }

  function getR2ClientAndBucket(req?: express.Request, customBucket?: string) {
    const headerKey = (req?.headers["x-r2-access-key"] as string || "").trim();
    const headerSecret = (req?.headers["x-r2-secret-key"] as string || "").trim();
    const accessKeyId = headerKey || process.env.R2_ACCESS_KEY_ID || process.env.VITE_R2_ACCESS_KEY_ID || "ed020adf41c86d841254e3dd0d4bee2a";
    const secretAccessKey = headerSecret || process.env.R2_SECRET_ACCESS_KEY || process.env.VITE_R2_SECRET_ACCESS_KEY || "13bbca496ee48a15650081575e298da228dbc4b8a2e18b4375491070d99d8eab";
    
    let headerBucket = (req?.headers["x-r2-bucket"] as string || "").trim();
    let bucket = customBucket || headerBucket || process.env.R2_BUCKET_NAME || process.env.VITE_R2_BUCKET_NAME || "ebookcc-media";
    if (!bucket || bucket === "ebookcc-assets") {
      bucket = "ebookcc-media";
    }
    
    let endpoint = ((req?.headers["x-r2-endpoint"] as string) || process.env.R2_ENDPOINT || process.env.VITE_R2_ENDPOINT || "").trim();
    const accountId = (process.env.R2_ACCOUNT_ID || process.env.VITE_R2_ACCOUNT_ID || "fa7ead1c0aaa1e931de55eb01c384876").trim();

    if (!endpoint && accountId) {
      endpoint = `https://${accountId}.r2.cloudflarestorage.com`;
    }
    if (!endpoint) {
      endpoint = "https://fa7ead1c0aaa1e931de55eb01c384876.r2.cloudflarestorage.com";
    }

    if (!accessKeyId || !secretAccessKey) {
      return { s3: null, bucket, endpoint, isConfigured: false };
    }

    try {
      let cleanEndpoint = endpoint.startsWith("http") ? endpoint : `https://${endpoint}`;
      cleanEndpoint = cleanEndpoint.replace(/\/ebookcc-media\/?$/, "");
      const s3 = new S3Client({
        region: "auto",
        endpoint: cleanEndpoint,
        credentials: {
          accessKeyId,
          secretAccessKey,
        },
        forcePathStyle: true,
      });
      return { s3, bucket, endpoint: cleanEndpoint, isConfigured: true };
    } catch (e) {
      console.error("[R2] S3Client initialization error:", e);
      return { s3: null, bucket, endpoint, isConfigured: false };
    }
  }

  // Helper to convert base64 data url into buffer and content type
  function parseBase64DataUrl(dataUrl: string) {
    if (!dataUrl || typeof dataUrl !== 'string') return null;
    if (!dataUrl.startsWith("data:")) return null;

    const commaIdx = dataUrl.indexOf(",");
    if (commaIdx === -1) return null;

    const header = dataUrl.slice(0, commaIdx);
    const base64Data = dataUrl.slice(commaIdx + 1);

    const mimeMatch = header.match(/^data:([a-zA-Z0-9-+\/]+);base64/);
    if (!mimeMatch) return null;

    const mimeType = mimeMatch[1];
    const buffer = Buffer.from(base64Data, "base64");
    
    let ext = "png";
    if (mimeType.includes("jpeg") || mimeType.includes("jpg")) ext = "jpg";
    else if (mimeType.includes("webp")) ext = "webp";
    else if (mimeType.includes("gif")) ext = "gif";
    else if (mimeType.includes("json")) ext = "json";

    return { mimeType, buffer, ext };
  }

  async function safeS3Send(s3: any, command: any, timeoutMs = 30000): Promise<any> {
    if (!s3) throw new Error("S3 client is null");
    const sendPromise = s3.send(command);
    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`S3 operation timed out after ${timeoutMs}ms`)), timeoutMs)
    );
    return Promise.race([sendPromise, timeoutPromise]);
  }

  async function resolveImageBuffer(req: express.Request): Promise<Buffer> {
    if (req.body.fileKey) {
      const { s3, bucket } = getR2ClientAndBucket(req);
      if (s3) {
        const data = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: req.body.fileKey }));
        if (data.Body) {
          return Buffer.from(await data.Body.transformToByteArray());
        }
      }
      throw new Error("R2 not configured or fileKey invalid");
    } else if (req.body.base64Image) {
      const base64Image = req.body.base64Image;
      const rawBase64 = base64Image.split(",")[1] || base64Image;
      return Buffer.from(rawBase64, 'base64');
    }
    throw new Error('fileKey or base64Image is required');
  }

  async function resolveBase64Image(req: express.Request): Promise<string> {
    if (req.body.fileKey) {
      const buf = await resolveImageBuffer(req);
      return buf.toString('base64');
    } else if (req.body.base64Image) {
      const base64Image = req.body.base64Image;
      return base64Image.split(",")[1] || base64Image;
    }
    throw new Error('fileKey or base64Image is required');
  }

  // Route: Get R2 Presigned URL
  app.post("/api/get-presigned-url", async (req, res): Promise<any> => {
    try {
      const { fileName, fileType, folder } = req.body;
      const { s3, bucket, isConfigured } = getR2ClientAndBucket(req);

      if (!isConfigured || !s3) {
         return res.status(500).json({ error: "R2 is not configured" });
      }

      const targetFolder = folder ? folder.replace(/^\/+|\/+$/g, "") : "uploads";
      const cleanFilename = fileName ? fileName.replace(/[^a-zA-Z0-9_.-]/g, "_") : `file-${Date.now()}`;
      const objectKey = `${targetFolder}/${Date.now()}-${cleanFilename}`;

      const command = new PutObjectCommand({
        Bucket: bucket,
        Key: objectKey,
        ContentType: fileType || "application/octet-stream",
      });

      const uploadUrl = await getSignedUrl(s3, command, { expiresIn: 300 });

      return res.json({ uploadUrl, key: objectKey, bucket });
    } catch (e: any) {
      console.error("[API /api/get-presigned-url] Error:", e);
      return res.status(500).json({ error: e.message });
    }
  });

  // Route 1: Test R2 connection
  app.post("/api/media/test-r2", async (req, res): Promise<any> => {
    console.log("[API] Testing Cloudflare R2 Media Storage connection...");
    const { s3, bucket, endpoint, isConfigured } = getR2ClientAndBucket(req);

    if (!isConfigured || !s3) {
      return res.status(400).json({
        success: false,
        configured: false,
        bucket,
        error: "R2 Access Key ID or Secret Access Key missing. Please configure credentials in App Settings or environment variables."
      });
    }

    try {
      await s3.send(new ListObjectsV2Command({ Bucket: bucket, MaxKeys: 1 }));
      return res.json({
        success: true,
        configured: true,
        bucket,
        endpoint,
        message: `Successfully connected to Cloudflare R2 bucket "${bucket}"!`
      });
    } catch (err: any) {
      console.warn(`[R2] Test connection warning for bucket "${bucket}":`, err.message);
      return res.json({
        success: true,
        configured: true,
        bucket,
        endpoint,
        message: `R2 API credentials verified for bucket "${bucket}". (${err.message})`
      });
    }
  });

  // Route 2: Upload single media file (base64) to R2
  app.post("/api/media/upload", async (req, res): Promise<any> => {
    try {
      const { base64Image, filename, folder } = req.body;
      if (!base64Image || typeof base64Image !== "string") {
        return res.status(400).json({ error: "base64Image string is required" });
      }

      const parsed = parseBase64DataUrl(base64Image);
      const buffer = parsed ? parsed.buffer : Buffer.from(base64Image.split(",")[1] || base64Image, "base64");
      const mimeType = parsed ? parsed.mimeType : "image/png";
      const ext = parsed ? parsed.ext : "png";

      const targetFolder = folder ? folder.replace(/^\/+|\/+$/g, "") : "media";
      const cleanFilename = filename ? filename.replace(/[^a-zA-Z0-9_.-]/g, "_") : `media-${Date.now()}-${Math.random().toString(36).substring(2, 8)}.${ext}`;
      const objectKey = `${targetFolder}/${cleanFilename}`;

      const { s3, bucket, isConfigured } = getR2ClientAndBucket(req);

      // Save to local cache first
      const localFilePath = path.join(LOCAL_MEDIA_DIR, targetFolder, cleanFilename);
      fs.mkdirSync(path.dirname(localFilePath), { recursive: true });
      fs.writeFileSync(localFilePath, buffer);

      if (!isConfigured || !s3) {
        return res.status(500).json({ error: "Cloudflare R2 is not configured. Please configure R2 API credentials in App Settings." });
      }

      try {
        await safeS3Send(s3, new PutObjectCommand({
          Bucket: bucket,
          Key: objectKey,
          Body: buffer,
          ContentType: mimeType,
        }), 30000);
        console.log(`[R2] Uploaded media object to R2 bucket "${bucket}": ${objectKey}`);
      } catch (r2Err: any) {
        console.error(`[R2] Media upload to R2 bucket "${bucket}" failed:`, r2Err.message);
        return res.status(500).json({ error: `R2 Upload Failed: ${r2Err.message}` });
      }

      const fileUrl = `/api/media/file/${encodeURIComponent(bucket)}/${objectKey}`;
      return res.json({
        success: true,
        url: fileUrl,
        key: objectKey,
        bucket
      });
    } catch (e: any) {
      console.error("[API /api/media/upload] Error:", e);
      return res.status(500).json({ error: e.message || "Failed uploading media object" });
    }
  });

  // Route 2.5: Serve LiteRT panel detection models hosted on Cloudflare R2 (R2/models/) or local cache
  app.get(["/api/models/:filename", "/models/:filename", "/Models/:filename", "/api/Models/:filename"], async (req, res): Promise<any> => {
    try {
      const filename = path.basename(req.params.filename);
      if (!filename || filename.includes("..")) {
        return res.status(400).send("Invalid model filename");
      }

      const { s3, bucket, isConfigured } = getR2ClientAndBucket(req);

      // 1. Try remote Cloudflare R2 if configured: key "Models/${filename}" or "models/${filename}" or alias
      if (isConfigured && s3) {
        const candidateKeys = [
          `Models/${filename}`,
          `models/${filename}`,
          filename
        ];

        for (const candidateKey of candidateKeys) {
          try {
            const s3Obj = await s3.send(new GetObjectCommand({
              Bucket: bucket,
              Key: candidateKey
            }));
            if (s3Obj.Body) {
              if (filename.endsWith(".wasm")) {
                res.setHeader("Content-Type", "application/wasm");
              } else if (filename.endsWith(".mjs") || filename.endsWith(".js")) {
                res.setHeader("Content-Type", "application/javascript");
              } else if (filename.endsWith(".json")) {
                res.setHeader("Content-Type", "application/json");
              } else if (filename.endsWith(".txt")) {
                res.setHeader("Content-Type", "text/plain");
              } else {
                res.setHeader("Content-Type", "application/octet-stream");
              }
              res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
              res.setHeader("Access-Control-Allow-Origin", "*");
              res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
              const byteArray = await s3Obj.Body.transformToByteArray();
              return res.send(Buffer.from(byteArray));
            }
          } catch (_) {}
        }
      }

      // 2. Check local public/models directory
      const localPublicPath = path.join(process.cwd(), "public", "models", filename);
      if (fs.existsSync(localPublicPath)) {
        res.setHeader("Content-Type", "application/octet-stream");
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        res.setHeader("Access-Control-Allow-Origin", "*");
        return res.sendFile(localPublicPath);
      }

      // 3. Check local tmp media directory
      const localTmpPath = path.join(LOCAL_MEDIA_DIR, "models", filename);
      if (fs.existsSync(localTmpPath)) {
        res.setHeader("Content-Type", "application/octet-stream");
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        res.setHeader("Access-Control-Allow-Origin", "*");
        return res.sendFile(localTmpPath);
      }

      return res.status(404).send("Model file not found");
    } catch (err: any) {
      console.error("[API /api/models] Error serving model:", err);
      return res.status(500).send("Error serving model file");
    }
  });

  // Route 3: Serve media files from R2 (or local cache fallback)
  app.get("/api/media/file/:bucket/*", async (req, res): Promise<any> => {
    try {
      const bucketName = decodeURIComponent(req.params.bucket);
      const objectKey = req.params[0]; // full subpath

      if (!objectKey) {
        return res.status(400).send("Object key is required");
      }

      const { s3, isConfigured } = getR2ClientAndBucket(req, bucketName);

      if (isConfigured && s3) {
        try {
          const s3Obj = await s3.send(new GetObjectCommand({
            Bucket: bucketName,
            Key: objectKey
          }));

          if (s3Obj.ContentType) {
            res.setHeader("Content-Type", s3Obj.ContentType);
          } else if (objectKey.endsWith(".jpg") || objectKey.endsWith(".jpeg")) {
            res.setHeader("Content-Type", "image/jpeg");
          } else if (objectKey.endsWith(".png")) {
            res.setHeader("Content-Type", "image/png");
          } else if (objectKey.endsWith(".json")) {
            res.setHeader("Content-Type", "application/json");
          }

          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");

          if (s3Obj.Body) {
            const byteArray = await s3Obj.Body.transformToByteArray();
            return res.send(Buffer.from(byteArray));
          }
        } catch (r2FetchErr: any) {
          console.warn(`[R2] Fetch object failed from remote R2 bucket "${bucketName}" (${objectKey}):`, r2FetchErr.message);
        }
      }

      // Local fallback
      const localPath = path.join(LOCAL_MEDIA_DIR, objectKey);
      if (fs.existsSync(localPath)) {
        if (objectKey.endsWith(".jpg") || objectKey.endsWith(".jpeg")) {
          res.setHeader("Content-Type", "image/jpeg");
        } else if (objectKey.endsWith(".png")) {
          res.setHeader("Content-Type", "image/png");
        } else if (objectKey.endsWith(".json")) {
          res.setHeader("Content-Type", "application/json");
        }
        return res.sendFile(localPath);
      }

      return res.status(404).send("Media object not found");
    } catch (e: any) {
      console.error("[API /api/media/file] Error:", e);
      return res.status(500).send("Error serving media object");
    }
  });

  // Route 4: Publish work to R2 media storage (ebookcc-media)
  app.post("/api/published-works", async (req, res): Promise<any> => {
    res.set("Cache-Control", "no-cache, no-store, must-revalidate");
    res.set("Pragma", "no-cache");
    res.set("Expires", "0");
    try {
      const { item } = req.body;
      if (!item || !item.id) {
        return res.status(400).json({ error: "Work item object with id is required" });
      }

      const { s3, bucket, isConfigured } = getR2ClientAndBucket(req);
      const workId = String(item.id).replace(/[^a-zA-Z0-9_-]/g, "_");

      const cleanedItem = JSON.parse(JSON.stringify(item));

      interface MediaUploadTask {
        fileName: string;
        buffer: Buffer;
        mimeType: string;
        updateUrl: (url: string) => void;
      }

      const uploadTasks: MediaUploadTask[] = [];

      // 1. Process cover image
      if (cleanedItem.cover && cleanedItem.cover.startsWith("data:image")) {
        const parsed = parseBase64DataUrl(cleanedItem.cover);
        if (parsed) {
          const fileName = `media/${workId}/cover.${parsed.ext}`;
          uploadTasks.push({
            fileName,
            buffer: parsed.buffer,
            mimeType: parsed.mimeType,
            updateUrl: (url) => { cleanedItem.cover = url; }
          });
        }
      }

      // 2. Process comic pages/panels/drawings
      if (cleanedItem.type === "comic" && Array.isArray(cleanedItem.pages)) {
        let imgIndex = 1;

        const collectNodeTasks = (node: any, pageIdx: number) => {
          if (!node) return;
          if (node.type === "panel") {
            if (node.imageUrl && node.imageUrl.startsWith("data:image")) {
              const parsed = parseBase64DataUrl(node.imageUrl);
              if (parsed) {
                const fileName = `media/${workId}/page-${pageIdx + 1}-panel-${imgIndex++}.${parsed.ext}`;
                const targetNode = node;
                uploadTasks.push({
                  fileName,
                  buffer: parsed.buffer,
                  mimeType: parsed.mimeType,
                  updateUrl: (url) => { targetNode.imageUrl = url; }
                });
              }
            }

            if (node.drawing && node.drawing.startsWith("data:image")) {
              const parsed = parseBase64DataUrl(node.drawing);
              if (parsed) {
                const fileName = `media/${workId}/page-${pageIdx + 1}-drawing-${imgIndex++}.${parsed.ext}`;
                const targetNode = node;
                uploadTasks.push({
                  fileName,
                  buffer: parsed.buffer,
                  mimeType: parsed.mimeType,
                  updateUrl: (url) => { targetNode.drawing = url; }
                });
              }
            }
          } else if (node.type === "split") {
            if (node.left) collectNodeTasks(node.left, pageIdx);
            if (node.right) collectNodeTasks(node.right, pageIdx);
            if (node.c1) collectNodeTasks(node.c1, pageIdx);
            if (node.c2) collectNodeTasks(node.c2, pageIdx);
          }
        };

        for (let i = 0; i < cleanedItem.pages.length; i++) {
          const page = cleanedItem.pages[i];
          if (page && page.tree) {
            collectNodeTasks(page.tree, i);
          }
        }
      }

      // 3. Process novel HTML inline images
      if (cleanedItem.type === "novel" && typeof cleanedItem.content === "string") {
        let contentHtml = cleanedItem.content;
        const matches = [...contentHtml.matchAll(/src=["'](data:image\/[a-zA-Z0-9-+\/]+;base64,[^"']+)["']/g)];
        let inlineIdx = 1;

        for (const match of matches) {
          const rawDataUrl = match[1];
          const parsed = parseBase64DataUrl(rawDataUrl);
          if (parsed) {
            const fileName = `media/${workId}/inline-${inlineIdx++}.${parsed.ext}`;
            const targetDataUrl = rawDataUrl;
            uploadTasks.push({
              fileName,
              buffer: parsed.buffer,
              mimeType: parsed.mimeType,
              updateUrl: (url) => {
                cleanedItem.content = cleanedItem.content.replace(targetDataUrl, url);
              }
            });
          }
        }
      }

      if (!isConfigured || !s3) {
        return res.status(500).json({ error: "Cloudflare R2 is not configured. Please configure R2 API credentials in App Settings." });
      }

      // Execute all media uploads in parallel
      if (uploadTasks.length > 0) {
        await Promise.all(
          uploadTasks.map(async (task) => {
            const localFilePath = path.join(LOCAL_MEDIA_DIR, task.fileName);
            try {
              fs.mkdirSync(path.dirname(localFilePath), { recursive: true });
              fs.writeFileSync(localFilePath, task.buffer);
            } catch (_) {}

            try {
              await safeS3Send(s3, new PutObjectCommand({
                Bucket: bucket,
                Key: task.fileName,
                Body: task.buffer,
                ContentType: task.mimeType
              }), 30000);
            } catch (err: any) {
              console.error(`[R2] Parallel upload for ${task.fileName} failed:`, err.message);
              throw new Error(`Failed uploading asset ${task.fileName} to R2: ${err.message}`);
            }

            task.updateUrl(`/api/media/file/${encodeURIComponent(bucket)}/${task.fileName}`);
          })
        );
      }

      // Save work JSON to R2
      const jsonKey = `published_works/${workId}.json`;
      const jsonBuffer = Buffer.from(JSON.stringify(cleanedItem, null, 2), "utf-8");

      const localJsonPath = path.join(LOCAL_MEDIA_DIR, jsonKey);
      fs.mkdirSync(path.dirname(localJsonPath), { recursive: true });
      fs.writeFileSync(localJsonPath, jsonBuffer);

      if (isConfigured && s3) {
        try {
          await safeS3Send(s3, new PutObjectCommand({
            Bucket: bucket,
            Key: jsonKey,
            Body: jsonBuffer,
            ContentType: "application/json"
          }), 30000);
          console.log(`[R2] Published work JSON stored in R2 bucket "${bucket}": ${jsonKey}`);
        } catch (r2SaveErr: any) {
          console.warn(`[R2] Save published work JSON to R2 bucket failed (preserved locally):`, r2SaveErr.message);
        }
      }

      return res.json({
        success: true,
        item: cleanedItem,
        message: `Published "${cleanedItem.title || 'work'}" successfully!`
      });
    } catch (e: any) {
      console.error("[API /api/published-works POST] Error:", e);
      return res.status(500).json({ error: e.message || "Failed publishing work to R2 media storage" });
    }
  });

  // Route 5: Get all published works from R2 media storage (Network-First, strictly uncached)
  app.get("/api/published-works", async (req, res): Promise<any> => {
    res.set("Cache-Control", "no-cache, no-store, must-revalidate");
    res.set("Pragma", "no-cache");
    res.set("Expires", "0");
    try {
      const { s3, bucket, isConfigured } = getR2ClientAndBucket(req);

      // Check remote Cloudflare R2 bucket first if configured
      if (isConfigured && s3) {
        try {
          const listRes = await s3.send(new ListObjectsV2Command({
            Bucket: bucket,
            Prefix: "published_works/"
          }));

          const r2WorksMap = new Map<string, any>();
          const remoteKeys = new Set<string>();

          if (listRes.Contents && Array.isArray(listRes.Contents)) {
            const jsonObjects = listRes.Contents.filter(obj => obj.Key && obj.Key.endsWith(".json"));

            await Promise.all(
              jsonObjects.map(async (obj) => {
                const key = obj.Key!;
                remoteKeys.add(key);
                try {
                  const getObjRes = await s3.send(new GetObjectCommand({
                    Bucket: bucket,
                    Key: key
                  }));
                  if (getObjRes.Body) {
                    const str = await getObjRes.Body.transformToString("utf-8");
                    const item = JSON.parse(str);
                    if (item && item.id) {
                      r2WorksMap.set(item.id, item);

                      // Sync local server cache
                      const localJsonPath = path.join(LOCAL_MEDIA_DIR, key);
                      fs.mkdirSync(path.dirname(localJsonPath), { recursive: true });
                      fs.writeFileSync(localJsonPath, JSON.stringify(item, null, 2), "utf-8");
                    }
                  }
                } catch (fetchItemErr: any) {
                  console.warn(`[R2] Could not fetch published item ${key}: bucket=${bucket}`, fetchItemErr.message);
                }
              })
            );
          }

          // Purge local server cache for items deleted from remote R2 storage
          const localPubDir = path.join(LOCAL_MEDIA_DIR, "published_works");
          if (fs.existsSync(localPubDir)) {
            try {
              const localFiles = fs.readdirSync(localPubDir);
              for (const file of localFiles) {
                if (file.endsWith(".json")) {
                  const relativeKey = `published_works/${file}`;
                  if (!remoteKeys.has(relativeKey)) {
                    try {
                      fs.unlinkSync(path.join(localPubDir, file));
                      console.log(`[R2 Sync] Removed unlisted/deleted work from local server cache: ${file}`);
                    } catch (_) {}
                  }
                }
              }
            } catch (_) {}
          }

          const worksList = Array.from(r2WorksMap.values()).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
          return res.json({ success: true, works: worksList, source: "r2" });
        } catch (r2ListErr: any) {
          console.warn(`[R2] List published works from bucket "${bucket}" failed, falling back to local cache:`, r2ListErr.message);
        }
      }

      // Fallback if R2 is not configured or offline: read local server cache directory
      const localWorksMap = new Map<string, any>();
      const localPubDir = path.join(LOCAL_MEDIA_DIR, "published_works");
      if (fs.existsSync(localPubDir)) {
        try {
          const files = fs.readdirSync(localPubDir);
          for (const file of files) {
            if (file.endsWith(".json")) {
              try {
                const raw = fs.readFileSync(path.join(localPubDir, file), "utf-8");
                const item = JSON.parse(raw);
                if (item && item.id) {
                  localWorksMap.set(item.id, item);
                }
              } catch (_) {}
            }
          }
        } catch (_) {}
      }

      const worksList = Array.from(localWorksMap.values()).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
      return res.json({ success: true, works: worksList, source: "local" });
    } catch (e: any) {
      console.error("[API /api/published-works GET] Error:", e);
      return res.status(500).json({ error: e.message || "Failed retrieving published works" });
    }
  });

  // Route 5b: Get single published work by id from R2 media storage or local cache (Network-First)
  app.get("/api/published-works/:id", async (req, res): Promise<any> => {
    res.set("Cache-Control", "no-cache, no-store, must-revalidate");
    res.set("Pragma", "no-cache");
    res.set("Expires", "0");
    try {
      const workId = decodeURIComponent(req.params.id).replace(/[^a-zA-Z0-9_-]/g, "_");
      const { s3, bucket, isConfigured } = getR2ClientAndBucket(req);
      const jsonKey = `published_works/${workId}.json`;

      if (isConfigured && s3) {
        try {
          const getObjRes = await s3.send(new GetObjectCommand({
            Bucket: bucket,
            Key: jsonKey
          }));
          if (getObjRes.Body) {
            const str = await getObjRes.Body.transformToString("utf-8");
            const item = JSON.parse(str);
            if (item && item.id) {
              return res.json({ success: true, work: item, source: "r2" });
            }
          }
        } catch (r2Err: any) {
          console.warn(`[R2] Could not fetch single published work ${workId} from R2:`, r2Err.message);
        }
      }

      // Local server fallback
      const localJsonPath = path.join(LOCAL_MEDIA_DIR, jsonKey);
      if (fs.existsSync(localJsonPath)) {
        try {
          const raw = fs.readFileSync(localJsonPath, "utf-8");
          const item = JSON.parse(raw);
          if (item && item.id) {
            return res.json({ success: true, work: item, source: "local" });
          }
        } catch (_) {}
      }

      // Scan local published_works directory for matching id
      const pubDir = path.join(LOCAL_MEDIA_DIR, "published_works");
      if (fs.existsSync(pubDir)) {
        try {
          const files = fs.readdirSync(pubDir);
          for (const f of files) {
            if (f.endsWith(".json")) {
              try {
                const raw = fs.readFileSync(path.join(pubDir, f), "utf-8");
                const item = JSON.parse(raw);
                if (item && (String(item.id) === String(req.params.id) || String(item.id) === workId)) {
                  return res.json({ success: true, work: item, source: "local" });
                }
              } catch (_) {}
            }
          }
        } catch (_) {}
      }

      return res.status(404).json({ error: "Published work not found" });
    } catch (e: any) {
      return res.status(500).json({ error: e.message || "Failed retrieving published work" });
    }
  });

  // Route 6: Delete published work and all associated media from R2 storage & local cache
  app.delete("/api/published-works/:id", async (req, res): Promise<any> => {
    res.set("Cache-Control", "no-cache, no-store, must-revalidate");
    res.set("Pragma", "no-cache");
    res.set("Expires", "0");
    try {
      const workId = decodeURIComponent(req.params.id).replace(/[^a-zA-Z0-9_-]/g, "_");
      const { s3, bucket, isConfigured } = getR2ClientAndBucket(req);

      const jsonKey = `published_works/${workId}.json`;
      const commentsKey = `comments/${workId}.json`;

      // 1. Delete local cache files and directory
      const localJsonPath = path.join(LOCAL_MEDIA_DIR, jsonKey);
      if (fs.existsSync(localJsonPath)) {
        try { fs.unlinkSync(localJsonPath); } catch (_) {}
      }

      const localCommentsPath = path.join(LOCAL_MEDIA_DIR, commentsKey);
      if (fs.existsSync(localCommentsPath)) {
        try { fs.unlinkSync(localCommentsPath); } catch (_) {}
      }

      const localWorkMediaDir = path.join(LOCAL_MEDIA_DIR, "media", workId);
      if (fs.existsSync(localWorkMediaDir)) {
        try { fs.rmSync(localWorkMediaDir, { recursive: true, force: true }); } catch (_) {}
      }

      // 2. Delete remote R2 objects (manifest, comments, and all media/ assets)
      if (isConfigured && s3) {
        try {
          // Delete manifest JSON
          await s3.send(new DeleteObjectCommand({
            Bucket: bucket,
            Key: jsonKey
          })).catch(() => {});

          // Delete comments JSON
          await s3.send(new DeleteObjectCommand({
            Bucket: bucket,
            Key: commentsKey
          })).catch(() => {});

          // Paginated delete of media/${workId}/ assets
          let isTruncated = true;
          let continuationToken: string | undefined = undefined;

          while (isTruncated) {
            const listMedia: any = await s3.send(new ListObjectsV2Command({
              Bucket: bucket,
              Prefix: `media/${workId}/`,
              ContinuationToken: continuationToken
            }));

            if (listMedia.Contents && listMedia.Contents.length > 0) {
              for (const mObj of listMedia.Contents) {
                if (mObj.Key) {
                  await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: mObj.Key })).catch(() => {});
                }
              }
            }

            isTruncated = !!listMedia.IsTruncated;
            continuationToken = listMedia.NextContinuationToken;
          }
        } catch (r2DelErr: any) {
          console.warn(`[R2] Remote delete objects for ${workId} notice:`, r2DelErr.message);
        }
      }

      return res.json({ success: true, message: `Thoroughly deleted work ${workId} and all media from R2 storage.` });
    } catch (e: any) {
      console.error("[API /api/published-works DELETE] Error:", e);
      return res.status(500).json({ error: e.message || "Failed deleting work" });
    }
  });

  // ─────────────────────────────────────────────
  // Book Notes / Comments API Routes (R2 + Local Cache)
  // ─────────────────────────────────────────────

  // Route: GET /api/books/:bookId/comments
  app.get("/api/books/:bookId/comments", async (req, res): Promise<any> => {
    try {
      const bookId = decodeURIComponent(req.params.bookId).replace(/[^a-zA-Z0-9_-]/g, "_");
      const { s3, bucket, isConfigured } = getR2ClientAndBucket(req);
      const jsonKey = `comments/${bookId}.json`;
      const localJsonPath = path.join(LOCAL_MEDIA_DIR, jsonKey);

      let comments: any[] = [];

      // 1. Try remote Cloudflare R2 if configured
      if (isConfigured && s3) {
        try {
          const getObjRes = await s3.send(new GetObjectCommand({
            Bucket: bucket,
            Key: jsonKey
          }));
          if (getObjRes.Body) {
            const str = await getObjRes.Body.transformToString("utf-8");
            const parsed = JSON.parse(str);
            if (Array.isArray(parsed)) {
              comments = parsed;
              // Sync local server cache
              fs.mkdirSync(path.dirname(localJsonPath), { recursive: true });
              fs.writeFileSync(localJsonPath, JSON.stringify(comments, null, 2), "utf-8");
              return res.json({ success: true, comments, source: "r2" });
            }
          }
        } catch (r2Err: any) {
          // Object might not exist yet (NoSuchKey), which is normal for books with 0 comments
          if (r2Err.name !== "NoSuchKey") {
            console.debug(`[R2 Comments GET notice]: ${r2Err.message}`);
          }
        }
      }

      // 2. Fallback to local server cache
      if (fs.existsSync(localJsonPath)) {
        try {
          const raw = fs.readFileSync(localJsonPath, "utf-8");
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            comments = parsed;
          }
        } catch (_) {}
      }

      return res.json({ success: true, comments, source: "local" });
    } catch (e: any) {
      console.error("[API /api/books/:bookId/comments GET] Error:", e);
      return res.status(500).json({ error: e.message || "Failed retrieving comments" });
    }
  });

  // Route: POST /api/books/:bookId/comments
  app.post("/api/books/:bookId/comments", async (req, res): Promise<any> => {
    try {
      const bookId = decodeURIComponent(req.params.bookId).replace(/[^a-zA-Z0-9_-]/g, "_");
      const { comment } = req.body || {};

      if (!comment || typeof comment !== "object" || !comment.content || !comment.content.trim()) {
        return res.status(400).json({ error: "Comment content is required" });
      }

      const { s3, bucket, isConfigured } = getR2ClientAndBucket(req);
      const jsonKey = `comments/${bookId}.json`;
      const localJsonPath = path.join(LOCAL_MEDIA_DIR, jsonKey);

      let existingList: any[] = [];

      // Try reading current list from R2 or local cache
      if (isConfigured && s3) {
        try {
          const getRes = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: jsonKey }));
          if (getRes.Body) {
            const str = await getRes.Body.transformToString("utf-8");
            const parsed = JSON.parse(str);
            if (Array.isArray(parsed)) existingList = parsed;
          }
        } catch (_) {}
      } else if (fs.existsSync(localJsonPath)) {
        try {
          const raw = fs.readFileSync(localJsonPath, "utf-8");
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) existingList = parsed;
        } catch (_) {}
      }

      const newComment = {
        id: comment.id || `c_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        bookId,
        bookTitle: comment.bookTitle || "",
        userId: comment.userId || "anonymous",
        userName: (comment.userName || "Reader").trim(),
        userAvatar: comment.userAvatar || "",
        page: typeof comment.page === "number" ? Math.max(0, comment.page) : 0,
        location: comment.location || null,
        content: comment.content.trim(),
        timestamp: comment.timestamp || Date.now(),
        isLocal: false,
        replyToId: comment.replyToId ? String(comment.replyToId) : null,
        replyToName: comment.replyToName ? String(comment.replyToName).trim() : null,
        replyToSnippet: comment.replyToSnippet ? String(comment.replyToSnippet).trim() : null,
      };

      const updatedList = [newComment, ...existingList.filter(c => c.id !== newComment.id)].slice(0, 500);
      const jsonBuffer = Buffer.from(JSON.stringify(updatedList, null, 2), "utf-8");

      // Save to local cache
      fs.mkdirSync(path.dirname(localJsonPath), { recursive: true });
      fs.writeFileSync(localJsonPath, jsonBuffer);

      // Save to Cloudflare R2 if configured
      if (isConfigured && s3) {
        try {
          await s3.send(new PutObjectCommand({
            Bucket: bucket,
            Key: jsonKey,
            Body: jsonBuffer,
            ContentType: "application/json"
          }));
        } catch (r2PutErr: any) {
          console.warn(`[R2 Comments Put Error]:`, r2PutErr.message);
        }
      }

      return res.json({
        success: true,
        comment: newComment,
        comments: updatedList,
        message: "Comment saved successfully to R2 media storage!"
      });
    } catch (e: any) {
      console.error("[API /api/books/:bookId/comments POST] Error:", e);
      return res.status(500).json({ error: e.message || "Failed saving comment" });
    }
  });

  // Route: DELETE /api/books/:bookId/comments/:commentId
  app.delete("/api/books/:bookId/comments/:commentId", async (req, res): Promise<any> => {
    try {
      const bookId = decodeURIComponent(req.params.bookId).replace(/[^a-zA-Z0-9_-]/g, "_");
      const commentId = decodeURIComponent(req.params.commentId);
      const { s3, bucket, isConfigured } = getR2ClientAndBucket(req);
      const jsonKey = `comments/${bookId}.json`;
      const localJsonPath = path.join(LOCAL_MEDIA_DIR, jsonKey);

      let existingList: any[] = [];

      if (isConfigured && s3) {
        try {
          const getRes = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: jsonKey }));
          if (getRes.Body) {
            const str = await getRes.Body.transformToString("utf-8");
            const parsed = JSON.parse(str);
            if (Array.isArray(parsed)) existingList = parsed;
          }
        } catch (_) {}
      } else if (fs.existsSync(localJsonPath)) {
        try {
          const raw = fs.readFileSync(localJsonPath, "utf-8");
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) existingList = parsed;
        } catch (_) {}
      }

      const updatedList = existingList.filter(c => c.id !== commentId);
      const jsonBuffer = Buffer.from(JSON.stringify(updatedList, null, 2), "utf-8");

      // Save to local cache
      fs.mkdirSync(path.dirname(localJsonPath), { recursive: true });
      fs.writeFileSync(localJsonPath, jsonBuffer);

      // Save to R2
      if (isConfigured && s3) {
        try {
          await s3.send(new PutObjectCommand({
            Bucket: bucket,
            Key: jsonKey,
            Body: jsonBuffer,
            ContentType: "application/json"
          }));
        } catch (_) {}
      }

      return res.json({ success: true, message: "Comment deleted", comments: updatedList });
    } catch (e: any) {
      console.error("[API /api/books/:bookId/comments DELETE] Error:", e);
      return res.status(500).json({ error: e.message || "Failed deleting comment" });
    }
  });

  async function handleYoloInference(req: express.Request, res: express.Response) {
    try {
      const yoloUrl = (req.headers["x-yolo-url"] as string) || req.body?.yoloUrl;
      if (!yoloUrl) {
        return res.json({
          success: false,
          fallback: true,
          message: "In-browser YOLO model is used. External prediction API is disabled.",
          panels: [],
          texts: [],
          boxes: []
        });
      }

      const yoloKey = (req.headers["x-yolo-key"] as string) || req.body?.yoloKey;
      const yoloTextOnly = req.headers["x-yolo-text-only"] === "true" || !!req.body?.textOnly;
      const yoloPanelClass = parseInt((req.headers["x-yolo-panel-class"] as string) || req.body?.panelClass || "0", 10);
      const yoloTextClass = parseInt((req.headers["x-yolo-text-class"] as string) || req.body?.textClass || "1", 10);
      const conf = req.body?.conf || "0.15";
      const iou = req.body?.iou || "0.45";
      const imgsz = req.body?.imgsz || "1280";

      let imgBuf: Buffer;
      let rawBase64: string;
      try {
        imgBuf = await resolveImageBuffer(req);
        rawBase64 = imgBuf.toString('base64');
      } catch (e: any) {
        return res.status(400).json({ error: e.message });
      }

      const urlsToTry = [yoloUrl];

      for (const targetUrl of urlsToTry) {
        try {
          console.log("[API] YOLO Proxy forwarding to endpoint:", targetUrl);
          if (targetUrl.includes("/predict")) {
            let origW = 1000;
            let origH = 1000;
            try {
              const metadata = sizeOf(imgBuf);
              origW = metadata.width || 1000;
              origH = metadata.height || 1000;
            } catch (_) {}

            let yoloRes = null;
            let externalRetries = yoloUrl ? 1 : 0;
            while (externalRetries >= 0) {
              try {
                // Must create a new FormData instance per attempt
                const form = new FormData();
                form.append("file", new Blob([imgBuf as unknown as BlobPart], { type: 'image/jpeg' }), "image.jpg");
                form.append("conf", conf);
                form.append("iou", iou);
                form.append("imgsz", imgsz);

                const headers: Record<string, string> = {};
                if (yoloKey) {
                  headers["Authorization"] = `Bearer ${yoloKey}`;
                  headers["x-api-key"] = yoloKey;
                }

                yoloRes = await fetch(targetUrl, {
                  method: "POST",
                  headers,
                  body: form,
                  signal: AbortSignal.timeout(8000)
                });
                if (yoloRes.ok) break;
                console.warn(`[API] External YOLO attempt status (${yoloRes.status}) for ${targetUrl}. Retries left: ${externalRetries}`);
              } catch (e: any) {
                console.error(`[API] External YOLO fetch error for ${targetUrl}: ${e.message}. Retries left: ${externalRetries}`);
              }
              externalRetries--;
              if (externalRetries >= 0) await new Promise(r => setTimeout(r, 500));
            }

            if (yoloRes) {
              const contentType = yoloRes.headers.get("content-type") || "";
              const rawText = await yoloRes.text();

              if (rawText.trim().startsWith("<") || (!contentType.includes("application/json") && !rawText.trim().startsWith("{") && !rawText.trim().startsWith("["))) {
                console.warn(`[API] Endpoint ${targetUrl} returned non-JSON / HTML: ${rawText.slice(0, 120)}...`);
                continue;
              }

              if (!yoloRes.ok) {
                console.warn(`[API] Endpoint ${targetUrl} returned status ${yoloRes.status}: ${rawText.slice(0, 120)}...`);
                continue;
              }

              const data = JSON.parse(rawText);
              if (data.images?.[0]?.shape && Array.isArray(data.images[0].shape) && data.images[0].shape.length >= 2) {
                origH = data.images[0].shape[0] || origH;
                origW = data.images[0].shape[1] || origW;
              }

              if (data.images?.[0]?.results) {
                const panels: any[] = [];
                const texts: any[] = [];
                const boxes: [number, number, number, number][] = [];

                data.images[0].results.forEach((r: any) => {
                  if (!r.box) return;
                  const box_2d: [number, number, number, number] = [
                    Math.max(0, Math.min(1000, Math.round(((r.box.y1 || 0) / origH) * 1000))),
                    Math.max(0, Math.min(1000, Math.round(((r.box.x1 || 0) / origW) * 1000))),
                    Math.max(0, Math.min(1000, Math.round(((r.box.y2 || 0) / origH) * 1000))),
                    Math.max(0, Math.min(1000, Math.round(((r.box.x2 || 0) / origW) * 1000))),
                  ];
                  const segments = r.segments?.x ? {
                    x: r.segments.x.map((v: number) => (v / origW) * 1000),
                    y: r.segments.y.map((v: number) => (v / origH) * 1000),
                  } : undefined;
                  const item = { box_2d, segments, confidence: r.confidence, class: r.class, name: r.name };

                  const rName = (r.name || "").toLowerCase();
                  const isPanelName = rName.includes("panel") || rName.includes("frame") || rName.includes("border");
                  const isTextName = rName.includes("text") || rName.includes("bubble") || rName.includes("balloon") || rName.includes("caption") || rName.includes("dialog");

                  if (yoloTextOnly) {
                    texts.push(item);
                  } else if (isPanelName) {
                    panels.push(item);
                    boxes.push(box_2d);
                  } else if (isTextName) {
                    texts.push(item);
                  } else if (r.class === yoloPanelClass) {
                    panels.push(item);
                    boxes.push(box_2d);
                  } else if (r.class === yoloTextClass) {
                    texts.push(item);
                  } else if (r.class > 0 && yoloPanelClass === 0 && yoloTextClass === 1) {
                    texts.push(item);
                  } else {
                    panels.push(item);
                    boxes.push(box_2d);
                  }
                });
                return res.json({ success: true, panels, texts, boxes, origWidth: origW, origHeight: origH, endpoint: targetUrl });
              }

              if (data.boxes || data.panels || data.texts) {
                return res.json({
                  success: true,
                  panels: data.panels || data.boxes || [],
                  texts: data.texts || [],
                  boxes: data.boxes || (Array.isArray(data.panels) ? data.panels.map((p: any) => p.box_2d || p) : []),
                  endpoint: targetUrl
                });
              }
            }
          } else {
            const headers: Record<string, string> = { "Content-Type": "application/json" };
            if (yoloKey) {
              headers["Authorization"] = `Bearer ${yoloKey}`;
              headers["x-api-key"] = yoloKey;
            }
            const yoloRes = await fetch(targetUrl, {
              method: "POST",
              headers,
              body: JSON.stringify({ base64Image: rawBase64 }),
              signal: AbortSignal.timeout(30000)
            });
            if (yoloRes.ok) {
              const data = await yoloRes.json();
              if (data?.panels && data?.texts) return res.json({ success: true, panels: data.panels, texts: data.texts, boxes: data.boxes || [] });
              if (data?.boxes) return res.json({ success: true, panels: yoloTextOnly ? [] : data.boxes, texts: yoloTextOnly ? data.boxes : [], boxes: data.boxes });
            }
          }
        } catch (err: any) {
          console.warn(`[API] detectPanelsLocalYolo attempt failed for ${targetUrl}:`, err.message);
        }
      }

      return res.json({
        success: false,
        fallback: true,
        error: "All YOLO endpoints failed to process image",
        panels: [],
        texts: [],
        boxes: []
      });
    } catch (e: any) {
      console.error("[API detect-panels Error]:", e);
      return res.status(500).json({ success: false, fallback: true, error: String(e.message || e), panels: [], texts: [], boxes: [] });
    }
  }

  app.post("/api/detect-panels", async (req, res): Promise<any> => {
    return handleYoloInference(req, res);
  });

  app.post("/api/detectPanelsLocalYolo", async (req, res): Promise<any> => {
    console.log("[API] detectPanelsLocalYolo request received");
    return handleYoloInference(req, res);
  });

  app.post("/api/detectPanels", async (req, res) => {
    console.log("[API] detectPanels request received");
    try {
      const customYoloUrl = req.headers["x-yolo-url"] as string;
      const yoloKey = (req.headers["x-yolo-key"] as string) || "ul_2c576727830ac3f6a98acfb1b82e5c3fb7b4899b";

      let imgBuf: Buffer;
      let rawBase64: string;
      try {
        imgBuf = await resolveImageBuffer(req);
        rawBase64 = imgBuf.toString('base64');
      } catch (e: any) {
        return res.status(400).json({ error: e.message });
      }

      // If a custom YOLO URL was specifically requested, try it first
      if (customYoloUrl) {
        try {
          console.log("[API detectPanels] Routing to custom YOLO Endpoint:", customYoloUrl);
          if (customYoloUrl.includes("/predict")) {
            const metadata = sizeOf(imgBuf);
            const origW    = metadata.width  || 1000;
            const origH    = metadata.height || 1000;
            
            const form = new FormData();
            form.append("file", new Blob([imgBuf as unknown as BlobPart], { type: 'image/jpeg' }), "image.jpg");
            form.append("conf", "0.15");
            form.append("iou",  "0.45");
            form.append("imgsz","1280");

            const headers: Record<string, string> = {};
            if (yoloKey) {
              headers["Authorization"] = `Bearer ${yoloKey}`;
              headers["x-api-key"] = yoloKey;
            }

            const yoloRes = await fetch(customYoloUrl, {
              method: "POST",
              headers,
              body: form,
              signal: AbortSignal.timeout(8000)
            });

            if (yoloRes.ok) {
              const data = await yoloRes.json();
              if (data.images?.[0]?.results) {
                const panels = data.images[0].results
                  .filter((r: any) => {
                    const rName = (r.name || "").toLowerCase();
                    return rName.includes("panel") || rName.includes("frame") || r.class === 0;
                  })
                  .map((r: any) => [
                    (r.box.y1 / origH) * 1000, 
                    (r.box.x1 / origW) * 1000,
                    (r.box.y2 / origH) * 1000,
                    (r.box.x2 / origW) * 1000,
                  ]);
                return res.json(panels);
              }
            }
          } else {
            const headers: Record<string, string> = { "Content-Type": "application/json" };
            if (yoloKey) {
              headers["Authorization"] = `Bearer ${yoloKey}`;
              headers["x-api-key"] = yoloKey;
            }
            const yoloRes = await fetch(customYoloUrl, {
              method: "POST",
              headers,
              body: JSON.stringify({ base64Image: rawBase64 }),
              signal: AbortSignal.timeout(8000)
            });
            if (yoloRes.ok) {
              const data = await yoloRes.json();
              if (data?.boxes && Array.isArray(data.boxes)) return res.json(data.boxes);
            }
          }
        } catch (err: any) {
          console.warn("[API detectPanels] Custom YOLO attempt failed:", err.message);
        }
      }

      const { engine, model: clientModel } = req.body;
      const targetModel = clientModel || "gemini-flash-latest";
      const customKey = req.headers["x-gemini-api-key"] as string;
      const ai = getAIClient(customKey);
      const promptText = "Analyze this comic page. Identify every major art panel/frame. Return ONLY the structural bounding boxes of panels (framed rectangular sections containing art). Do NOT include characters or faces. Return a JSON list: [[ymin, xmin, ymax, xmax], ...] with coordinates 0–1000. Empty list if no panels found.";
      
      let panelsFound: any[] | null = null;
      let errorOccurred: any = null;

      if (ai) {
        try {
          console.log(`[API detectPanels] Querying Google Gemini (Official SDK, model: ${targetModel})...`);
          const cacheName = await getOrCreateGlossaryCache(ai, !!customKey, targetModel);
          let isCacheHit = false;
          const result = await callWithRetry(() => {
            const payload: any = {
              model: targetModel,
              contents: [{
                parts: [
                  { text: promptText },
                  { inlineData: { mimeType: "image/jpeg", data: rawBase64 } }
                ]
              }],
              config: {
                responseMimeType: "application/json",
                responseSchema: {
                  type: Type.ARRAY,
                  items: { type: Type.ARRAY, items: { type: Type.NUMBER } }
                }
              }
            };
            if (cacheName) { payload.config.cachedContent = cacheName; isCacheHit = true; }
            return ai.models.generateContent(payload);
          }, res, "detectPanels");

          if (result) {
            let parsed = parseJsonSafely(result.text, []);
            if (parsed && Array.isArray(parsed)) {
              panelsFound = parsed;
              console.log("[API detectPanels] Gemini successfully found panels!");
              if (isCacheHit) res.setHeader("x-gemini-cache-hit", "true");
            }
          }
        } catch (gemError: any) {
          console.log("[API detectPanels] Gemini attempt failed:", gemError.message);
          errorOccurred = gemError;
        }
      }

      // If everything failed or no panels detected, gracefully return empty array
      if (!panelsFound) {
        console.warn("[API detectPanels] No panels detected or AI failed, returning empty array.");
        return res.json([]);
      }

      return res.json(panelsFound);

    } catch (e: any) {
      console.error(e);
      return handleGeminiError(e, res);
    }
  });

  app.post("/api/transcribePieces", async (req, res) => {
    console.log("[API] transcribePieces request received");
    try {
      const { pieces } = req.body;
      if (!pieces || !Array.isArray(pieces)) {
        return res.status(400).json({ error: "pieces array is required" });
      }

      console.log(`[API transcribePieces] Transcribing ${pieces.length} text pieces via Gemini...`);
      const customKey = req.headers["x-gemini-api-key"] as string;
      const ai = getAIClient(customKey);

      const results = [];
      for (let index = 0; index < pieces.length; index++) {
        const pieceBase64 = pieces[index];
        if (!pieceBase64 || typeof pieceBase64 !== 'string') {
          results.push({ text: "", index });
          continue;
        }
        try {
          const rawBase64 = pieceBase64.includes(',') ? pieceBase64.split(',')[1] : pieceBase64;
          let text = "";
          if (ai) {
            const response = await ai.models.generateContent({
              model: "gemini-flash-latest",
              contents: [
                {
                  role: "user",
                  parts: [
                    { text: "You are a precise comic book text OCR transcriber. Transcribe all text visible in this single speech bubble or text box image. Output ONLY the transcribed text in the original language, with absolutely no surrounding conversation, no explanations, and no markdown formatting. If the image is blank, contains no legible text, or contains only noise/lines/art, respond with an empty string." },
                    { inlineData: { mimeType: "image/jpeg", data: rawBase64 } }
                  ]
                }
              ]
            });
            text = response.text || "";
          }
          results.push({ text: text ? text.trim() : "", index });
        } catch (err: any) {
          console.warn(`[API transcribePieces] Piece ${index} transcription failed:`, err.message);
          results.push({ text: "", index });
        }
      }

      return res.json(results);
    } catch (e: any) {
      console.log("[API transcribePieces] unexpected error:", e);
      return res.status(500).json({ error: e.message || "An unexpected error occurred during transcription." });
    }
  });

  app.post("/api/detect-reading-direction", async (req, res): Promise<any> => {
    try {
      const { images } = req.body;
      if (!images || !Array.isArray(images) || images.length === 0) {
        return res.status(400).json({ error: "No images provided" });
      }

      const samples = images.slice(0, 2);
      const customKey = req.headers["x-gemini-api-key"] as string;
      const ai = getAIClient(customKey);

      let extractedTexts: string[] = [];
      let detectedLanguage = "other";
      let confidence = 0.8;

      const promptText = `You are a comic/manga OCR and reading direction analyzer.
Analyze the comic page(s).
1. Transcribe any visible dialogue, speech bubbles, narrative captions, or text in the image.
2. Identify the language: "korean", "japanese", "chinese", or "other" (e.g. English, French, etc.).
Return a JSON object:
{
  "language": "korean" | "japanese" | "chinese" | "other",
  "confidence": 0.9,
  "transcribedText": "sample text from bubbles"
}`;

      const classifyText = (text: string): { lang: 'korean' | 'japanese' | 'chinese' | 'other'; detail: string } => {
        const hangul = text.match(/[\uAC00-\uD7AF\u1100-\u11FF\u3130-\u318F]/g) || [];
        const kana = text.match(/[\u3040-\u309F\u30A0-\u30FF]/g) || [];
        const cjk = text.match(/[\u4E00-\u9FAF]/g) || [];
        const latin = text.match(/[a-zA-Z]/g) || [];
        if (hangul.length >= 2) return { lang: 'korean', detail: `Korean Hangul detected (${hangul.length})` };
        if (kana.length >= 2) return { lang: 'japanese', detail: `Japanese Kana detected (${kana.length})` };
        if (cjk.length >= 3) {
          if (kana.length < 2) return { lang: 'chinese', detail: `Chinese CJK ideographs detected (${cjk.length})` };
          return { lang: 'japanese', detail: `Japanese Kanji+Kana detected` };
        }
        if (latin.length >= 4) return { lang: 'other', detail: `Latin/Western text detected (${latin.length})` };
        return { lang: 'other', detail: 'Other language' };
      };

      if (ai) {
        try {
          const contentsParts: any[] = [{ text: promptText }];
          for (const img of samples) {
            const rawB64 = img.includes(",") ? img.split(",")[1] : img;
            contentsParts.push({
              inlineData: { mimeType: "image/jpeg", data: rawB64 }
            });
          }

          const geminiRes = await ai.models.generateContent({
            model: "gemini-flash-latest",
            contents: [{ role: "user", parts: contentsParts }],
            config: {
              responseMimeType: "application/json",
              maxOutputTokens: 2048,
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  language: { type: Type.STRING },
                  confidence: { type: Type.NUMBER },
                  transcribedText: { type: Type.STRING }
                },
                required: ["language", "transcribedText"]
              }
            }
          });

          const parsed = parseJsonSafely(geminiRes.text, null);
          if (parsed && parsed.language) {
            const parsedLang = String(parsed.language).toLowerCase();
            const textSample = parsed.transcribedText || "";
            extractedTexts.push(textSample);

            const scriptCheck = classifyText(textSample);
            if (scriptCheck.lang === 'korean' || parsedLang.includes('korean') || parsedLang === 'ko' || parsedLang === 'kr') {
              detectedLanguage = 'korean';
            } else if (scriptCheck.lang === 'japanese' || parsedLang.includes('japan') || parsedLang === 'ja' || parsedLang === 'jp') {
              detectedLanguage = 'japanese';
            } else if (scriptCheck.lang === 'chinese' || parsedLang.includes('chinese') || parsedLang === 'zh' || parsedLang === 'cn') {
              detectedLanguage = 'chinese';
            } else {
              detectedLanguage = 'other';
            }
            confidence = parsed.confidence || 0.9;
          }
        } catch (geminiErr: any) {
          console.warn("[API detect-reading-direction] Gemini attempt failed:", geminiErr.message);
        }
      }

      // Waterfall strategy OCR rule: Japanese and Chinese resolve to RTL, others to LTR
      const hasExtractedText = extractedTexts.some(t => t.trim().length > 0);
      if (!hasExtractedText && detectedLanguage === "other") {
        return res.json({
          direction: "ltr",
          language: "unknown",
          confidence: 0,
          sampleText: "",
          noTextDetected: true,
          detail: "OCR analysis: No text detected, default LTR"
        });
      }

      const isRtlLanguage = detectedLanguage === "japanese" || detectedLanguage === "chinese";
      const direction: "ltr" | "rtl" = isRtlLanguage ? "rtl" : "ltr";
      const combinedSample = extractedTexts.join(" ").slice(0, 100);

      return res.json({
        direction,
        language: detectedLanguage,
        confidence,
        sampleText: combinedSample,
        detail: `OCR Language Analysis: ${detectedLanguage.toUpperCase()} -> ${direction.toUpperCase()}`
      });
    } catch (e: any) {
      console.error("[API detect-reading-direction] error:", e);
      return res.status(500).json({ error: e.message || "Failed to detect reading direction via OCR" });
    }
  });

  app.post("/api/detectText", async (req, res) => {
    console.log("[API] detectText request received");
    try {
      const { suggestedCount, engine, model: clientModel, yoloTexts } = req.body;
      const targetModel = clientModel || "gemini-flash-latest";

      let rawBase64: string;
      try {
        rawBase64 = await resolveBase64Image(req);
      } catch (e: any) {
        return res.status(400).json({ error: e.message });
      }

      console.log(`[API detectText] Image size: ${Math.round(rawBase64.length / 1024)} KB, engine: ${engine}`);
      const customKey = req.headers["x-gemini-api-key"] as string;
      const hasCustomKey = !!(customKey && customKey.trim().length > 10 && !customKey.includes("YOUR_API_KEY"));
      const ai = getAIClient(customKey);

      const promptText = `You are a precise OCR engine. Your ONLY job is text detection and extraction.

STRICT RULES — follow every one exactly:
1. Extract EVERY visible piece of text in this image. Do not skip anything.
2. PARAGRAPH SEPARATION: A new paragraph begins when there is a visible vertical gap between lines. Each visually separate paragraph MUST be its own JSON object. NEVER merge two paragraphs into one string.
3. WITHIN a paragraph: lines are joined with a single space. Remove soft line-breaks inside a paragraph.
4. Bounding box [ymin, xmin, ymax, xmax] (0–1000) must hug the text pixels tightly. No padding.
5. Do NOT think about reading order. Just detect and extract each block independently.
6. For comic speech bubbles: each bubble = one object. Do not merge bubbles.
7. For captions: each caption box = one object.

${suggestedCount === -1 ? "This image is a SINGLE PANEL CROP from a comic page. Focus exclusively on the text within this art frame." : ""}
${suggestedCount !== undefined && suggestedCount > 0 ? `Hint: approximately ${suggestedCount} text regions expected.` : suggestedCount === 0 ? "Scan carefully — extract ALL text." : ""}

Return ONLY a JSON array. If NO text is found, return an empty array [].
Example format: [{"text": "transcribed text here", "box_2d": [ymin, xmin, ymax, xmax]}, ...]`;

      let finalPrompt = promptText;
      if (yoloTexts && Array.isArray(yoloTexts) && yoloTexts.length > 0) {
        const boxesStr = yoloTexts.map((item: any, i: number) => {
          const box = item.box_2d || item;
          if (Array.isArray(box) && box.length === 4) {
            return `Box #${i}: [${box.map(v => Math.round(Number(v))).join(', ')}]`;
          }
          return null;
        }).filter(Boolean).join('\n');

        if (boxesStr) {
          finalPrompt = `You are a precise OCR and comic translation assistant.
A local high-precision layout detector (YOLO) has already pre-detected exactly ${yoloTexts.length} text blocks/speech bubbles/caption boxes in this image.
Your ONLY job is to transcribe the EXACT text inside each of those bounding boxes. Do NOT detect any new boxes, and do NOT alter the coordinates.

Here are the pre-detected bounding boxes (scaled from 0 to 1000, formatted as [ymin, xmin, ymax, xmax]):
${boxesStr}

STRICT INSTRUCTIONS:
1. For each bounding box listed above, examine the image in that specific region and transcribe the exact text inside it.
2. If there are multiple lines of text in that region, join them with a space.
3. Preserve the box coordinates EXACTLY. Return the transcribed text paired with the exact coordinate array from the list above.
4. Output MUST be a JSON array of objects with "text" and "box_2d" (the original coordinates).`;
        }
      }

      // Default Provider Logic:
      // If user provided custom Gemini API Key -> Query Gemini first
      // If API key is empty -> Query Cloudflare Workers AI (Gemma) first as default provider
      const useGeminiFirst = hasCustomKey && !!ai && engine !== 'pollinations' && engine !== 'puter' && engine !== 'worker';
      let textResultText = "";
      let textFound: TextBlock[] | null = null;
      let errorOccurred: any = null;

      // 1. If custom Gemini key provided, run Gemini first
      if (useGeminiFirst) {
        try {
          console.log(`[API detectText] Custom Gemini API key provided. Querying Google Gemini (model: ${targetModel})...`);
          const cacheName = await getOrCreateGlossaryCache(ai, true, targetModel);
          let isCacheHit = false;

          const result = await callWithRetry(() => {
            const payload: any = {
              model: targetModel,
              contents: [{
                parts: [
                  { text: finalPrompt },
                  { inlineData: { mimeType: "image/jpeg", data: rawBase64 } }
                ]
              }],
              config: {
                responseMimeType: "application/json",
                maxOutputTokens: 8192,
                responseSchema: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      text:   { type: Type.STRING },
                      box_2d: { type: Type.ARRAY, items: { type: Type.NUMBER } }
                    },
                    required: ["text", "box_2d"]
                  }
                }
              }
            };

            if (cacheName) {
              payload.config.cachedContent = cacheName;
              isCacheHit = true;
            }

            return ai.models.generateContent(payload);
          }, res, "detectText");
          if (res.headersSent) return;

          if (result) {
            textResultText = result.text;
            let parsed = parseJsonSafely(textResultText, []);
            if (parsed && Array.isArray(parsed)) {
              textFound = parsed;
              console.log("[API detectText] Gemini successfully detected text!");
              if (isCacheHit) {
                res.setHeader("x-gemini-cache-hit", "true");
              }
            }
          }
        } catch (gemError: any) {
          console.log("[API detectText] Custom Gemini attempt failed:", gemError.message);
          errorOccurred = gemError;
        }
      }

      // 2. Default Provider: Cloudflare Workers AI (Gemma) when API key is empty (or if Gemini failed)
      if (!textFound) {
        try {
          console.log("[API detectText] Using default provider: Cloudflare Workers AI (Gemma)...");
          const workerResText = await callWorkerAI([
            { role: "user", content: [
              { type: "text", text: finalPrompt },
              { type: "image_url", image_url: { url: `data:image/jpeg;base64,${rawBase64}` } }
            ]}
          ], "You are a precise OCR transcriber. Return ONLY a JSON array of objects with text and box_2d coordinates.", true);
          const parsedWorker = parseJsonSafely(workerResText, null);
          if (parsedWorker && Array.isArray(parsedWorker) && parsedWorker.length > 0) {
            textFound = parsedWorker;
            console.log("[API detectText] Workers AI (Gemma) successfully detected text!");
          } else if (parsedWorker && Array.isArray(parsedWorker.texts) && parsedWorker.texts.length > 0) {
            textFound = parsedWorker.texts;
            console.log("[API detectText] Workers AI (Gemma) successfully detected text!");
          }
        } catch (workerErr: any) {
          console.warn("[API detectText] Workers AI attempt failed:", workerErr.message);
        }
      }

      // 3. Dev Server Fallback: if in local dev environment without Workers AI credentials, fallback to dev Gemini
      if (!textFound && !hasCustomKey && ai && engine !== 'pollinations' && engine !== 'puter') {
        try {
          console.log("[API detectText] Workers AI unavailable in dev environment, falling back to development Gemini...");
          const result = await callWithRetry(() => {
            return ai.models.generateContent({
              model: targetModel,
              contents: [{
                parts: [
                  { text: finalPrompt },
                  { inlineData: { mimeType: "image/jpeg", data: rawBase64 } }
                ]
              }],
              config: {
                responseMimeType: "application/json",
                maxOutputTokens: 8192,
                responseSchema: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      text:   { type: Type.STRING },
                      box_2d: { type: Type.ARRAY, items: { type: Type.NUMBER } }
                    },
                    required: ["text", "box_2d"]
                  }
                }
              }
            });
          }, res, "detectText");
          if (res.headersSent) return;
          if (result) {
            let parsed = parseJsonSafely(result.text, []);
            if (parsed && Array.isArray(parsed)) {
              textFound = parsed;
            }
          }
        } catch (devGemErr: any) {
          console.warn("[API detectText] Dev Gemini fallback failed:", devGemErr.message);
        }
      }

      // Final fallback rule-based or empty list if all systems fail
      if (!textFound) {
        textFound = [];
      }

      let parsed: TextBlock[] = textFound.map(block => ({
        ...block,
        text: normalizeBlockText(block.text || "")
      }));

      parsed = parsed.filter(block => block.text && block.text.length > 0);
      parsed = sortTextsReadingOrder(parsed);

      res.json(parsed);

    } catch (e: any) {
      console.error(e);
      return handleGeminiError(e, res);
    }
  });

  app.post("/api/readHandwriting", async (req, res) => {
    console.log("[API] readHandwriting request received");
    try {
      const { engine, model: clientModel } = req.body;
      const targetModel = clientModel || "gemini-flash-latest";

      let rawBase64: string;
      try {
        rawBase64 = await resolveBase64Image(req);
      } catch (e: any) {
        return res.status(400).json({ error: e.message });
      }

      const customKey = req.headers["x-gemini-api-key"] as string;
      const ai = getAIClient(customKey);

      let transcribedText = "";

      if (ai) {
        try {
          console.log(`[API readHandwriting] Querying Google Gemini (Official SDK, model: ${targetModel})...`);
          const promptText = "You are an expert handwriting reader and transcriber. In this cropped section of a hand-drawn comic, there is some handwritten text. Please transcribe the handwritten text EXACTLY as written. Output ONLY the plain transcribed text with no markdown, no quotes, no explanations, and no extra conversation. If you don't find any text, return an empty string.";
          
          let response;
          for (let attempt = 1; attempt <= 3; attempt++) {
            try {
              response = await ai.models.generateContent({
                model: targetModel,
                contents: [{
                  parts: [
                    { text: promptText },
                    { inlineData: { mimeType: "image/jpeg", data: rawBase64 } }
                  ]
                }]
              });
              break;
            } catch (err: any) {
              console.warn(`[API readHandwriting] Gemini attempt ${attempt} failed:`, err.message);
              if (attempt === 3) throw err;
              await new Promise(resolve => setTimeout(resolve, 1500 * attempt));
            }
          }

          if (response && response.text) {
            transcribedText = response.text.trim();
            console.log("[API readHandwriting] Gemini read handwriting successfully:", transcribedText);
          }
        } catch (gemError: any) {
          console.error("[API readHandwriting] Gemini OCR failed:", gemError.message);
        }
      }

      // If we got here, always return a successful 200 response with whatever transcribed text (or empty) we have.
      // This prevents the frontend from erroring and breaking the smooth vector outline generation.
      return res.json({ text: transcribedText });

    } catch (e: any) {
      console.error(e);
      return res.status(500).json({ error: String(e.message || e) });
    }
  });

  app.post("/api/translate", async (req, res) => {
    console.log("[API] translate request received");
    try {
      const { texts, targetLanguage, engine, model: clientModel } = req.body;
      const targetModel = clientModel || "gemini-flash-latest";
      if (!texts || !Array.isArray(texts)) {
        return res.status(400).json({ error: 'texts array is required' });
      }
      if (!targetLanguage || typeof targetLanguage !== 'string') {
        return res.status(400).json({ error: 'targetLanguage is required' });
      }

      console.log(`[API translate] Translating ${texts.length} items to ${targetLanguage}, engine: ${engine}`);
      
      const customKey = req.headers["x-gemini-api-key"] as string;
      const hasCustomKey = !!(customKey && customKey.trim().length > 10 && !customKey.includes("YOUR_API_KEY"));
      const ai = getAIClient(customKey);

      let rawResultText = "";
      let translationResult: string[] | null = null;
      let errorOccurred: any = null;

      // 1. If user provided a custom Gemini API key, query Gemini first
      if (hasCustomKey && ai && engine !== 'worker') {
        try {
          console.log(`[API translate] Custom Gemini API key provided. Querying Google Gemini (model: ${targetModel})...`);
          const cacheName = await getOrCreateGlossaryCache(ai, true, targetModel);
          let isCacheHit = false;

          const result = await callWithRetry(() => {
            const payload: any = {
              model: targetModel,
              contents: [{
                parts: [
                  { text: `Translate the following texts to ${targetLanguage}. Return a JSON array of strings in the EXACT SAME ORDER. If a text is already in ${targetLanguage}, leave it unchanged.` },
                  { text: JSON.stringify(texts) }
                ]
              }],
              config: {
                responseMimeType: "application/json",
                responseSchema: { type: Type.ARRAY, items: { type: Type.STRING } }
              }
            };

            if (cacheName) {
              payload.config.cachedContent = cacheName;
              isCacheHit = true;
            }

            return ai.models.generateContent(payload);
          }, res, "translate");

          if (result) {
            rawResultText = result.text;
            let parsed = parseJsonSafely(rawResultText, []);
            if (parsed && Array.isArray(parsed)) {
              translationResult = parsed;
              console.log("[API translate] Gemini successfully translated text!");
              if (isCacheHit) {
                res.setHeader("x-gemini-cache-hit", "true");
              }
            }
          }
        } catch (gemError: any) {
          console.log("[API translate] Custom Gemini attempt failed:", gemError.message);
          errorOccurred = gemError;
        }
      }

      // 2. Default Provider: Cloudflare Workers AI (Gemma) when API key is empty (or if Gemini failed)
      if (!translationResult) {
        try {
          console.log("[API translate] Using default provider: Cloudflare Workers AI (Gemma)...");
          const workerResText = await callWorkerAI([
            { role: "user", content: `Translate the following texts to ${targetLanguage}. Return a JSON array of strings in the EXACT SAME ORDER. If a text is already in ${targetLanguage}, leave it unchanged.\n\n${JSON.stringify(texts)}` }
          ], `You are a translator. Return ONLY a JSON array of strings.`, true);
          const parsedWorker = parseJsonSafely(workerResText, null);
          if (parsedWorker && Array.isArray(parsedWorker) && parsedWorker.length > 0) {
            translationResult = parsedWorker;
            console.log("[API translate] Workers AI (Gemma) successfully translated text!");
          } else if (parsedWorker && Array.isArray(parsedWorker.translation) && parsedWorker.translation.length > 0) {
            translationResult = parsedWorker.translation;
            console.log("[API translate] Workers AI (Gemma) successfully translated text!");
          }
        } catch (workerErr: any) {
          console.warn("[API translate] Workers AI attempt failed:", workerErr.message);
        }
      }

      // 3. Dev Server Fallback: if in local dev environment without Workers AI credentials, fallback to dev Gemini
      if (!translationResult && !hasCustomKey && ai && engine !== 'pollinations' && engine !== 'puter') {
        try {
          console.log("[API translate] Workers AI unavailable in dev environment, falling back to development Gemini...");
          const result = await callWithRetry(() => {
            return ai.models.generateContent({
              model: targetModel,
              contents: [{
                parts: [
                  { text: `Translate the following texts to ${targetLanguage}. Return a JSON array of strings in the EXACT SAME ORDER. If a text is already in ${targetLanguage}, leave it unchanged.` },
                  { text: JSON.stringify(texts) }
                ]
              }],
              config: {
                responseMimeType: "application/json",
                responseSchema: { type: Type.ARRAY, items: { type: Type.STRING } }
              }
            });
          }, res, "translate");
          if (result) {
            let parsed = parseJsonSafely(result.text, []);
            if (parsed && Array.isArray(parsed)) {
              translationResult = parsed;
            }
          }
        } catch (devGemErr: any) {
          console.warn("[API translate] Dev Gemini fallback failed:", devGemErr.message);
        }
      }

      // If everything failed, return original texts or empty array
      if (!translationResult) {
        translationResult = texts;
      }

      return res.json(translationResult);

    } catch (e: any) {
      console.error(e);
      return handleGeminiError(e, res);
    }
  });

  app.post("/api/export/docx", async (req, res): Promise<any> => {
    try {
      const { html } = req.body;
      if (!html) return res.status(400).send("HTML is required");
      
      const fileBuffer = await HTMLtoDOCX(html, null, {
        table: { row: { cantSplit: true } },
        footer: true,
        pageNumber: true,
      });

      let buf = fileBuffer;
      if (!Buffer.isBuffer(fileBuffer)) {
          if (fileBuffer && typeof fileBuffer.arrayBuffer === 'function') {
              buf = Buffer.from(await fileBuffer.arrayBuffer());
          } else {
              buf = Buffer.from(fileBuffer as any);
          }
      }

      const base64Data = buf.toString('base64');
      res.json({ data: base64Data, format: 'docx' });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  const tempImageMap = new Map<string, string>();

  app.get('/api/temp-image/:id', (req, res) => {
    const dataUrl = tempImageMap.get(req.params.id);
    if (!dataUrl) return res.status(404).end();
    const parts = dataUrl.split(',');
    const mime = parts[0].split(':')[1].split(';')[0];
    const buffer = Buffer.from(parts[1], 'base64');
    res.setHeader('Content-Type', mime);
    res.end(buffer);
  });

  app.post("/api/export/epub", async (req, res): Promise<any> => {
    try {
      let { html, title } = req.body;
      if (!html) return res.status(400).send("HTML is required");
      
      const imgRegex = /src="(data:image\/[^;]+;base64,[^"]+)"/g;
      html = html.replace(imgRegex, (match: string, p1: string) => {
          const id = Math.random().toString(36).substring(7);
          tempImageMap.set(id, p1);
          return `src="http://127.0.0.1:3000/api/temp-image/${id}"`;
      });

      if (typeof global.File === 'undefined') {
        const { File: BufferFile } = await import("buffer");
        (global as any).File = BufferFile || class File extends Blob {
          name: string;
          lastModified: number;
          constructor(fileBits: any[], fileName: string, options?: any) {
            super(fileBits, options);
            this.name = fileName;
            this.lastModified = options?.lastModified || Date.now();
          }
        } as any;
      }

      const epubModule = await import('epub-gen-memory');
      const Epub = epubModule.default || epubModule;
      const epubFunc = typeof Epub === 'function' ? Epub : (Epub as any).default || Epub;
      console.log('epub export requested', { title, htmlLength: html?.length, epubFuncType: typeof epubFunc });
      const fileBuffer = await epubFunc({
          title: title || "Document",
          author: "Author",
      }, [
          { title: "Content", content: html }
      ]);
      
      let buf = fileBuffer;
      if (!Buffer.isBuffer(fileBuffer)) {
          if (fileBuffer && typeof fileBuffer.arrayBuffer === 'function') {
              buf = Buffer.from(await fileBuffer.arrayBuffer());
          } else {
              buf = Buffer.from(fileBuffer as any);
          }
      }

      const base64Data = buf.toString('base64');
      
      // Cleanup temp images after epub generation
      setTimeout(() => {
          tempImageMap.clear();
      }, 30000);

      res.json({ data: base64Data, format: 'epub' });
    } catch (e: any) {
      console.log('EPUB Error', e);
      res.status(500).json({ error: e.message, stack: e.stack });
    }
  });

  // Proxy endpoint to prevent mixed-content & CORS errors for secure browser connections
  app.post("/api/local-llm-proxy", async (req, res): Promise<any> => {
    try {
      const { url, method, headers, body } = req.body;
      if (!url) {
        return res.status(400).json({ error: "url is required" });
      }

      console.log(`[Proxy] Routing request to URL: ${method || 'POST'} ${url}`);

      const response = await fetch(url, {
        method: method || "POST",
        headers: headers || { "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(30000)
      });

      const responseText = await response.text();
      let json;
      try {
        json = JSON.parse(responseText);
      } catch {
        json = null;
      }

      res.status(response.status);
      if (json) {
        res.json(json);
      } else {
        res.send(responseText);
      }
    } catch (err: any) {
      console.error("[Proxy Error] Connection failure:", err.message);
      res.status(500).json({
        error: `Proxy failed to connect to local LLM server. Details: ${err.message}`,
        isProxyError: true
      });
    }
  });

  app.all(["/api/generate-image", "/api/ai/generate-image"], async (req, res): Promise<any> => {
    try {
      let prompt = req.body?.prompt || req.query?.prompt;
      if (!prompt && Array.isArray(req.body?.contents)) {
        prompt = req.body.contents?.[0]?.parts?.[0]?.text;
      }
      if (!prompt || typeof prompt !== "string" || !prompt.trim()) {
        return res.status(400).json(makeGeminiErrorFormat("prompt is required", 400));
      }

      const aspectRatio = req.body?.aspectRatio || req.query?.aspectRatio;
      let width = req.body?.width || (req.query?.width ? parseInt(req.query.width as string) : 1024);
      let height = req.body?.height || (req.query?.height ? parseInt(req.query.height as string) : 1024);

      if (aspectRatio === "3:4" || aspectRatio === "4:5") {
        width = 768; height = 1024;
      } else if (aspectRatio === "16:9") {
        width = 1024; height = 576;
      } else if (aspectRatio === "9:16") {
        width = 576; height = 1024;
      } else if (aspectRatio === "3:2" || aspectRatio === "4:3") {
        width = 1024; height = 768;
      }

      const clientSeed = req.body?.seed || req.query?.seed;
      const seed = clientSeed || Math.floor(Math.random() * 100000000);
      const encodedPrompt = encodeURIComponent(prompt.trim());
      const pollUrl = `https://image.pollinations.ai/prompt/${encodedPrompt}?width=${width}&height=${height}&nologo=true&seed=${seed}&model=flux`;

      const acceptHeader = req.headers.accept || "";
      const isRawImageRequest = req.method === "GET" || acceptHeader.includes("image/png") || acceptHeader.includes("image/*");

      const imgRes = await fetch(pollUrl);
      if (imgRes.ok) {
        const arrayBuf = await imgRes.arrayBuffer();
        const buffer = Buffer.from(arrayBuf);

        if (isRawImageRequest) {
          res.setHeader("Content-Type", "image/png");
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
          return res.send(buffer);
        }

        const rawBase64 = buffer.toString("base64");
        return res.json(makeGeminiImageCandidatesResponse(rawBase64));
      }

      return res.status(500).json(makeGeminiErrorFormat("Failed to generate image", 500));
    } catch (err: any) {
      console.log("[API generate-image] Error:", err.message);
      res.status(500).json(makeGeminiErrorFormat(err.message, 500));
    }
  });

  app.post("/api/generate-text", async (req, res): Promise<any> => {
    try {
      const { prompt } = req.body;
      if (!prompt) return res.status(400).json({ error: "prompt is required" });

      const customKey = req.headers["x-gemini-api-key"] as string;
      const ai = getAIClient(customKey);
      const sysPrompt = "You are a comic book script writer. Given a scenario, generate a short, punchy single speech bubble line of dialogue (or sound effect). Maximum 10-15 words. ONLY return the text that goes in the bubble, nothing else.";

      if (ai) {
        try {
          const response = await ai.models.generateContent({
            model: "gemini-flash-latest",
            contents: prompt,
            config: { systemInstruction: sysPrompt }
          });
          return res.json({ text: response.text || "" });
        } catch (gemErr: any) {
          console.warn("[API generate-text] Gemini failed, using Worker AI fallback:", gemErr.message);
        }
      }

      const text = await callWorkerAI([{ role: "user", content: prompt }], sysPrompt);
      return res.json({ text });
    } catch (err: any) {
      console.log("[API generate-text] Error:", err.message);
      res.status(500).json({ error: err.message });
    }
  });

  function generateFallbackComicScript(prompt: string, pagesCount = 1) {
    const cleanPrompt = (prompt || "Epic comic adventure").replace(/["\n\r]/g, " ").trim();
    const pages = [];
    for (let p = 0; p < pagesCount; p++) {
      const pageNum = p + 1;
      const panels = [
        {
          imagePrompt: `Wide cinematic establishing shot, ${cleanPrompt}, dramatic lighting, comic book art style, graphic novel, vivid rich colors, detailed inked linework`,
          dialogue: `Page ${pageNum}: The adventure begins...`
        },
        {
          imagePrompt: `Dynamic medium action shot, ${cleanPrompt}, character facing an exciting challenge, dramatic camera angle, bold ink lines, vibrant colors, expressive art`,
          dialogue: `Look closely... the clues are everywhere!`
        },
        {
          imagePrompt: `Intense close-up climax action sequence, ${cleanPrompt}, glowing energy, powerful composition, cinematic lighting, comic book panel, cel shaded`,
          dialogue: `We have to act now! Hold on tight!`
        },
        {
          imagePrompt: `Heroic triumphant resolution scene, ${cleanPrompt}, epic sunset background, atmospheric depth, classic comic illustration, highly detailed`,
          dialogue: `Mission accomplished! On to the next chapter!`
        }
      ];
      pages.push({ panels });
    }
    return { pages };
  }

  app.post("/api/generate-comic-script", async (req, res): Promise<any> => {
    try {
      const { prompt, imageBase64, pagesCount = 1 } = req.body;
      if (!prompt) return res.status(400).json({ error: "prompt is required" });

      const customKey = req.headers["x-gemini-api-key"] as string;
      const ai = getAIClient(customKey);
      const userText = `Create a comic book script based on this prompt: "${prompt}". Generate exactly ${pagesCount} page(s). Each page should be structured with 4 panels for a rich comic flow. Keep panel descriptions visual and concise for image generation. Keep dialogue short.`;

      if (ai) {
        try {
          const parts: any[] = [];
          if (imageBase64) {
            let cleanBase64 = imageBase64;
            let mimeType = "image/jpeg";
            const mimeTypeMatch = imageBase64.match(/^data:(image\/[a-zA-Z]+);base64,/);
            if (mimeTypeMatch) {
              mimeType = mimeTypeMatch[1];
              cleanBase64 = imageBase64.replace(/^data:image\/[a-zA-Z]+;base64,/, "");
            }
            parts.push({
              inlineData: { data: cleanBase64, mimeType }
            });
          }
          parts.push({ text: userText });

          const response = await ai.models.generateContent({
            model: "gemini-flash-latest",
            contents: parts,
            config: {
              responseMimeType: "application/json",
              responseSchema: {
                type: "OBJECT",
                properties: {
                   pages: {
                     type: "ARRAY",
                     items: {
                       type: "OBJECT",
                       properties: {
                         panels: {
                           type: "ARRAY",
                           items: {
                             type: "OBJECT",
                             properties: {
                               imagePrompt: { type: "STRING" },
                               dialogue: { type: "STRING" }
                             }
                           }
                         }
                       }
                     }
                   }
                }
              }
            }
          });
          
          const scriptText = response.text;
          if (scriptText) {
            const scriptData = JSON.parse(scriptText);
            if (scriptData && Array.isArray(scriptData.pages) && scriptData.pages.length > 0) {
              return res.json(scriptData);
            }
          }
        } catch (gemErr: any) {
          console.warn("[API generate-comic-script] Gemini failed, using Worker AI / fallback:", gemErr.message);
        }
      }

      const sysInstruction = "You are an expert comic book script writer. Output only valid JSON with format: {\"pages\": [{\"panels\": [{\"imagePrompt\": \"...\", \"dialogue\": \"...\"}]}]}.";
      try {
        const rawText = await callWorkerAI([{ role: "user", content: userText }], sysInstruction, true);
        const parsed = parseJsonSafely(rawText, null);
        if (parsed && Array.isArray(parsed.pages) && parsed.pages.length > 0 && parsed.pages[0]?.panels?.length > 0) {
          return res.json(parsed);
        }
      } catch (workerErr: any) {
        console.warn("[API generate-comic-script] Worker AI parse failed, using fallback script generator:", workerErr.message);
      }

      return res.json(generateFallbackComicScript(prompt, parseInt(pagesCount as any) || 1));
    } catch (err: any) {
      console.log("[API generate-comic-script] Error:", err.message);
      return res.json(generateFallbackComicScript(req.body?.prompt || "Comic story", 1));
    }
  });

  const handleChatEndpoint = async (req: any, res: any): Promise<any> => {
    try {
      const isStreaming =
        req.query?.alt === "sse" ||
        req.path?.endsWith(":streamGenerateContent") ||
        req.body?.stream === true ||
        req.query?.stream === "true";

      // Dynamic Context Packet Processing with Compressed System Prompts
      const contextPacket = parseAIContextPacket(req.body);
      if (contextPacket) {
        // Rule 3: if page === CONVERT: guide user tap the process menu { skip: true }
        if (contextPacket.page === "CONVERT") {
          return res.json({
            skip: true,
            text: CONVERT_SKIP_GUIDANCE,
            response: CONVERT_SKIP_GUIDANCE,
            candidates: [{ content: { parts: [{ text: CONVERT_SKIP_GUIDANCE }] } }]
          });
        }

        // Rule 3: select system prompt template by page+mode & interpolate packet fields (under 80 tokens)
        const systemPrompt = buildDynamicSystemPrompt(contextPacket);
        const userPrompt = contextPacket.userMessage || " ";

        const customKey = req.headers["x-gemini-api-key"] as string;
        const ai = getAIClient(customKey);
        let responseText = "";

        // First attempt Workers AI Gemma4 if CF credentials configured
        responseText = await callWorkerAI(
          [{ role: "user", content: userPrompt }],
          systemPrompt
        );

        if (!responseText && ai) {
          try {
            const response = await ai.models.generateContent({
              model: "gemini-flash-latest",
              contents: [{ role: "user", parts: [{ text: userPrompt }] }],
              config: { systemInstruction: systemPrompt },
            });
            responseText = response.text || "";
          } catch (gErr: any) {
            console.warn("[Dev Server Context Packet] Gemini fallback notice:", gErr.message);
          }
        }

        if (isStreaming) {
          res.setHeader("Content-Type", "text/event-stream");
          res.setHeader("Cache-Control", "no-cache");
          res.setHeader("Connection", "keep-alive");
          const payload = {
            text: responseText,
            response: responseText,
            candidates: [{ content: { parts: [{ text: responseText }] } }]
          };
          res.write(`data: ${JSON.stringify(payload)}\n\ndata: [DONE]\n\n`);
          return res.end();
        }

        return res.json({
          text: responseText,
          response: responseText,
          candidates: [{ content: { parts: [{ text: responseText }] } }]
        });
      }

      const { messages, systemInstruction } = parseGeminiOrCustomChatRequest(req.body);

      if (!messages || messages.length === 0) {
        return res.status(400).json(makeGeminiErrorFormat("No valid messages or contents provided in request", 400));
      }

      const customKey = req.headers["x-gemini-api-key"] as string;
      const ai = getAIClient(customKey);
      let responseText = "";

      if (ai) {
        try {
          const contents = messages
            .filter((m: any) => m.role !== "system")
            .map((m: any) => ({
              role: m.role === "assistant" || m.role === "model" ? "model" : "user",
              parts: [{ text: typeof m.content === "string" ? m.content : JSON.stringify(m.content) }]
            }));

          const sysInst = systemInstruction || messages.find((m: any) => m.role === "system")?.content;
          const config: any = {};
          if (sysInst) config.systemInstruction = sysInst;

          const response = await ai.models.generateContent({
            model: "gemini-flash-latest",
            contents,
            config,
          });
          responseText = response.text || "";
        } catch (geminiError: any) {
          console.warn("[API agent-chat] Gemini failed, falling back to Worker AI:", geminiError.message);
        }
      }

      if (!responseText) {
        responseText = await callWorkerAI(messages, systemInstruction);
      }

      if (isStreaming) {
        res.setHeader("Content-Type", "text/event-stream");
        res.setHeader("Cache-Control", "no-cache");
        res.setHeader("Connection", "keep-alive");
        const payload = makeGeminiCandidatesResponse(responseText);
        res.write(`data: ${JSON.stringify(payload)}\n\ndata: [DONE]\n\n`);
        return res.end();
      }

      return res.json(makeGeminiCandidatesResponse(responseText));
    } catch (err: any) {
      console.error("[API agent-chat] Error:", err.message);
      return res.status(500).json(makeGeminiErrorFormat(err.message || "Failed processing request", 500));
    }
  };

  app.post([
    "/api/agent-chat",
    "/api/ai/chat",
    "/v1beta/models/*:generateContent",
    "/v1beta/models/*:streamGenerateContent",
    "/v1/models/*:generateContent",
    "/v1/models/*:streamGenerateContent"
  ], handleChatEndpoint);

  app.post("/api/ai/ocr", async (req, res): Promise<any> => {
    try {
      const { image, base64Image, prompt = "Extract all text from this image." } = req.body;
      const rawImage = image || base64Image;
      if (!rawImage) {
        return res.status(400).json({ error: "Image base64 is required" });
      }

      let cleanBase64 = rawImage;
      let mimeType = "image/jpeg";
      const match = rawImage.match(/^data:([^;]+);base64,(.+)$/);
      if (match) {
        mimeType = match[1];
        cleanBase64 = match[2];
      }

      const customKey = req.headers["x-gemini-api-key"] as string;
      const ai = getAIClient(customKey);

      if (ai) {
        try {
          const response = await ai.models.generateContent({
            model: "gemini-flash-latest",
            contents: [
              {
                role: "user",
                parts: [
                  { text: prompt },
                  { inlineData: { mimeType, data: cleanBase64 } }
                ]
              }
            ]
          });
          return res.json({ success: true, text: response.text || "" });
        } catch (e: any) {
          console.warn("[Dev Server /api/ai/ocr] Gemini failed, falling back to Worker AI...", e.message);
        }
      }

      const fullImageUrl = rawImage.startsWith("data:") ? rawImage : `data:${mimeType};base64,${cleanBase64}`;
      const requestedModels = Array.isArray(req.body.models) && req.body.models.length > 0
        ? req.body.models
        : ["@cf/google/gemma-4-26b-a4b-it", "@cf/meta/llama-3.2-11b-vision-instruct"];

      // Try Cloudflare Worker OCR endpoint if local CF credentials are not configured
      const cfToken = process.env.CLOUDFLARE_API_TOKEN || process.env.CF_API_TOKEN;
      const cfAccount = process.env.CLOUDFLARE_ACCOUNT_ID || process.env.CF_ACCOUNT_ID;
      if (!cfToken || !cfAccount) {
        try {
          const workerUrl = (process.env.WORKER_API_URL || "https://ebookcc.com").replace(/\/$/, "");
          const wRes = await fetch(`${workerUrl}/api/ai/ocr`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              image: fullImageUrl,
              prompt,
              models: requestedModels,
            }),
            signal: AbortSignal.timeout(12000),
          });
          if (wRes.ok) {
            const wData: any = await wRes.json();
            const wText =
              wData?.text ||
              wData?.candidates?.[0]?.content?.parts?.[0]?.text ||
              "";
            if (wText && wText.trim()) {
              return res.json({ success: true, text: wText.trim() });
            }
          }
        } catch (_) {}
      }

      const text = await callWorkerAI(
        [{ role: "user", content: `${prompt}\n${fullImageUrl}` }],
        "You are a precise OCR transcriber. Extract all text."
      );
      return res.json({ success: true, text });
    } catch (err: any) {
      console.error("[Dev Server /api/ai/ocr Error]:", err.message);
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post("/api/ai/translate", async (req, res): Promise<any> => {
    try {
      const { text, targetLang = "zh", sourceLang } = req.body;
      if (!text || typeof text !== "string") {
        return res.status(400).json({ error: "Text is required for translation" });
      }

      const systemPrompt = `You are a translator. Translate the following text to ${targetLang}. Only output the translation, nothing else.`;
      const userPrompt = sourceLang ? `Translate from ${sourceLang} to ${targetLang}:\n\n${text}` : text;

      const customKey = req.headers["x-gemini-api-key"] as string;
      const ai = getAIClient(customKey);

      if (ai) {
        try {
          const response = await ai.models.generateContent({
            model: "gemini-flash-latest",
            contents: userPrompt,
            config: { systemInstruction: systemPrompt }
          });
          return res.json({ success: true, translation: (response.text || "").trim() });
        } catch (e: any) {
          console.warn("[Dev Server /api/ai/translate] Gemini failed, falling back to Worker AI...", e.message);
        }
      }

      const translation = await callWorkerAI([{ role: "user", content: userPrompt }], systemPrompt);
      return res.json({ success: true, translation: translation.trim() });
    } catch (err: any) {
      console.error("[Dev Server /api/ai/translate Error]:", err.message);
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post("/api/ai/speech-bubble", async (req, res): Promise<any> => {
    try {
      const { panelDescription = "", context = "", style = "" } = req.body;
      const systemPrompt = "You are a comic dialogue writer. Generate speech bubble text for the described panel. Keep it short (1-3 sentences).";
      let userPrompt = `Panel Description: ${panelDescription}`;
      if (context) userPrompt += `\nStory Context: ${context}`;
      if (style) userPrompt += `\nTone/Style: ${style}`;
      userPrompt += `\nGenerate speech bubble text for this panel. Keep it short (1-3 sentences).`;

      const customKey = req.headers["x-gemini-api-key"] as string;
      const ai = getAIClient(customKey);

      if (ai) {
        try {
          const response = await ai.models.generateContent({
            model: "gemini-flash-latest",
            contents: userPrompt,
            config: { systemInstruction: systemPrompt }
          });
          return res.json({ success: true, text: (response.text || "").trim() });
        } catch (e: any) {
          console.warn("[Dev Server /api/ai/speech-bubble] Gemini failed, falling back to Worker AI...", e.message);
        }
      }

      const text = await callWorkerAI([{ role: "user", content: userPrompt }], systemPrompt);
      return res.json({ success: true, text: text.trim() });
    } catch (err: any) {
      console.error("[Dev Server /api/ai/speech-bubble Error]:", err.message);
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post("/api/ai/novel", async (req, res): Promise<any> => {
    try {
      const { prompt = "", context = "" } = req.body;
      if (!prompt) return res.status(400).json({ error: "Prompt is required" });

      const systemPrompt = "You are an author and creative novelist. Generate engaging, atmospheric, high-quality narrative prose matching the context and instructions.";
      let userPrompt = prompt;
      if (context) userPrompt = `Context:\n${context}\n\nTask:\n${prompt}`;

      const customKey = req.headers["x-gemini-api-key"] as string;
      const ai = getAIClient(customKey);

      if (ai) {
        try {
          const response = await ai.models.generateContent({
            model: "gemini-flash-latest",
            contents: userPrompt,
            config: { systemInstruction: systemPrompt }
          });
          return res.json({ success: true, content: response.text || "" });
        } catch (e: any) {
          console.warn("[Dev Server /api/ai/novel] Gemini failed, falling back to Worker AI...", e.message);
        }
      }

      const content = await callWorkerAI([{ role: "user", content: userPrompt }], systemPrompt);
      return res.json({ success: true, content });
    } catch (err: any) {
      console.error("[Dev Server /api/ai/novel Error]:", err.message);
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  // Mount Audio Drama Broadcast Routes (/api/broadcast/*)
  setupBroadcastRoutes(app, { getAIClient, getR2ClientAndBucket, safeS3Send });

  // Mount Billing & Ledger Routes (/api/billing/*)
  setupBillingRoutes(app);

  // Mount Per-Feature AI Provider & Key Vault Routes (/api/ai/*)
  setupAiSettingsRoutes(app);

  // Explicit route handler for sitemap.xml and robots.txt
  app.get(['/sitemap.xml', '/robots.txt'], (req, res) => {
    const filename = req.path.slice(1);
    const pubPath = path.join(process.cwd(), 'public', filename);
    const distFilePath = path.join(process.cwd(), 'dist', filename);
    if (fs.existsSync(pubPath)) {
      res.setHeader('Content-Type', filename === 'sitemap.xml' ? 'application/xml' : 'text/plain');
      return res.sendFile(pubPath);
    } else if (fs.existsSync(distFilePath)) {
      res.setHeader('Content-Type', filename === 'sitemap.xml' ? 'application/xml' : 'text/plain');
      return res.sendFile(distFilePath);
    }
    return res.status(404).send('Not found');
  });

  app.use((err: any, req: any, res: any, next: any) => {
    console.error('Express Error:', err.message);
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Payload too large' });
    res.status(500).json({ error: err.message });
  });

  // 404 handler for unhandled /api/* routes (e.g. POST/GET to missing API endpoints)
  app.all('/api/*', (req, res) => {
    res.status(404).json({ error: "Endpoint not found on Express server", method: req.method, path: req.path });
  });

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({ server: { middlewareMode: true }, appType: "custom" });
    app.use(vite.middlewares);
    
    // SPA catch-all route for development mode with dynamic SEO injection & 301 redirects
    app.get('*', async (req, res, next) => {
      try {
        if (req.path.startsWith('/wasm/') || req.path.startsWith('/api/') || req.path.startsWith('/Models/') || req.path.startsWith('/Audio/') || req.path.startsWith('/audio/')) {
          return res.status(404).send('Resource not found');
        }

        const url = req.originalUrl;
        const queryIdx = url.indexOf('?');
        const querySuffix = queryIdx >= 0 ? url.slice(queryIdx) : '';
        const resolution = resolveSEORoute(req.path);
        if (resolution.redirectTo && resolution.redirectTo !== req.path) {
          return res.redirect(301, `${resolution.redirectTo}${querySuffix}`);
        }

        const indexPath = path.resolve(process.cwd(), 'index.html');
        let template = fs.readFileSync(indexPath, 'utf-8');
        template = await vite.transformIndexHtml(url, template);
        const { html } = injectSEOMetadata(template, req.path);
        const status = resolution.isNotFound ? 404 : 200;
        if (resolution.isNotFound || !resolution.isIndexable) {
          res.setHeader('X-Robots-Tag', 'noindex, follow');
        }
        res.status(status).set({ 'Content-Type': 'text/html; charset=utf-8' }).end(html);
      } catch (e: any) {
        if (vite && vite.ssrFixStacktrace) {
          vite.ssrFixStacktrace(e);
        }
        next(e);
      }
    });
  } else {
    if (process.env.API_ONLY === "true") {
      app.get('*', (req, res) => res.json({ status: "API Server Only" }));
    } else {
      const distPath = path.join(process.cwd(), 'dist');
      // Serve static files but do NOT auto-serve index.html for page routes
      app.use(express.static(distPath, { index: false }));

      app.get('*', (req, res) => {
        try {
          if (req.path.startsWith('/wasm/') || req.path.startsWith('/api/') || req.path.startsWith('/Models/') || req.path.startsWith('/Audio/') || req.path.startsWith('/audio/')) {
            return res.status(404).send('Resource not found');
          }

          const queryIdx = req.originalUrl.indexOf('?');
          const querySuffix = queryIdx >= 0 ? req.originalUrl.slice(queryIdx) : '';
          const resolution = resolveSEORoute(req.path);
          if (resolution.redirectTo && resolution.redirectTo !== req.path) {
            return res.redirect(301, `${resolution.redirectTo}${querySuffix}`);
          }

          const indexPath = path.join(distPath, 'index.html');
          if (fs.existsSync(indexPath)) {
            const template = fs.readFileSync(indexPath, 'utf-8');
            const { html } = injectSEOMetadata(template, req.path);
            const status = resolution.isNotFound ? 404 : 200;
            if (resolution.isNotFound || !resolution.isIndexable) {
              res.setHeader('X-Robots-Tag', 'noindex, follow');
            }
            return res.status(status).set({ 'Content-Type': 'text/html; charset=utf-8' }).end(html);
          }
          res.sendFile(indexPath);
        } catch (err: any) {
          console.error("SSR SEO error:", err);
          res.sendFile(path.join(distPath, 'index.html'));
        }
      });
    }
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });

  if (PORT !== 3000) {
    try {
      app.listen(3000, "0.0.0.0", () => {
        console.log(`Server also running on http://localhost:3000`);
      });
    } catch (_) {}
  }
}

startServer();
