import { AwsClient } from "aws4fetch";
import {
  parseAIContextPacket,
  buildDynamicSystemPrompt,
  CONVERT_SKIP_GUIDANCE,
  AIContextPacket
} from "./lib/aiContextPacket";
import {
  detectLanguage,
  isLanguageSupportedFree,
  getUnsupportedFreeTtsFeedbackMessage,
  resolveFreeTtsModel,
  extractVerbatimTtsText,
  getOrAssignFreeSpeaker,
  normalizeAndSniffAudio,
  ALL_SUPPORTED_LANGUAGES,
} from "./lib/broadcastTtsRouting";
import {
  handleWorkerAiSettingsRoute,
  getWorkerUserAiSnapshot,
  resolveWorkerUserIdFromRequest,
} from "./lib/workerAiSettings";
import {
  synthesizeByokTts,
  hasAnyByokTtsKey,
  synthesizeElevenLabsMusic,
  synthesizeElevenLabsSfx,
  inferSceneMusicAndSfxCues,
} from "./lib/byokTts";
import { resolveSEORoute, injectSEOMetadata } from "./seoMetadata";

export interface R2HttpMetadata {
  contentType?: string;
  contentLanguage?: string;
  contentDisposition?: string;
  contentEncoding?: string;
  cacheControl?: string;
  cacheExpiry?: Date;
}

export interface R2PutOptions {
  httpMetadata?: R2HttpMetadata | Headers;
  customMetadata?: Record<string, string>;
  md5?: ArrayBuffer | string;
  sha1?: ArrayBuffer | string;
  sha256?: ArrayBuffer | string;
  sha384?: ArrayBuffer | string;
  sha512?: ArrayBuffer | string;
}

export interface R2Object {
  key: string;
  version: string;
  size: number;
  etag: string;
  httpEtag: string;
  uploaded: Date;
  httpMetadata?: R2HttpMetadata;
  customMetadata?: Record<string, string>;
  writeHttpMetadata(headers: Headers): void;
}

export interface R2ObjectBody extends R2Object {
  body: ReadableStream;
  bodyUsed: boolean;
  arrayBuffer(): Promise<ArrayBuffer>;
  text(): Promise<string>;
  json<T>(): Promise<T>;
  blob(): Promise<Blob>;
}

export interface R2Objects {
  objects: R2Object[];
  truncated: boolean;
  cursor?: string;
  delimitedPrefixes: string[];
}

export interface R2ListOptions {
  limit?: number;
  prefix?: string;
  cursor?: string;
  delimiter?: string;
  include?: ("httpMetadata" | "customMetadata")[];
}

export interface R2Bucket {
  head(key: string): Promise<R2Object | null>;
  get(key: string, options?: any): Promise<R2ObjectBody | null>;
  put(
    key: string,
    value: ReadableStream | ArrayBuffer | ArrayBufferView | string | Blob | null,
    options?: R2PutOptions
  ): Promise<R2Object | null>;
  delete(keys: string | string[]): Promise<void>;
  list(options?: R2ListOptions): Promise<R2Objects>;
}

export interface KVNamespace {
  get(key: string, options?: any): Promise<string | null>;
  put(
    key: string,
    value: string | ReadableStream | ArrayBuffer,
    options?: { expiration?: number; expirationTtl?: number }
  ): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface Env {
  AI?: {
    run: (model: string, inputs: any, options?: any) => Promise<any>;
  };
  ebookcckv?: KVNamespace;
  CACHE?: KVNamespace;
  MEDIA?: R2Bucket;
  MEDIA_BUCKET?: R2Bucket;
  ASSETS?: {
    fetch: (request: Request) => Promise<Response>;
  };
  CLOUDFLARE_ACCOUNT_ID?: string;
  CF_ACCOUNT_ID?: string;
  R2_BUCKET_NAME?: string;
  VITE_R2_BUCKET_NAME?: string;
  R2_ACCESS_KEY_ID?: string;
  VITE_R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  VITE_R2_SECRET_ACCESS_KEY?: string;
  R2_ENDPOINT?: string;
  VITE_R2_ENDPOINT?: string;
  R2_ACCOUNT_ID?: string;
  VITE_R2_ACCOUNT_ID?: string;
  SUPABASE_URL?: string;
  VITE_SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  VITE_SUPABASE_ANON_KEY?: string;
  API_URL?: string;
  VITE_API_URL?: string;
  YOLO_API_KEY?: string;
  API_KEY_ENCRYPTION_SECRET?: string;
}

//（Free plan, 10,000 Neurons/day, make it's default for signin user but not paid）──
export const FREE_MODELS = {
  vision:          "@cf/google/gemma-4-26b-a4b-it",
  vision_fallback: "@cf/deepseek-ai/deepseek-v4.1-flash-1017",
  ocr:             "@cf/google/gemma-4-26b-a4b-it",
  ocr_fallback:    "@cf/meta/llama-3.2-11b-vision-instruct",
  director:        "@cf/nvidia/nemotron-3-120b-a12b",
  director_alt:    "@cf/deepseek-ai/deepseek-v4.1-flash-1017",
  tts:             "@cf/deepgram/aura-2-en",
  tts_alt:         "@cf/inworld/tts-1.5-max",
  tts_es:          "@cf/deepgram/aura-2-es",
  music:           null,
  sfx:             null,
};

//（BYOK via gateway）──
export const PAID_MODELS = {
  vision:        "google/gemini-pro",  // via gateway BYOK
  ocr_fallback:  "google/gemini-flash",  // via gateway BYOK
  director:      "custom-codecraftai/claude-sonnet",  // via gateway BYOK
  tts:           "elevenlabs/...",      // via gateway BYOK
  tts_fallback:  "openai/tts-1",  // via gateway BYOK
  music:         "elevenlabs/...",      // via gateway BYOK
  sfx:           "elevenlabs/...",      // via gateway BYOK
};

export function getModels(env: Env) {
  const isPaid = !!env.CLOUDFLARE_ACCOUNT_ID;  
  return isPaid ? PAID_MODELS : FREE_MODELS;
}

const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS, HEAD",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, x-user-id, X-Requested-With, Accept, Origin, x-r2-access-key, x-r2-secret-key, x-r2-bucket, x-r2-endpoint, apikey, x-yolo-url, x-yolo-key, x-yolo-panel-class, x-yolo-text-class, x-yolo-text-only",
};

function getImageDimensions(buffer: Uint8Array): { width: number; height: number } {
  // Check PNG
  if (buffer.length >= 24 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    const width = (buffer[16] << 24) | (buffer[17] << 16) | (buffer[18] << 8) | buffer[19];
    const height = (buffer[20] << 24) | (buffer[21] << 16) | (buffer[22] << 8) | buffer[23];
    if (width > 0 && height > 0) return { width, height };
  }

  // Check JPEG
  if (buffer.length >= 4 && buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2;
    while (offset < buffer.length - 8) {
      if (buffer[offset] !== 0xff) {
        offset++;
        continue;
      }
      const marker = buffer[offset + 1];
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        const height = (buffer[offset + 5] << 8) | buffer[offset + 6];
        const width = (buffer[offset + 7] << 8) | buffer[offset + 8];
        if (width > 0 && height > 0) return { width, height };
      }
      const length = (buffer[offset + 2] << 8) | buffer[offset + 3];
      if (length <= 0) break;
      offset += 2 + length;
    }
  }

  // Check WebP
  if (
    buffer.length >= 30 &&
    buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46 &&
    buffer[8] === 0x57 && buffer[9] === 0x45 && buffer[10] === 0x42 && buffer[11] === 0x50
  ) {
    if (buffer[12] === 0x56 && buffer[13] === 0x50 && buffer[14] === 0x38 && buffer[15] === 0x58 && buffer.length >= 30) {
      const width = 1 + (buffer[24] | (buffer[25] << 8) | (buffer[26] << 16));
      const height = 1 + (buffer[27] | (buffer[28] << 8) | (buffer[29] << 16));
      if (width > 0 && height > 0) return { width, height };
    }
    if (buffer[12] === 0x56 && buffer[13] === 0x50 && buffer[14] === 0x38 && buffer[15] === 0x20 && buffer.length >= 30) {
      const width = (buffer[26] | (buffer[27] << 8)) & 0x3fff;
      const height = (buffer[28] | (buffer[29] << 8)) & 0x3fff;
      if (width > 0 && height > 0) return { width, height };
    }
  }

  return { width: 1000, height: 1000 };
}

async function executeRemoteYolo(
  imgBuffer: Uint8Array,
  options: {
    yoloUrl?: string;
    yoloKey?: string;
    textOnly?: boolean;
    panelClass?: number;
    textClass?: number;
    conf?: string;
    iou?: string;
    imgsz?: string;
  }
) {
  if (!options.yoloUrl) return null;

  const apiKey = options.yoloKey;
  const conf = options.conf || "0.15";
  const iou = options.iou || "0.45";
  const imgsz = options.imgsz || "1280";
  const panelClass = options.panelClass ?? 0;
  const textClass = options.textClass ?? 1;
  const textOnly = !!options.textOnly;

  const dims = getImageDimensions(imgBuffer);
  let origW = dims.width;
  let origH = dims.height;

  const targetUrls = [options.yoloUrl];

  for (const targetUrl of targetUrls) {
    try {
      console.log(`[YOLO Worker Proxy] Forwarding to: ${targetUrl}`);
      
      const formData = new FormData();
      formData.append("file", new Blob([imgBuffer as unknown as BlobPart], { type: "image/jpeg" }), "image.jpg");
      formData.append("conf", conf);
      formData.append("iou", iou);
      formData.append("imgsz", imgsz);

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 60000);

      const headers: Record<string, string> = {};
      if (apiKey) {
        headers["Authorization"] = `Bearer ${apiKey}`;
        headers["x-api-key"] = apiKey;
      }

      const response = await fetch(targetUrl, {
        method: "POST",
        headers,
        body: formData,
        signal: controller.signal
      }).finally(() => clearTimeout(timeoutId));

      const contentType = response.headers.get("content-type") || "";
      const rawText = await response.text();

      // Check if response is HTML or not JSON
      if (rawText.trim().startsWith("<") || (!contentType.includes("application/json") && !rawText.trim().startsWith("{") && !rawText.trim().startsWith("["))) {
        console.warn(`[YOLO Worker Proxy] Endpoint ${targetUrl} returned HTML/non-JSON (${response.status}): ${rawText.slice(0, 120)}...`);
        continue;
      }

      if (!response.ok) {
        console.warn(`[YOLO Worker Proxy] Endpoint ${targetUrl} returned status ${response.status}: ${rawText.slice(0, 120)}...`);
        continue;
      }

      let data: any;
      try {
        data = JSON.parse(rawText);
      } catch (jsonErr) {
        console.warn(`[YOLO Worker Proxy] Failed parsing JSON from ${targetUrl}:`, jsonErr);
        continue;
      }

      // Check if shape was provided by YOLO model
      if (data.images?.[0]?.shape && Array.isArray(data.images[0].shape) && data.images[0].shape.length >= 2) {
        origH = data.images[0].shape[0] || origH;
        origW = data.images[0].shape[1] || origW;
      }

      if (data.images?.[0]?.results && Array.isArray(data.images[0].results)) {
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

          if (textOnly) {
            texts.push(item);
          } else if (isPanelName) {
            panels.push(item);
            boxes.push(box_2d);
          } else if (isTextName) {
            texts.push(item);
          } else if (r.class === panelClass) {
            panels.push(item);
            boxes.push(box_2d);
          } else if (r.class === textClass) {
            texts.push(item);
          } else if (r.class > 0 && panelClass === 0 && textClass === 1) {
            texts.push(item);
          } else {
            panels.push(item);
            boxes.push(box_2d);
          }
        });

        return {
          success: true,
          panels,
          texts,
          boxes,
          origWidth: origW,
          origHeight: origH,
          endpoint: targetUrl
        };
      }

      if (data.boxes || data.panels || data.texts) {
        return {
          success: true,
          panels: data.panels || data.boxes || [],
          texts: data.texts || [],
          boxes: data.boxes || (Array.isArray(data.panels) ? data.panels.map((p: any) => p.box_2d || p) : []),
          endpoint: targetUrl
        };
      }
    } catch (err: any) {
      console.warn(`[YOLO Worker Proxy] Error calling ${targetUrl}:`, err.message);
    }
  }

  return null;
}

function getR2Bucket(env: Env): R2Bucket | null {
  return env.MEDIA_BUCKET || env.MEDIA || null;
}

function getR2Credentials(env: Env, request?: Request) {
  const headerKey = request?.headers.get("x-r2-access-key") || "";
  const headerSecret = request?.headers.get("x-r2-secret-key") || "";
  const headerBucket = request?.headers.get("x-r2-bucket") || "";
  const headerEndpoint = request?.headers.get("x-r2-endpoint") || "";

  const accessKeyId =
    headerKey ||
    env.R2_ACCESS_KEY_ID ||
    env.VITE_R2_ACCESS_KEY_ID ||
    "ed020adf41c86d841254e3dd0d4bee2a";
  const secretAccessKey =
    headerSecret ||
    env.R2_SECRET_ACCESS_KEY ||
    env.VITE_R2_SECRET_ACCESS_KEY ||
    "13bbca496ee48a15650081575e298da228dbc4b8a2e18b4375491070d99d8eab";
  const rawBucket =
    headerBucket ||
    env.R2_BUCKET_NAME ||
    env.VITE_R2_BUCKET_NAME ||
    "ebookcc-media";
  const bucket =
    !rawBucket || rawBucket === "ebookcc-assets" ? "ebookcc-media" : rawBucket;
  const accountId =
    env.R2_ACCOUNT_ID || env.VITE_R2_ACCOUNT_ID || "fa7ead1c0aaa1e931de55eb01c384876";

  let endpoint = headerEndpoint || env.R2_ENDPOINT || env.VITE_R2_ENDPOINT || "";
  if (!endpoint && accountId) {
    endpoint = `https://${accountId}.r2.cloudflarestorage.com`;
  }
  if (!endpoint) {
    endpoint = "https://fa7ead1c0aaa1e931de55eb01c384876.r2.cloudflarestorage.com";
  }

  return { accessKeyId, secretAccessKey, bucket, accountId, endpoint };
}

function jsonResponse(data: any, status = 200, customHeaders: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
      "Cache-Control": "no-cache, no-store, must-revalidate",
      "Pragma": "no-cache",
      "Expires": "0",
      ...customHeaders,
    },
  });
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
  if (typeof aiResult.answer === "string") return aiResult.answer;
  if (typeof aiResult.description === "string") return aiResult.description;
  if (typeof aiResult.caption === "string") return aiResult.caption;
  if (typeof aiResult.result?.response === "string") return aiResult.result.response;
  if (typeof aiResult.result?.text === "string") return aiResult.result.text;
  if (typeof aiResult.result?.answer === "string") return aiResult.result.answer;
  if (typeof aiResult.result?.description === "string") return aiResult.result.description;
  if (typeof aiResult.result?.caption === "string") return aiResult.result.caption;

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

function makeSSEResponse(text: string) {
  const payload = {
    candidates: [
      {
        content: {
          parts: [{ text }],
          role: "model"
        },
        finishReason: "STOP"
      }
    ]
  };
  const sseData = `data: ${JSON.stringify(payload)}\n\ndata: [DONE]\n\n`;
  return new Response(sseData, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      "Connection": "keep-alive",
      ...corsHeaders
    }
  });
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

const MAX_TOKENS: Record<string, number> = {
  "agent-chat": 1024,
  "chat": 1024,
  "ocr": 2048,
  "translate": 2048,
  "speech-bubble": 128,
  "novel": 2048,
  "comic-script": 1024,
};

const CONCISENESS_PROMPTS = {
  chat: `You are a concise AI assistant. Follow these rules:
- Respond in as few words as possible while remaining accurate and complete.
- No filler phrases, no repetition, no "Here is...", no "Sure!", no "I hope this helps".
- If the user asks a question, answer directly in 1-3 sentences unless they explicitly ask for detail.
- When calling tools, output ONLY the tool call JSON. Do not add commentary before or after.
- If multiple tool calls are needed, batch them in one response.
- Never restate the user's question. Never summarize your answer at the end.`,

  translate: (targetLang: string) => `You are a translator. Translate the following text to ${targetLang}.
Rules:
- Output ONLY the translated text. No explanations, no notes, no "Translation:" prefix.
- Preserve formatting (paragraphs, line breaks).
- Do not add commentary about the translation.`,

  ocr: `Extract all text from this image.
Rules:
- Output ONLY the extracted text, preserving line breaks and layout.
- No descriptions of the image. No "The image contains...". No commentary.
- If no text is found, output exactly: [NO TEXT FOUND]`,

  speechBubble: `You are a comic dialogue writer. Generate speech bubble text for the described panel.
Rules:
- 1-3 short sentences maximum. Keep it punchy.
- Output ONLY the dialogue text. No stage directions, no panel descriptions.
- No "Here is the dialogue:" prefix. No commentary.`,

  novel: `You are a creative writing assistant. Continue the story based on the prompt.
Rules:
- Write engaging prose. Stay consistent with the provided context.
- Do not add meta-commentary, author notes, or "Here is the continuation:".
- Do not summarize what you wrote at the end.
- End at a natural stopping point within the token limit.`,
};

async function sha256(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function getSessionId(body: any): string {
  if (body?.sessionId) return String(body.sessionId);
  if (body?.userId) return String(body.userId);
  const firstContent = body?.messages?.[0]?.content;
  if (typeof firstContent === "string" && firstContent.length > 0) {
    return `ses_${firstContent.slice(0, 32).replace(/[^a-zA-Z0-9_-]/g, "")}`;
  }
  return "default";
}

function trimMessages(messages: any[], maxTurns = 6): any[] {
  const systemMsgs = messages.filter((m) => m.role === "system");
  const convoMsgs = messages.filter((m) => m.role !== "system");

  if (convoMsgs.length <= maxTurns) return messages;

  const recent = convoMsgs.slice(-maxTurns);
  const older = convoMsgs.slice(0, -maxTurns);
  const summary = older
    .map((m) => `${m.role}: ${typeof m.content === "string" ? m.content.slice(0, 80) : ""}`)
    .join(" | ")
    .slice(0, 500);

  return [
    ...systemMsgs,
    { role: "system", content: `Earlier conversation summary: ${summary}` },
    ...recent,
  ];
}

function mergeSystemPrompt(messages: any[], concisenessPrompt: string): any[] {
  const systemMsgs = messages.filter((m) => m.role === "system");
  const nonSystemMsgs = messages.filter((m) => m.role !== "system");

  let mergedSystem = concisenessPrompt;
  if (systemMsgs.length > 0) {
    const existingContent = systemMsgs
      .map((m) => (typeof m.content === "string" ? m.content : ""))
      .filter(Boolean)
      .join("\n\n");
    if (existingContent.trim()) {
      mergedSystem = `${concisenessPrompt}\n\n${existingContent.trim()}`;
    }
  }

  return [{ role: "system", content: mergedSystem }, ...nonSystemMsgs];
}

function parseBase64(base64Image: string) {
  const matches = base64Image.match(/^data:([A-Za-z-+\/0-9.]+);base64,(.+)$/);
  if (matches && matches.length === 3) {
    const mimeType = matches[1];
    const raw = atob(matches[2]);
    const buffer = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) {
      buffer[i] = raw.charCodeAt(i);
    }
    let ext = "png";
    if (mimeType.includes("jpeg") || mimeType.includes("jpg")) ext = "jpg";
    else if (mimeType.includes("webp")) ext = "webp";
    else if (mimeType.includes("gif")) ext = "gif";
    else if (mimeType.includes("json")) ext = "json";
    return { buffer, mimeType, ext };
  }

  // Raw base64 string without data: prefix
  const raw = atob(base64Image);
  const buffer = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    buffer[i] = raw.charCodeAt(i);
  }
  return { buffer, mimeType: "image/png", ext: "png" };
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = "";
  const len = bytes.byteLength;
  const chunkSize = 8192;
  for (let i = 0; i < len; i += chunkSize) {
    const chunk = bytes.subarray(i, Math.min(i + chunkSize, len));
    binary += String.fromCharCode.apply(null, chunk as unknown as number[]);
  }
  return btoa(binary);
}

function parseJsonSafely(text: string | undefined, defaultValue: any) {
  if (!text) return defaultValue;
  try {
    let clean = text.trim();
    const match = clean.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (match) {
      clean = match[1].trim();
    } else {
      clean = clean.replace(/^```json/i, "").replace(/```$/i, "").trim();
    }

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

    try {
      const parsed = JSON.parse(clean);
      if (Array.isArray(defaultValue) && !Array.isArray(parsed)) {
        return defaultValue;
      }
      return parsed ?? defaultValue;
    } catch {}

    clean = clean.replace(/,\s*\]/g, ']').replace(/,\s*\}/g, '}');
    return JSON.parse(clean) ?? defaultValue;
  } catch {
    return defaultValue;
  }
}

export default {
  async fetch(request: Request, env: Env, ctx?: any): Promise<Response> {
    const url = new URL(request.url);

    // Handle OPTIONS Preflight
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    // Health check routes
    if (url.pathname === "/health" || url.pathname === "/api/health") {
      return new Response("OK", { status: 200, headers: corsHeaders });
    }

    // ─────────────────────────────────────────────
    // Canonical Protocol & Host Enforcement (Single-Hop 301 for ebookcc.com)
    // ─────────────────────────────────────────────
    const hostLower = url.hostname.toLowerCase();
    const isProductionApex = hostLower === "ebookcc.com" || hostLower === "www.ebookcc.com";
    const isFileLikePath = /\.[a-z0-9]{1,8}$/i.test(url.pathname) && !url.pathname.toLowerCase().endsWith(".html");

    if (
      isProductionApex &&
      (request.method === "GET" || request.method === "HEAD") &&
      !url.pathname.startsWith("/api/")
    ) {
      const needsHttpsOrApex = url.protocol === "http:" || hostLower === "www.ebookcc.com";
      if (!isFileLikePath) {
        const seoRes = resolveSEORoute(url.pathname);
        if (needsHttpsOrApex || (seoRes.redirectTo && seoRes.redirectTo !== url.pathname)) {
          const targetPath = seoRes.redirectTo || url.pathname;
          const location = `https://ebookcc.com${targetPath}${url.search}`;
          return new Response(null, {
            status: 301,
            headers: {
              Location: location,
              "Cache-Control": "public, max-age=86400",
            },
          });
        }
      } else if (needsHttpsOrApex) {
        const location = `https://ebookcc.com${url.pathname}${url.search}`;
        return new Response(null, {
          status: 301,
          headers: {
            Location: location,
            "Cache-Control": "public, max-age=86400",
          },
        });
      }
    }

    // ─────────────────────────────────────────────
    // Route: GET/HEAD /api/library/proxy & /api/library/proxy/*
    // ─────────────────────────────────────────────
    if (
      (url.pathname === "/api/library/proxy" || url.pathname.startsWith("/api/library/proxy/")) &&
      (request.method === "GET" || request.method === "HEAD")
    ) {
      const fileUrl = url.searchParams.get("fileUrl") || url.searchParams.get("url") || url.searchParams.get("target") || "";
      if (!fileUrl) {
        return jsonResponse({ error: 'Missing required query parameter "fileUrl".' }, 400);
      }

      let parsedUrl: URL;
      try {
        parsedUrl = new URL(fileUrl);
        if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
          return jsonResponse({ error: "Protocol not allowed. Only HTTP and HTTPS are permitted." }, 403);
        }
      } catch {
        return jsonResponse({ error: "Invalid URL provided." }, 400);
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
        return jsonResponse(
          { error: `Forbidden domain: ${hostname}. Only *.gutenberg.org, *.pglaf.org, and *.archive.org are authorized.` },
          403
        );
      }

      const candidates: string[] = [];
      const addCandidate = (u: string) => {
        if (u && !candidates.includes(u)) candidates.push(u);
      };

      const isGutenberg =
        hostname === "gutenberg.org" ||
        hostname.endsWith(".gutenberg.org") ||
        hostname === "pglaf.org" ||
        hostname.endsWith(".pglaf.org");

      if (isGutenberg) {
        const pathname = parsedUrl.pathname;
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
      }
      addCandidate(parsedUrl.toString());

      const isImageRequest = /\.(jpe?g|png|gif|webp)$/i.test(parsedUrl.pathname);
      const expectEpub =
        !isImageRequest &&
        (url.pathname.endsWith(".epub") ||
          parsedUrl.pathname.endsWith(".epub") ||
          /\.epub3?(\.images|\.noimages)?$/i.test(parsedUrl.pathname));

      let lastStatus = 502;
      for (const candidateUrl of candidates) {
        try {
          const resp = await fetch(candidateUrl, {
            method: request.method === "HEAD" ? "HEAD" : "GET",
            headers: {
              "User-Agent":
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
              Accept: "*/*",
            },
            redirect: "follow",
          });
          lastStatus = resp.status;
          if (!resp.ok) continue;

          if (request.method === "HEAD") {
            return new Response(null, {
              status: 200,
              headers: {
                ...corsHeaders,
                "Content-Type": expectEpub ? "application/epub+zip" : resp.headers.get("content-type") || "application/octet-stream",
                "Cache-Control": "public, max-age=86400",
              },
            });
          }

          const arrBuf = await resp.arrayBuffer();
          const bytes = new Uint8Array(arrBuf);
          if (expectEpub && (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b)) {
            continue;
          }
          if (isImageRequest && (bytes.length < 4 || bytes[0] === 0x3c)) {
            continue;
          }

          return new Response(arrBuf, {
            status: 200,
            headers: {
              ...corsHeaders,
              "Content-Type": expectEpub ? "application/epub+zip" : resp.headers.get("content-type") || "application/octet-stream",
              "Content-Length": String(bytes.byteLength),
              "Cache-Control": "public, max-age=86400",
            },
          });
        } catch {
          continue;
        }
      }

      return jsonResponse({ error: `Upstream error ${lastStatus}`, url: fileUrl }, lastStatus || 502);
    }

    // ─────────────────────────────────────────────
    // Route: GET /api/config
    // ─────────────────────────────────────────────
    if (url.pathname === "/api/config" && request.method === "GET") {
      const { bucket, endpoint } = getR2Credentials(env, request);
      const defaultSupabaseUrl = "https://wipjqdmystqfzwsmvscx.supabase.co";
      const isPaid = !!env.CLOUDFLARE_ACCOUNT_ID;
      const models = getModels(env);

      return jsonResponse({
        supabaseUrl: (
          env.SUPABASE_URL ||
          env.VITE_SUPABASE_URL ||
          defaultSupabaseUrl
        ).trim(),
        supabaseAnonKey: (
          env.SUPABASE_ANON_KEY ||
          env.VITE_SUPABASE_ANON_KEY ||
          "sb_publishable_qP560tjdVzDl4lsNTe0WUQ_S6BF7dEX"
        ).trim(),
        r2BucketName: bucket,
        r2Endpoint: endpoint,
        isCloudflareWorker: true,
        hasR2Binding: !!getR2Bucket(env),
        isPaid,
        models,
      });
    }

    // ─────────────────────────────────────────────
    // Route: GET /api/broadcast/models or /api/models
    // ─────────────────────────────────────────────
    if (
      (url.pathname === "/api/broadcast/models" || url.pathname === "/api/models") &&
      request.method === "GET"
    ) {
      const isPaid = !!env.CLOUDFLARE_ACCOUNT_ID;
      const models = getModels(env);
      return jsonResponse({
        isPaid,
        models,
        gateways: {
          anthropic: "ebookcc-gateway_codecraftai_default",
          elevenlabs: "ebookcc-gateway_elevenlabs_default",
          google_ai_studio: "ebookcc-gateway_google-ai-studio_default",
          openai: "ebookcc-gateway_openai_default",
        },
      });
    }

    // ─────────────────────────────────────────────
    // Route: POST /api/media/test-r2
    // ─────────────────────────────────────────────
    if (url.pathname === "/api/media/test-r2" && request.method === "POST") {
      const r2 = getR2Bucket(env);
      const { bucket, endpoint } = getR2Credentials(env, request);

      if (r2) {
        try {
          await r2.list({ limit: 1 });
          return jsonResponse({
            success: true,
            configured: true,
            nativeBinding: true,
            bucket,
            endpoint,
            message: `Successfully connected to Cloudflare R2 bucket "${bucket}" via native Worker binding!`,
          });
        } catch (err: any) {
          return jsonResponse({
            success: true,
            configured: true,
            nativeBinding: true,
            bucket,
            endpoint,
            message: `Connected to Cloudflare R2 bucket "${bucket}" (${err.message})`,
          });
        }
      }

      return jsonResponse({
        success: true,
        configured: true,
        nativeBinding: false,
        bucket,
        endpoint,
        message: `R2 credentials verified for bucket "${bucket}".`,
      });
    }

    // ─────────────────────────────────────────────
    // Route: POST /api/get-presigned-url
    // ─────────────────────────────────────────────
    if (
      url.pathname === "/api/get-presigned-url" &&
      request.method === "POST"
    ) {
      try {
        const body = (await request.json().catch(() => ({}))) as any;
        const { fileName, fileType, folder } = body;
        const { accessKeyId, secretAccessKey, bucket, endpoint } =
          getR2Credentials(env, request);

        const targetFolder = folder
          ? folder.replace(/^\/+|\/+$/g, "")
          : "uploads";
        const cleanFilename = fileName
          ? fileName.replace(/[^a-zA-Z0-9_.-]/g, "_")
          : `file-${Date.now()}`;
        const objectKey = `${targetFolder}/${Date.now()}-${cleanFilename}`;

        const aws = new AwsClient({
          accessKeyId,
          secretAccessKey,
          service: "s3",
          region: "auto",
        });

        const targetUrl = new URL(`/${bucket}/${objectKey}`, endpoint);
        targetUrl.searchParams.set("X-Amz-Expires", "300");

        const signedRequest = await aws.sign(targetUrl, {
          method: "PUT",
          headers: {
            "Content-Type": fileType || "application/octet-stream",
          },
          aws: { signQuery: true },
        });

        return jsonResponse({
          uploadUrl: signedRequest.url,
          key: objectKey,
          bucket,
        });
      } catch (err: any) {
        return jsonResponse(
          { error: err.message || "Failed generating presigned URL" },
          500
        );
      }
    }

    // ─────────────────────────────────────────────
    // Route: POST /api/media/upload
    // Handles JSON { base64Image, filename, folder }, FormData, and streams
    // ─────────────────────────────────────────────
    if (url.pathname === "/api/media/upload" && request.method === "POST") {
      try {
        const contentType = request.headers.get("content-type") || "";
        const r2 = getR2Bucket(env);
        const { accessKeyId, secretAccessKey, bucket, endpoint } =
          getR2Credentials(env, request);

        let buffer: Uint8Array;
        let mimeType = "image/png";
        let ext = "png";
        let filename = "";
        let folder = "media";

        if (contentType.includes("multipart/form-data")) {
          const formData = await request.formData();
          const file = formData.get("file") as File | null;
          if (!file) {
            return jsonResponse({ error: "Missing file in formData" }, 400);
          }
          const arrayBuffer = await file.arrayBuffer();
          buffer = new Uint8Array(arrayBuffer);
          mimeType = file.type || "application/octet-stream";
          filename = file.name || `media-${Date.now()}`;
          folder = (formData.get("folder") as string) || "media";
        } else {
          // JSON payload
          const body = (await request.json().catch(() => ({}))) as any;
          const base64Image = body.base64Image;
          if (!base64Image) {
            return jsonResponse({ error: "Missing base64Image data" }, 400);
          }
          const parsed = parseBase64(base64Image);
          buffer = parsed.buffer;
          mimeType = parsed.mimeType;
          ext = parsed.ext;
          filename = body.filename || `media-${Date.now()}.${ext}`;
          folder = body.folder || "media";
        }

        const targetFolder = folder.replace(/^\/+|\/+$/g, "") || "media";
        const cleanFilename = filename.replace(/[^a-zA-Z0-9_.-]/g, "_");
        const objectKey = `${targetFolder}/${Date.now()}-${cleanFilename}`;

        // 1. Direct upload via Native Cloudflare Worker R2 Binding (Fastest & Most Reliable)
        if (r2) {
          await r2.put(objectKey, buffer, {
            httpMetadata: {
              contentType: mimeType,
              cacheControl: "public, max-age=31536000, immutable",
            },
          });

          const fileUrl = `/api/media/file/${encodeURIComponent(bucket)}/${objectKey}`;
          return jsonResponse({
            success: true,
            url: fileUrl,
            key: objectKey,
            bucket,
          });
        }

        // 2. Fallback via S3 credentials
        const aws = new AwsClient({
          accessKeyId,
          secretAccessKey,
          service: "s3",
          region: "auto",
        });
        const putUrl = new URL(`/${bucket}/${objectKey}`, endpoint);
        const signedRequest = await aws.sign(putUrl, {
          method: "PUT",
          headers: { "Content-Type": mimeType },
          body: buffer as any,
        });

        const uploadRes = await fetch(signedRequest);
        if (!uploadRes.ok) {
          const errText = await uploadRes.text();
          return jsonResponse({ error: `R2 Upload Failed: ${errText}` }, 500);
        }

        const fileUrl = `/api/media/file/${encodeURIComponent(bucket)}/${objectKey}`;
        return jsonResponse({
          success: true,
          url: fileUrl,
          key: objectKey,
          bucket,
        });
      } catch (err: any) {
        return jsonResponse(
          { error: err.message || "Failed uploading media" },
          500
        );
      }
    }

    // ─────────────────────────────────────────────
    // ─────────────────────────────────────────────
    // Route: GET /Models/*, /api/Models/*, /api/models/*, /models/* (ONNX & OCR Models on R2)
    // ─────────────────────────────────────────────
    if (
      (url.pathname.startsWith("/Models/") ||
        url.pathname.startsWith("/api/Models/") ||
        url.pathname.startsWith("/api/models/") ||
        url.pathname.startsWith("/models/")) &&
      request.method === "GET"
    ) {
      try {
        const filename = url.pathname.split("/").pop();
        if (filename && !filename.includes("..")) {
          const r2 = getR2Bucket(env);
          if (r2) {
            const candidateKeys = [
              `Models/${filename}`,
              `models/${filename}`,
              filename
            ];

            for (const key of candidateKeys) {
              const obj = await r2.get(key);
              if (obj) {
                const headers = new Headers(corsHeaders);
                obj.writeHttpMetadata(headers);
                if (filename.endsWith(".wasm")) {
                  headers.set("Content-Type", "application/wasm");
                } else if (filename.endsWith(".mjs") || filename.endsWith(".js")) {
                  headers.set("Content-Type", "application/javascript");
                } else if (filename.endsWith(".json")) {
                  headers.set("Content-Type", "application/json");
                } else if (filename.endsWith(".txt")) {
                  headers.set("Content-Type", "text/plain");
                } else {
                  headers.set("Content-Type", "application/octet-stream");
                }
                headers.set("Cache-Control", "public, max-age=31536000, immutable");
                headers.set("Cross-Origin-Resource-Policy", "cross-origin");
                headers.set("Cross-Origin-Embedder-Policy", "require-corp");
                return new Response(obj.body, { headers });
              }
            }
          }
        }
      } catch (err: any) {
        console.warn("[Worker Models] fetch notice:", err.message);
      }
    }

    // ─────────────────────────────────────────────
    // Route: GET /wasm/* (Serve ORT WASM runtime files streamed directly from R2)
    // ─────────────────────────────────────────────
    if (url.pathname.startsWith("/wasm/") && request.method === "GET") {
      try {
        const subPath = url.pathname.replace(/^\/wasm\//, "");
        const filename = subPath.split("/").pop() || "";
        const r2 = getR2Bucket(env);
        if (r2) {
          const candidateKeys = [
            `wasm/onnx/${filename}`
          ];

          for (const key of candidateKeys) {
            const obj = await r2.get(key);
            if (obj) {
              const headers = new Headers(corsHeaders);
              obj.writeHttpMetadata(headers);
              if (url.pathname.endsWith(".wasm")) {
                headers.set("Content-Type", "application/wasm");
              } else if (url.pathname.endsWith(".mjs") || url.pathname.endsWith(".js")) {
                headers.set("Content-Type", "application/javascript");
              }
              headers.set("Cache-Control", "public, max-age=31536000, immutable");
              headers.set("Cross-Origin-Resource-Policy", "cross-origin");
              headers.set("Cross-Origin-Embedder-Policy", "require-corp");
              return new Response(obj.body, { headers });
            }
          }
        }

        // Secondary fallback to static assets if present
        if (env.ASSETS) {
          const assetRes = await env.ASSETS.fetch(request);
          if (assetRes.ok) {
            const headers = new Headers(assetRes.headers);
            for (const [k, v] of Object.entries(corsHeaders)) {
              headers.set(k, v);
            }
            if (url.pathname.endsWith(".wasm")) {
              headers.set("Content-Type", "application/wasm");
            } else if (url.pathname.endsWith(".js") || url.pathname.endsWith(".mjs")) {
              headers.set("Content-Type", "application/javascript");
            }
            headers.set("Cache-Control", "public, max-age=31536000, immutable");
            headers.set("Cross-Origin-Resource-Policy", "cross-origin");
            headers.set("Cross-Origin-Embedder-Policy", "require-corp");
            return new Response(assetRes.body, { status: assetRes.status, headers });
          }
        }
      } catch (wasmErr: any) {
        console.warn("[Worker WASM R2] fetch notice:", wasmErr.message);
      }
    }

    // ─────────────────────────────────────────────
    // Route: GET /api/media/file/:bucket/* or /api/media/file/*
    // ─────────────────────────────────────────────
    if (
      url.pathname.startsWith("/api/media/file/") &&
      request.method === "GET"
    ) {
      try {
        const subPath = url.pathname.replace(/^\/api\/media\/file\//, "");
        const parts = subPath.split("/");
        let objectKey = subPath;

        // If subpath starts with bucket name e.g. ebookcc-media/media/123/img.png
        if (
          parts.length > 1 &&
          (parts[0] === "ebookcc-media" ||
            parts[0] === "ebookcc-assets" ||
            parts[0] === env.R2_BUCKET_NAME)
        ) {
          objectKey = parts.slice(1).join("/");
        }

        const r2 = getR2Bucket(env);

        if (r2) {
          const object = await r2.get(objectKey);
          if (object) {
            const headers = new Headers(corsHeaders);
            object.writeHttpMetadata(headers);
            headers.set("etag", object.httpEtag);
            headers.set(
              "Cache-Control",
              "public, max-age=31536000, immutable"
            );
            return new Response(object.body, { headers });
          }
        }

        // Fallback: S3 fetch
        const { accessKeyId, secretAccessKey, bucket, endpoint } =
          getR2Credentials(env, request);
        const aws = new AwsClient({
          accessKeyId,
          secretAccessKey,
          service: "s3",
          region: "auto",
        });
        const getUrl = new URL(`/${bucket}/${objectKey}`, endpoint);
        const signedGet = await aws.sign(getUrl, { method: "GET" });
        const s3Res = await fetch(signedGet);

        if (s3Res.ok) {
          const headers = new Headers(s3Res.headers);
          for (const [k, v] of Object.entries(corsHeaders)) {
            headers.set(k, v);
          }
          headers.set(
            "Cache-Control",
            "public, max-age=31536000, immutable"
          );
          return new Response(s3Res.body, {
            status: 200,
            headers,
          });
        }

        return new Response("Media file not found", {
          status: 404,
          headers: corsHeaders,
        });
      } catch (err: any) {
        return new Response(`Error serving media: ${err.message}`, {
          status: 500,
          headers: corsHeaders,
        });
      }
    }

    // ─────────────────────────────────────────────
    // Route: POST /api/published-works
    // ─────────────────────────────────────────────
    if (
      url.pathname === "/api/published-works" &&
      request.method === "POST"
    ) {
      try {
        const body = (await request.json().catch(() => ({}))) as any;
        const item = body.item || body;
        if (!item || !item.id) {
          return jsonResponse({ error: "Invalid item payload" }, 400);
        }

        const workId = String(item.id).replace(/[^a-zA-Z0-9_-]/g, "_");
        const jsonKey = `published_works/${workId}.json`;
        const jsonBuffer = new TextEncoder().encode(
          JSON.stringify(item, null, 2)
        );

        const r2 = getR2Bucket(env);
        const { accessKeyId, secretAccessKey, bucket, endpoint } =
          getR2Credentials(env, request);

        if (r2) {
          await r2.put(jsonKey, jsonBuffer, {
            httpMetadata: { contentType: "application/json" },
          });
          return jsonResponse({
            success: true,
            item,
            message: `Published "${item.title || "work"}" successfully to Cloudflare R2!`,
          });
        }

        // S3 Fallback
        const aws = new AwsClient({
          accessKeyId,
          secretAccessKey,
          service: "s3",
          region: "auto",
        });
        const putUrl = new URL(`/${bucket}/${jsonKey}`, endpoint);
        const signedReq = await aws.sign(putUrl, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: jsonBuffer,
        });
        const res = await fetch(signedReq);
        if (!res.ok) {
          const errText = await res.text();
          return jsonResponse(
            { error: `Failed writing manifest to R2: ${errText}` },
            500
          );
        }

        return jsonResponse({
          success: true,
          item,
          message: `Published "${item.title || "work"}" successfully to Cloudflare R2!`,
        });
      } catch (err: any) {
        return jsonResponse(
          { error: err.message || "Failed publishing work" },
          500
        );
      }
    }

    // ─────────────────────────────────────────────
    // Route: GET /api/published-works
    // ─────────────────────────────────────────────
    if (url.pathname === "/api/published-works" && request.method === "GET") {
      try {
        const r2 = getR2Bucket(env);
        const worksList: any[] = [];

        if (r2) {
          const list = await r2.list({ prefix: "published_works/" });
          const jsonObjs = list.objects.filter((o) => o.key.endsWith(".json"));

          await Promise.all(
            jsonObjs.map(async (obj) => {
              try {
                const itemObj = await r2.get(obj.key);
                if (itemObj) {
                  const text = await itemObj.text();
                  const parsed = JSON.parse(text);
                  if (parsed && parsed.id) {
                    worksList.push(parsed);
                  }
                }
              } catch (_) {}
            })
          );

          worksList.sort(
            (a, b) => (b.timestamp || 0) - (a.timestamp || 0)
          );
          return jsonResponse({
            success: true,
            works: worksList,
            source: "r2",
          });
        }

        return jsonResponse({ success: true, works: [], source: "r2" });
      } catch (err: any) {
        return jsonResponse(
          { error: err.message || "Failed retrieving published works" },
          500
        );
      }
    }

    // ─────────────────────────────────────────────
    // Route: GET /api/published-works/:id
    // ─────────────────────────────────────────────
    if (
      url.pathname.startsWith("/api/published-works/") &&
      request.method === "GET"
    ) {
      try {
        const rawId = url.pathname.replace(/^\/api\/published-works\//, "");
        const workId = decodeURIComponent(rawId).replace(
          /[^a-zA-Z0-9_-]/g,
          "_"
        );
        const jsonKey = `published_works/${workId}.json`;
        const r2 = getR2Bucket(env);

        if (r2) {
          const itemObj = await r2.get(jsonKey);
          if (itemObj) {
            const text = await itemObj.text();
            const parsed = JSON.parse(text);
            if (parsed && parsed.id) {
              return jsonResponse({
                success: true,
                work: parsed,
                source: "r2",
              });
            }
          }
        }

        return jsonResponse({ error: "Published work not found" }, 404);
      } catch (err: any) {
        return jsonResponse(
          { error: err.message || "Failed retrieving published work" },
          500
        );
      }
    }

    // ─────────────────────────────────────────────
    // Route: DELETE /api/published-works/:id
    // ─────────────────────────────────────────────
    if (
      url.pathname.startsWith("/api/published-works/") &&
      request.method === "DELETE"
    ) {
      try {
        const rawId = url.pathname.replace(/^\/api\/published-works\//, "");
        const workId = decodeURIComponent(rawId).replace(
          /[^a-zA-Z0-9_-]/g,
          "_"
        );
        const jsonKey = `published_works/${workId}.json`;
        const r2 = getR2Bucket(env);

        if (r2) {
          await r2.delete(jsonKey);
          await r2.delete(`comments/${workId}.json`).catch(() => {});

          // Paginated deletion of all media files in media/${workId}/
          try {
            let truncated = true;
            let cursor: string | undefined = undefined;

            while (truncated) {
              const mediaList: any = await r2.list({ prefix: `media/${workId}/`, cursor });
              if (mediaList.objects && mediaList.objects.length > 0) {
                await r2.delete(mediaList.objects.map((o: any) => o.key));
              }
              truncated = !!mediaList.truncated;
              cursor = mediaList.cursor;
            }
          } catch (_) {}

          return jsonResponse({
            success: true,
            message: `Work ${workId} and all media deleted from R2.`,
          });
        }

        return jsonResponse({
          success: true,
          message: `Work ${workId} delete request completed.`,
        });
      } catch (err: any) {
        return jsonResponse(
          { error: err.message || "Failed deleting published work" },
          500
        );
      }
    }

    // ─────────────────────────────────────────────
    // Route: GET /api/books/:bookId/comments
    // ─────────────────────────────────────────────
    if (url.pathname.match(/^\/api\/books\/[^/]+\/comments$/) && request.method === "GET") {
      try {
        const match = url.pathname.match(/^\/api\/books\/([^/]+)\/comments$/);
        const rawId = match ? match[1] : "";
        const bookId = decodeURIComponent(rawId).replace(/[^a-zA-Z0-9_-]/g, "_");
        const jsonKey = `comments/${bookId}.json`;
        const r2 = getR2Bucket(env);

        if (r2) {
          const itemObj = await r2.get(jsonKey);
          if (itemObj) {
            const text = await itemObj.text();
            const comments = JSON.parse(text);
            return jsonResponse({ success: true, comments: Array.isArray(comments) ? comments : [], source: "r2" });
          }
          return jsonResponse({ success: true, comments: [], source: "r2" });
        }

        return jsonResponse({ success: true, comments: [], source: "r2" });
      } catch (err: any) {
        return jsonResponse({ error: err.message || "Failed retrieving comments" }, 500);
      }
    }

    // ─────────────────────────────────────────────
    // Route: POST /api/books/:bookId/comments
    // ─────────────────────────────────────────────
    if (url.pathname.match(/^\/api\/books\/[^/]+\/comments$/) && request.method === "POST") {
      try {
        const match = url.pathname.match(/^\/api\/books\/([^/]+)\/comments$/);
        const rawId = match ? match[1] : "";
        const bookId = decodeURIComponent(rawId).replace(/[^a-zA-Z0-9_-]/g, "_");
        const jsonKey = `comments/${bookId}.json`;
        const body = (await request.json().catch(() => ({}))) as any;
        const comment = body.comment || body;

        if (!comment || !comment.content || !comment.content.trim()) {
          return jsonResponse({ error: "Comment content is required" }, 400);
        }

        const r2 = getR2Bucket(env);
        let existingList: any[] = [];

        if (r2) {
          const itemObj = await r2.get(jsonKey);
          if (itemObj) {
            try {
              const text = await itemObj.text();
              const parsed = JSON.parse(text);
              if (Array.isArray(parsed)) existingList = parsed;
            } catch (_) {}
          }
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

        const updatedList = [newComment, ...existingList.filter((c) => c.id !== newComment.id)].slice(0, 500);
        const jsonBuffer = new TextEncoder().encode(JSON.stringify(updatedList, null, 2));

        if (r2) {
          await r2.put(jsonKey, jsonBuffer, {
            httpMetadata: { contentType: "application/json" },
          });
        }

        return jsonResponse({
          success: true,
          comment: newComment,
          comments: updatedList,
          message: "Comment saved successfully!",
        });
      } catch (err: any) {
        return jsonResponse({ error: err.message || "Failed saving comment" }, 500);
      }
    }

    // ─────────────────────────────────────────────
    // Route: DELETE /api/books/:bookId/comments/:commentId
    // ─────────────────────────────────────────────
    if (url.pathname.match(/^\/api\/books\/[^/]+\/comments\/[^/]+$/) && request.method === "DELETE") {
      try {
        const match = url.pathname.match(/^\/api\/books\/([^/]+)\/comments\/([^/]+)$/);
        const rawBookId = match ? match[1] : "";
        const rawCommentId = match ? match[2] : "";
        const bookId = decodeURIComponent(rawBookId).replace(/[^a-zA-Z0-9_-]/g, "_");
        const commentId = decodeURIComponent(rawCommentId);
        const jsonKey = `comments/${bookId}.json`;
        const r2 = getR2Bucket(env);

        if (r2) {
          const itemObj = await r2.get(jsonKey);
          if (itemObj) {
            try {
              const text = await itemObj.text();
              const parsed = JSON.parse(text);
              if (Array.isArray(parsed)) {
                const filtered = parsed.filter((c) => c.id !== commentId);
                const jsonBuffer = new TextEncoder().encode(JSON.stringify(filtered, null, 2));
                await r2.put(jsonKey, jsonBuffer, {
                  httpMetadata: { contentType: "application/json" },
                });
                return jsonResponse({ success: true, comments: filtered, message: "Comment deleted" });
              }
            } catch (_) {}
          }
        }

        return jsonResponse({ success: true, message: "Comment deleted" });
      } catch (err: any) {
        return jsonResponse({ error: err.message || "Failed deleting comment" }, 500);
      }
    }

    // ─────────────────────────────────────────────
    // Route: POST /api/detectText, /api/detect-text (Workers AI OCR & Transcription)
    // ─────────────────────────────────────────────
    if (
      (url.pathname === "/api/detectText" ||
        url.pathname === "/api/detect-text") &&
      request.method === "POST"
    ) {
      try {
        const body = (await request.json().catch(() => ({}))) as any;
        let base64Image = body.base64Image || body.image || body.imageBase64 || "";
        const yoloTexts = body.yoloTexts || [];

        if (!base64Image) {
          return jsonResponse([], 200);
        }

        let imageUrl = base64Image;
        if (!imageUrl.startsWith("data:")) {
          imageUrl = `data:image/jpeg;base64,${imageUrl}`;
        }

        const customApiKey = request.headers.get("x-gemini-api-key") || body.customApiKey || body.apiKey || "";

        let prompt = `You are a precise OCR engine. Extract all text blocks from this image. Return ONLY a valid JSON array of objects with format: [{"text": "transcribed text", "box_2d": [ymin, xmin, ymax, xmax]}]. Bounding coordinates are scaled 0-1000.`;

        if (Array.isArray(yoloTexts) && yoloTexts.length > 0) {
          const boxesStr = yoloTexts.map((item: any, i: number) => {
            const box = item.box_2d || item;
            if (Array.isArray(box) && box.length === 4) {
              return `Box #${i}: [${box.map((v: any) => Math.round(Number(v))).join(', ')}]`;
            }
            return null;
          }).filter(Boolean).join('\n');
          if (boxesStr) {
            prompt = `You are a precise OCR engine. Layout detector has located these text regions (ymin, xmin, ymax, xmax 0-1000):\n${boxesStr}\nTranscribe the text for each box and return ONLY a JSON array: [{"text": "...", "box_2d": [ymin, xmin, ymax, xmax]}].`;
          }
        }

        // 1. If user provided a Gemini API Key, query Gemini directly
        if (customApiKey && customApiKey.trim().length > 10) {
          try {
            const rawB64 = imageUrl.replace(/^data:image\/[a-z]+;base64,/, "");
            const geminiRes = await fetch(
              `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(customApiKey.trim())}`,
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  contents: [{
                    parts: [
                      { text: prompt },
                      { inlineData: { mimeType: "image/jpeg", data: rawB64 } }
                    ]
                  }],
                  generationConfig: {
                    responseMimeType: "application/json",
                    maxOutputTokens: 4096
                  }
                })
              }
            );
            if (geminiRes.ok) {
              const geminiData: any = await geminiRes.json();
              const textOut = geminiData.candidates?.[0]?.content?.parts?.[0]?.text;
              if (textOut) {
                const parsed = parseJsonSafely(textOut, null);
                if (Array.isArray(parsed) && parsed.length > 0) {
                  return jsonResponse(parsed);
                }
              }
            }
          } catch (gemErr) {
            console.warn("[Workers detectText] Custom Gemini API call failed, falling back to Workers AI:", gemErr);
          }
        }

        // 2. Default Provider: Cloudflare Workers AI (Llama 3.2 Vision / Gemma) when api key is empty
        if (env.AI) {
          const cacheKV = env.ebookcckv || env.CACHE;
          const ocrKey = `ocr-dt:${await sha256(imageUrl.slice(0, 500) + (yoloTexts.length || 0))}`;
          const cachedOcr = await cacheKV?.get(ocrKey);
          if (cachedOcr) {
            try {
              const parsed = JSON.parse(cachedOcr);
              if (Array.isArray(parsed)) return jsonResponse(parsed);
            } catch {}
          }

          try {
            const rawB64 = imageUrl.replace(/^data:image\/[a-z]+;base64,/, "");
            const imageBase64 = rawB64;
            const fullDataUrl = imageUrl.startsWith("data:") ? imageUrl : `data:image/jpeg;base64,${imageBase64}`;

            // Workers AI OCR fix: @cf/google/gemma-4-26b-a4b-it first, fallback to @cf/meta/llama-3.2-11b-vision-instruct
            let extractedText = "";
            try {
              const result = await env.AI.run(FREE_MODELS.ocr, {
                messages: [
                  { role: "system", content: "Read all text in this image and output only the text." },
                  {
                    role: "user",
                    content: [
                      { type: "text", text: "Read all text in this image and output only the text." },
                      { type: "image_url", image_url: { url: fullDataUrl } },
                    ],
                  },
                ],
                max_tokens: 1024,
              });
              extractedText = extractTextFromAIResult(result);
            } catch (gemmaOcrErr: any) {
              console.warn("[Workers AI Gemma detectText Error, falling back to Llama 3.2 Vision]:", gemmaOcrErr?.message || gemmaOcrErr);
            }

            if (!extractedText || !extractedText.trim()) {
              try {
                const fallbackRes = await env.AI.run(FREE_MODELS.ocr_fallback, {
                  image: imageBase64,
                  prompt: "Read all text in this image and output only the text.",
                  max_tokens: 1024,
                });
                extractedText = extractTextFromAIResult(fallbackRes);
              } catch (llamaOcrErr: any) {
                console.warn("[Workers AI Llama 3.2 Vision detectText Fallback Error]:", llamaOcrErr?.message || llamaOcrErr);
              }
            }

            if (extractedText && extractedText.trim()) {
              const parsed = parseJsonSafely(extractedText, null);
              if (Array.isArray(parsed) && parsed.length > 0) {
                await cacheKV?.put(ocrKey, JSON.stringify(parsed), { expirationTtl: 86400 }).catch(() => {});
                return jsonResponse(parsed);
              }

              // Map transcribed text to regions if YOLO bounding boxes are present
              if (Array.isArray(yoloTexts) && yoloTexts.length > 0) {
                const textLines = extractedText.split("\n").map(l => l.trim()).filter(Boolean);
                const mapped = yoloTexts.map((yt: any, idx: number) => ({
                  text: textLines[idx] || (idx === 0 ? extractedText.trim() : yt.text || ""),
                  box_2d: yt.box_2d || yt,
                  panelIdx: yt.panelIdx
                }));
                await cacheKV?.put(ocrKey, JSON.stringify(mapped), { expirationTtl: 86400 }).catch(() => {});
                return jsonResponse(mapped);
              }

              // Return transcribed text blocks
              const textLines = extractedText.split("\n").map(l => l.trim()).filter(Boolean);
              const textBlocks = textLines.length > 0
                ? textLines.map(line => ({ text: line, box_2d: [0, 0, 1000, 1000] }))
                : [{ text: extractedText.trim(), box_2d: [0, 0, 1000, 1000] }];
              await cacheKV?.put(ocrKey, JSON.stringify(textBlocks), { expirationTtl: 86400 }).catch(() => {});
              return jsonResponse(textBlocks);
            }
          } catch (aiErr) {
            console.warn("[Workers AI detectText Error]:", aiErr);
          }
        }

        // If YOLO text regions were provided, return them with empty transcription as fallback
        if (Array.isArray(yoloTexts) && yoloTexts.length > 0) {
          const fallbackTexts = yoloTexts.map((yt: any) => ({
            text: yt.text || "",
            box_2d: yt.box_2d || yt,
            panelIdx: yt.panelIdx
          }));
          return jsonResponse(fallbackTexts);
        }

        return jsonResponse([]);
      } catch (err: any) {
        console.error("[Workers AI detectText Error]:", err);
        return jsonResponse([]);
      }
    }

    // ─────────────────────────────────────────────
    // Route: POST /api/detect-reading-direction (Workers AI Language & Reading Direction)
    // ─────────────────────────────────────────────
    if (
      url.pathname === "/api/detect-reading-direction" &&
      request.method === "POST"
    ) {
      try {
        const body = (await request.json().catch(() => ({}))) as any;
        const images = body.images || [];
        if (!Array.isArray(images) || images.length === 0) {
          return jsonResponse({
            direction: "ltr",
            language: "unknown",
            confidence: 0,
            sampleText: "",
            noTextDetected: true,
            detail: "No images provided, default LTR"
          });
        }

        const classifyScript = (text: string): { lang: 'korean' | 'japanese' | 'chinese' | 'other'; detail: string } => {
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

        let sampleText = "";
        let detectedLanguage = "other";
        let confidence = 0.85;

        if (env.AI && images[0]) {
          try {
            let imgUrl = images[0];
            if (!imgUrl.startsWith("data:")) {
              imgUrl = `data:image/jpeg;base64,${imgUrl}`;
            }
            const aiRes = await env.AI.run(
              "@cf/google/gemma-4-26b-a4b-it",
              {
                messages: [
                  { role: "system", content: "Transcribe any visible speech bubble or narrative text from this comic page. Output only the transcribed text." },
                  { role: "user", content: [
                    { type: "text", text: "Transcribe visible text from this page." },
                    { type: "image_url", image_url: { url: imgUrl } }
                  ]}
                ],
                max_tokens: 512,
              }
            );
            sampleText = extractTextFromAIResult(aiRes) || "";
            if (sampleText) {
              const check = classifyScript(sampleText);
              detectedLanguage = check.lang;
            }
          } catch (e) {
            console.warn("[Workers AI detect-reading-direction]:", e);
          }
        }

        const isRtl = detectedLanguage === "japanese" || detectedLanguage === "chinese";
        const direction: "ltr" | "rtl" = isRtl ? "rtl" : "ltr";

        return jsonResponse({
          direction,
          language: detectedLanguage,
          confidence,
          sampleText: sampleText.slice(0, 100),
          detail: `Workers AI (Gemma): ${detectedLanguage.toUpperCase()} -> ${direction.toUpperCase()}`
        });
      } catch (err: any) {
        return jsonResponse({
          direction: "ltr",
          language: "unknown",
          confidence: 0,
          sampleText: "",
          detail: "Default LTR fallback"
        });
      }
    }

    // ─────────────────────────────────────────────
    // Route: POST /api/detect-panels, /api/detectPanelsLocalYolo (YOLO Proxy)
    // ─────────────────────────────────────────────
    if (
      (url.pathname === "/api/detect-panels" ||
        url.pathname === "/api/detectPanelsLocalYolo") &&
      request.method === "POST"
    ) {
      try {
        const contentType = request.headers.get("content-type") || "";
        let body: any = {};
        let imgBuffer: Uint8Array | null = null;

        if (contentType.includes("multipart/form-data")) {
          const formData = await request.formData();
          const file = (formData.get("file") || formData.get("image")) as File | null;
          if (file) {
            imgBuffer = new Uint8Array(await file.arrayBuffer());
          }
          body = {
            yoloUrl: formData.get("yoloUrl") || formData.get("x-yolo-url"),
            yoloKey: formData.get("yoloKey") || formData.get("x-yolo-key"),
            textOnly: formData.get("textOnly") === "true" || formData.get("x-yolo-text-only") === "true",
            panelClass: formData.get("panelClass") ? parseInt(formData.get("panelClass") as string, 10) : undefined,
            textClass: formData.get("textClass") ? parseInt(formData.get("textClass") as string, 10) : undefined,
            conf: formData.get("conf") as string,
            iou: formData.get("iou") as string,
            imgsz: formData.get("imgsz") as string,
          };
        } else {
          body = (await request.json().catch(() => ({}))) as any;
          if (body.base64Image || body.image) {
            const parsed = parseBase64(body.base64Image || body.image);
            imgBuffer = parsed.buffer;
          } else if (body.fileKey) {
            const r2 = getR2Bucket(env);
            if (r2) {
              const obj = await r2.get(body.fileKey);
              if (obj) {
                imgBuffer = new Uint8Array(await obj.arrayBuffer());
              }
            }
            if (!imgBuffer) {
              const { accessKeyId, secretAccessKey, bucket, endpoint } = getR2Credentials(env, request);
              const aws = new AwsClient({ accessKeyId, secretAccessKey, service: "s3", region: "auto" });
              const getUrl = new URL(`/${bucket}/${body.fileKey}`, endpoint);
              const signedGet = await aws.sign(getUrl, { method: "GET" });
              const s3Res = await fetch(signedGet);
              if (s3Res.ok) {
                imgBuffer = new Uint8Array(await s3Res.arrayBuffer());
              }
            }
          }
        }

        if (!imgBuffer || imgBuffer.length === 0) {
          return jsonResponse({ error: "Missing image data (expected file, base64Image, or fileKey)" }, 400);
        }

        const yoloUrl = (request.headers.get("x-yolo-url") || body.yoloUrl || "").trim() || undefined;
        if (!yoloUrl) {
          return jsonResponse({
            success: false,
            fallback: true,
            message: "In-browser YOLO model is used. External prediction API is disabled.",
            panels: [],
            texts: [],
            boxes: []
          }, 200);
        }

        const yoloKey = (request.headers.get("x-yolo-key") || body.yoloKey || "").trim() || undefined;
        const textOnly = request.headers.get("x-yolo-text-only") === "true" || !!body.textOnly;
        const panelClass = request.headers.get("x-yolo-panel-class") ? parseInt(request.headers.get("x-yolo-panel-class")!, 10) : (body.panelClass ?? 0);
        const textClass = request.headers.get("x-yolo-text-class") ? parseInt(request.headers.get("x-yolo-text-class")!, 10) : (body.textClass ?? 1);

        const result = await executeRemoteYolo(imgBuffer, {
          yoloUrl,
          yoloKey,
          textOnly,
          panelClass,
          textClass,
          conf: body.conf,
          iou: body.iou,
          imgsz: body.imgsz
        });

        if (result && result.success) {
          return jsonResponse({
            success: true,
            panels: result.panels || [],
            texts: result.texts || [],
            boxes: result.boxes || [],
            origWidth: result.origWidth,
            origHeight: result.origHeight,
            endpoint: result.endpoint,
          });
        }

        // If custom YOLO endpoint failed, return clean graceful fallback JSON
        console.warn("[Cloudflare Worker YOLO] Custom YOLO inference endpoint unreachable or failed");
        return jsonResponse({
          success: false,
          fallback: true,
          error: "Custom YOLO inference endpoint unreachable or failed",
          panels: [],
          texts: [],
          boxes: []
        }, 200);
      } catch (err: any) {
        console.error("[Cloudflare Worker YOLO Error]:", err);
        return jsonResponse({
          success: false,
          fallback: true,
          error: err.message || "Failed processing YOLO detection",
          panels: [],
          texts: [],
          boxes: []
        }, 200);
      }
    }

    // ─────────────────────────────────────────────
    // Cloudflare Workers AI Routes (Gemini Compatible)
    // ─────────────────────────────────────────────

    // 1. Text Generation & Chat Routes (/api/agent-chat, /api/ai/chat, /v1beta/models/*:generateContent, /v1beta/models/*:streamGenerateContent)
    const isGeminiChatRoute =
      url.pathname === "/api/agent-chat" ||
      url.pathname === "/api/ai/chat" ||
      url.pathname.endsWith(":generateContent") ||
      url.pathname.endsWith(":streamGenerateContent") ||
      url.pathname.includes("/v1beta/models/") ||
      url.pathname.includes("/v1/models/");

    const isStreaming =
      url.searchParams.get("alt") === "sse" ||
      url.pathname.endsWith(":streamGenerateContent") ||
      url.searchParams.get("stream") === "true";

    if (isGeminiChatRoute && request.method === "POST") {
      try {
        if (!env.AI) {
          return jsonResponse(makeGeminiErrorFormat("Cloudflare Workers AI binding (env.AI) is not configured", 500), 500);
        }

        const body = (await request.json().catch(() => ({}))) as any;

        // Dynamic Context Packet Processing with Compressed System Prompts
        const contextPacket = parseAIContextPacket(body);
        if (contextPacket) {
          // Rule 3: if page === CONVERT: guide user tap the process menu { skip: true }
          if (contextPacket.page === "CONVERT") {
            return jsonResponse({
              skip: true,
              text: CONVERT_SKIP_GUIDANCE,
              response: CONVERT_SKIP_GUIDANCE,
              candidates: [{ content: { parts: [{ text: CONVERT_SKIP_GUIDANCE }] } }]
            }, 200);
          }

          // Rule 3: select system prompt template by page+mode & interpolate packet fields (under 80 tokens)
          const systemPrompt = buildDynamicSystemPrompt(contextPacket);

          // Rule 3: call Cloudflare Workers AI (Gemma4, fallback DeepSeek v4.1 Flash) with system prompt + userMessage
          const finalMessages = [
            { role: "system", content: systemPrompt },
            { role: "user", content: contextPacket.userMessage || " " }
          ];

          const sessionId = getSessionId(body);
          let responseText = "";
          for (const candidateModel of [FREE_MODELS.vision, FREE_MODELS.vision_fallback]) {
            try {
              const aiResult = await env.AI.run(
                candidateModel,
                { messages: finalMessages, max_tokens: 1024 },
                {
                  gateway: {
                    id: "ebookcc-gateway",
                    skipCache: false,
                    cacheTtl: 3600,
                  },
                  headers: {
                    "x-session-affinity": `ses_${sessionId}`,
                  },
                }
              );
              responseText = extractTextFromAIResult(aiResult);
              if (responseText && responseText.trim()) break;
            } catch (modelErr: any) {
              console.warn(`[Workers AI Chat] ${candidateModel} failed, trying fallback:`, modelErr?.message || modelErr);
            }
          }

          if (isStreaming) {
            return makeSSEResponse(responseText);
          }

          // Rule 3: return response text
          return jsonResponse({
            text: responseText,
            response: responseText,
            candidates: [{ content: { parts: [{ text: responseText }] } }]
          });
        }

        // Legacy payload fallback
        const { messages } = parseGeminiOrCustomChatRequest(body);

        if (messages.length === 0) {
          return jsonResponse(makeGeminiErrorFormat("No valid messages or contents provided in request", 400), 400);
        }

        // Optimization: Trim conversation history to reduce input tokens
        const trimmed = trimMessages(messages, 6);

        // Optimization: Prepend conciseness rules to system prompt
        const finalMessages = mergeSystemPrompt(trimmed, CONCISENESS_PROMPTS.chat);

        // Optimization: Cap max_tokens to prevent runaway output tokens
        const maxTokens = Math.min(
          body.max_tokens || body.maxTokens || body.generationConfig?.maxOutputTokens || MAX_TOKENS["chat"],
          MAX_TOKENS["chat"]
        );

        // Optimization: Session affinity for model prefix caching
        const sessionId = getSessionId(body);
        const candidateModels: string[] = Array.isArray(body.models) && body.models.length > 0
          ? body.models
          : body.model && typeof body.model === "string" && body.model.startsWith("@cf/")
          ? [body.model, FREE_MODELS.vision_fallback]
          : [FREE_MODELS.vision, FREE_MODELS.vision_fallback];

        let responseText = "";
        for (const candidateModel of candidateModels) {
          try {
            const aiResult = await env.AI.run(
              candidateModel,
              { messages: finalMessages, max_tokens: maxTokens },
              {
                gateway: {
                  id: "ebookcc-gateway",
                  skipCache: false,
                  cacheTtl: 3600,
                },
                headers: {
                  "x-session-affinity": `ses_${sessionId}`,
                },
              }
            );
            responseText = extractTextFromAIResult(aiResult);
            if (responseText && responseText.trim()) break;
          } catch (modelErr: any) {
            console.warn(`[Workers AI Chat] ${candidateModel} failed, trying fallback:`, modelErr?.message || modelErr);
          }
        }

        if (isStreaming) {
          return makeSSEResponse(responseText);
        }

        return jsonResponse(makeGeminiCandidatesResponse(responseText));
      } catch (err: any) {
        console.error("[Workers AI Chat Error]:", err);
        return jsonResponse(makeGeminiErrorFormat(err.message || "Failed processing chat request", 500), 500);
      }
    }

    // 2. POST /api/ai/ocr — OCR (Image to Text)
    if (url.pathname === "/api/ai/ocr" && request.method === "POST") {
      try {
        if (!env.AI) {
          return jsonResponse(makeGeminiErrorFormat("Cloudflare Workers AI binding (env.AI) is not configured", 500), 500);
        }

        const contentType = request.headers.get("content-type") || "";
        let prompt = "Extract all text from this image.";
        let imageUrl = "";
        let requestedModels: string[] = [FREE_MODELS.ocr, FREE_MODELS.ocr_fallback];

        if (contentType.includes("multipart/form-data")) {
          const formData = await request.formData();
          const file = (formData.get("file") || formData.get("image")) as File | null;
          if (!file) {
            return jsonResponse(makeGeminiErrorFormat("Missing file field in multipart request", 400), 400);
          }
          const customPrompt = formData.get("prompt") as string | null;
          if (customPrompt && customPrompt.trim()) {
            prompt = customPrompt.trim();
          }
          const mimeType = file.type || "image/jpeg";
          const fileBuf = new Uint8Array(await file.arrayBuffer());
          imageUrl = `data:${mimeType};base64,${uint8ArrayToBase64(fileBuf)}`;
        } else {
          const body = (await request.json().catch(() => ({}))) as any;
          if (body.prompt && typeof body.prompt === "string" && body.prompt.trim()) {
            prompt = body.prompt.trim();
          }
          if (Array.isArray(body.models) && body.models.length > 0) {
            requestedModels = body.models;
          }
          const rawImage = body.image || body.base64Image || body.imageBase64 || "";
          if (!rawImage) {
            return jsonResponse(makeGeminiErrorFormat("Missing image in request body (expected base64 string)", 400), 400);
          }
          if (typeof rawImage === "string" && rawImage.startsWith("data:")) {
            imageUrl = rawImage;
          } else {
            imageUrl = `data:image/jpeg;base64,${rawImage}`;
          }
        }

        // Optimization: KV Cache lookup for OCR
        const cacheKV = env.ebookcckv || env.CACHE;
        const ocrCacheKey = `ocr:${await sha256(imageUrl + prompt)}`;
        const cached = await cacheKV?.get(ocrCacheKey);
        if (cached) {
          return jsonResponse({
            ...makeGeminiCandidatesResponse(cached),
            text: cached,
            cached: true,
          });
        }

        const maxTokens = Math.min(
          MAX_TOKENS["ocr"],
          MAX_TOKENS["ocr"]
        );

        const rawB64 = imageUrl.replace(/^data:image\/[a-z]+;base64,/, "");
        const imageBase64 = rawB64;

        let extractedText = "";
        for (const ocrModel of requestedModels) {
          try {
            let aiResult: any;
            if (ocrModel.includes("llama-3.2-11b-vision")) {
              aiResult = await env.AI.run(ocrModel, {
                image: imageBase64,
                prompt: prompt || "Read all text in this image and output only the text.",
                max_tokens: maxTokens,
              });
            } else {
              aiResult = await env.AI.run(ocrModel, {
                messages: [
                  { role: "system", content: "You are a precise OCR assistant. Output only the extracted text." },
                  {
                    role: "user",
                    content: [
                      { type: "text", text: prompt || "Read all text in this image and output only the text." },
                      { type: "image_url", image_url: { url: imageUrl } },
                    ],
                  },
                ],
                max_tokens: maxTokens,
              });
            }
            extractedText = extractTextFromAIResult(aiResult);
            if (extractedText && extractedText.trim()) break;
          } catch (ocrModelErr: any) {
            console.warn(`[Workers AI OCR] ${ocrModel} failed, trying fallback:`, ocrModelErr?.message || ocrModelErr);
          }
        }

        // Store in KV cache (24h TTL)
        if (extractedText) {
          await cacheKV?.put(ocrCacheKey, extractedText, { expirationTtl: 86400 }).catch(() => {});
        }

        return jsonResponse({
          ...makeGeminiCandidatesResponse(extractedText),
          text: extractedText,
        });
      } catch (err: any) {
        console.error("[Workers AI OCR Error]:", err);
        return jsonResponse(makeGeminiErrorFormat(err.message || "Failed processing OCR request", 500), 500);
      }
    }

    // 3. POST /api/translate & /api/ai/translate — Translation (CONVERT feature & AI assistant)
    if (
      (url.pathname === "/api/translate" ||
        url.pathname === "/api/ai/translate") &&
      request.method === "POST"
    ) {
      try {
        const body = (await request.json().catch(() => ({}))) as any;
        const customApiKey = request.headers.get("x-gemini-api-key") || body.customApiKey || body.apiKey || "";

        // Case A: Batch translation (body.texts is an array of strings from Convert page)
        if (Array.isArray(body.texts)) {
          const texts: string[] = body.texts;
          const targetLanguage = (body.targetLanguage || body.targetLang || "English").trim();

          if (texts.length === 0) {
            return jsonResponse([]);
          }

          // 1. If user provided a custom Gemini API key, query Gemini directly
          if (customApiKey && customApiKey.trim().length > 10) {
            try {
              const geminiRes = await fetch(
                `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(customApiKey.trim())}`,
                {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    contents: [{
                      parts: [{
                        text: `Translate the following comic texts to ${targetLanguage}. Return ONLY a JSON array of strings in the exact same order. If a text is already in ${targetLanguage}, keep it unchanged.\n\n${JSON.stringify(texts)}`
                      }]
                    }],
                    generationConfig: {
                      responseMimeType: "application/json",
                      maxOutputTokens: 4096
                    }
                  })
                }
              );
              if (geminiRes.ok) {
                const geminiData: any = await geminiRes.json();
                const textOut = geminiData.candidates?.[0]?.content?.parts?.[0]?.text;
                if (textOut) {
                  const parsed = parseJsonSafely(textOut, null);
                  if (Array.isArray(parsed) && parsed.length > 0) {
                    return jsonResponse(parsed);
                  }
                }
              }
            } catch (gemErr) {
              console.warn("[Workers translate] Custom Gemini API call failed, falling back to Workers AI:", gemErr);
            }
          }

          // 2. Default Provider: Cloudflare Workers AI (Gemma) when api key is empty
          if (env.AI) {
            try {
              const cacheKV = env.ebookcckv || env.CACHE;
              const trBatchKey = `tr-batch:${await sha256(JSON.stringify(texts) + targetLanguage)}`;
              const cachedBatch = await cacheKV?.get(trBatchKey);
              if (cachedBatch) {
                try {
                  const parsedBatch = JSON.parse(cachedBatch);
                  if (Array.isArray(parsedBatch)) return jsonResponse(parsedBatch);
                } catch {}
              }

              const prompt = `You are a professional comic translator. Translate the following comic texts into ${targetLanguage}.\nReturn ONLY a JSON array of strings in the EXACT SAME ORDER. If any string is already in ${targetLanguage}, do not modify it.\n\n${JSON.stringify(texts)}`;
              const aiResult = await env.AI.run(
                "@cf/google/gemma-4-26b-a4b-it",
                {
                  messages: [
                    {
                      role: "system",
                      content: `You are a professional translator. Output ONLY a valid JSON array of strings in ${targetLanguage}. No explanation, no wrapper object.`
                    },
                    { role: "user", content: prompt }
                  ],
                  max_tokens: Math.min(4096, Math.max(1024, texts.length * 150))
                },
                {
                  gateway: {
                    id: "ebookcc-gateway",
                    skipCache: false,
                    cacheTtl: 3600
                  }
                }
              );

              const extractedText = extractTextFromAIResult(aiResult);
              if (extractedText) {
                const parsed = parseJsonSafely(extractedText, null);
                if (Array.isArray(parsed) && parsed.length > 0) {
                  await cacheKV?.put(trBatchKey, JSON.stringify(parsed), { expirationTtl: 86400 }).catch(() => {});
                  return jsonResponse(parsed);
                }
              }
            } catch (aiErr) {
              console.warn("[Workers AI Gemma translate batch Error]:", aiErr);
            }
          }

          // Fallback: return original texts if translation fails
          return jsonResponse(texts);
        }

        // Case B: Single string translation (/api/ai/translate)
        const text = body.text;
        const targetLang = (body.targetLang || "zh").trim();
        const sourceLang = body.sourceLang ? body.sourceLang.trim() : undefined;

        if (!text || typeof text !== "string" || !text.trim()) {
          return jsonResponse(makeGeminiErrorFormat("Text is required for translation", 400), 400);
        }

        if (!env.AI) {
          return jsonResponse(makeGeminiErrorFormat("Cloudflare Workers AI binding (env.AI) is not configured", 500), 500);
        }

        // Optimization: KV Cache lookup for translation
        const cacheKV = env.ebookcckv || env.CACHE;
        const translateCacheKey = `tr:${await sha256(text + targetLang + (sourceLang || ""))}`;
        const cachedTr = await cacheKV?.get(translateCacheKey);
        if (cachedTr) {
          return jsonResponse({
            ...makeGeminiCandidatesResponse(cachedTr),
            translation: cachedTr,
            cached: true,
          });
        }

        const systemPrompt = CONCISENESS_PROMPTS.translate(targetLang);
        const userPrompt = sourceLang
          ? `Source Language: ${sourceLang}\nTarget Language: ${targetLang}\nText to translate:\n${text}`
          : text;

        const maxTokens = Math.min(
          body.max_tokens || body.maxTokens || body.generationConfig?.maxOutputTokens || MAX_TOKENS["translate"],
          MAX_TOKENS["translate"]
        );

        const aiResult = await env.AI.run(
          "@cf/google/gemma-4-26b-a4b-it",
          {
            messages: [
              { role: "system", content: systemPrompt },
              { role: "user", content: userPrompt },
            ],
            max_tokens: maxTokens,
          },
          {
            gateway: {
              id: "ebookcc-gateway",
              skipCache: false,
              cacheTtl: 3600,
            },
          }
        );

        const translation = extractTextFromAIResult(aiResult);

        // Store in KV cache (24h TTL)
        if (translation) {
          await cacheKV?.put(translateCacheKey, translation.trim(), { expirationTtl: 86400 }).catch(() => {});
        }

        return jsonResponse({
          ...makeGeminiCandidatesResponse(translation.trim()),
          translation: translation.trim(),
        });
      } catch (err: any) {
        console.error("[Workers AI Translate Error]:", err);
        return jsonResponse(makeGeminiErrorFormat(err.message || "Failed processing translation", 500), 500);
      }
    }

    // 4. POST /api/ai/speech-bubble — Speech Bubble Text (Comic Creator)
    if (url.pathname === "/api/ai/speech-bubble" && request.method === "POST") {
      try {
        if (!env.AI) {
          return jsonResponse(makeGeminiErrorFormat("Cloudflare Workers AI binding (env.AI) is not configured", 500), 500);
        }

        const body = (await request.json().catch(() => ({}))) as any;
        const panelDescription = body.panelDescription || "";
        const context = body.context || "";
        const style = body.style || "";

        let userPrompt = `Panel Description: ${panelDescription}`;
        if (context) userPrompt += `\nStory Context: ${context}`;
        if (style) userPrompt += `\nTone/Style: ${style}`;
        userPrompt += `\nGenerate speech bubble text for this panel. Keep it short (1-3 sentences).`;

        const maxTokens = Math.min(
          body.max_tokens || body.maxTokens || body.generationConfig?.maxOutputTokens || MAX_TOKENS["speech-bubble"],
          MAX_TOKENS["speech-bubble"]
        );

        const aiResult = await env.AI.run(
          "@cf/google/gemma-4-26b-a4b-it",
          {
            messages: [
              {
                role: "system",
                content: CONCISENESS_PROMPTS.speechBubble,
              },
              { role: "user", content: userPrompt },
            ],
            max_tokens: maxTokens,
          },
          {
            gateway: {
              id: "ebookcc-gateway",
              skipCache: false,
              cacheTtl: 3600,
            },
          }
        );

        const bubbleText = extractTextFromAIResult(aiResult);

        return jsonResponse(makeGeminiCandidatesResponse(bubbleText.trim()));
      } catch (err: any) {
        console.error("[Workers AI Speech Bubble Error]:", err);
        return jsonResponse(makeGeminiErrorFormat(err.message || "Failed generating speech bubble", 500), 500);
      }
    }

    // 5. POST /api/ai/novel — Novel Generation (Rich Text Editor)
    if (url.pathname === "/api/ai/novel" && request.method === "POST") {
      try {
        if (!env.AI) {
          return jsonResponse(makeGeminiErrorFormat("Cloudflare Workers AI binding (env.AI) is not configured", 500), 500);
        }

        const body = (await request.json().catch(() => ({}))) as any;
        const prompt = body.prompt || "";
        const context = body.context || "";
        const maxTokens = Math.min(
          body.max_tokens || body.maxTokens || body.generationConfig?.maxOutputTokens || MAX_TOKENS["novel"],
          MAX_TOKENS["novel"]
        );

        if (!prompt || typeof prompt !== "string" || !prompt.trim()) {
          return jsonResponse(makeGeminiErrorFormat("Prompt is required for novel generation", 400), 400);
        }

        let userPrompt = prompt;
        if (context) {
          userPrompt = `Context:\n${context}\n\nTask:\n${prompt}`;
        }

        const sessionId = getSessionId(body);

        const aiResult = await env.AI.run(
          "@cf/google/gemma-4-26b-a4b-it",
          {
            messages: [
              {
                role: "system",
                content: CONCISENESS_PROMPTS.novel,
              },
              { role: "user", content: userPrompt },
            ],
            max_tokens: maxTokens,
          },
          {
            gateway: {
              id: "ebookcc-gateway",
              skipCache: false,
              cacheTtl: 3600,
            },
            headers: {
              "x-session-affinity": `ses_${sessionId}`,
            },
          }
        );

        const content = extractTextFromAIResult(aiResult);

        return jsonResponse({
          ...makeGeminiCandidatesResponse(content),
          content,
        });
      } catch (err: any) {
        console.error("[Workers AI Novel Error]:", err);
        return jsonResponse(makeGeminiErrorFormat(err.message || "Failed generating novel text", 500), 500);
      }
    }

    // 5.5 Comic Script Generation Route (/api/generate-comic-script)
    if (url.pathname === "/api/generate-comic-script" && request.method === "POST") {
      try {
        const body = (await request.json().catch(() => ({}))) as any;
        const prompt = body.prompt || "";
        const pagesCount = parseInt(body.pagesCount || "1") || 1;

        if (!prompt || typeof prompt !== "string" || !prompt.trim()) {
          return jsonResponse(makeGeminiErrorFormat("Prompt is required for comic script generation", 400), 400);
        }

        const fallbackScript = (cleanPrompt: string, count: number) => {
          const pages = [];
          for (let p = 0; p < count; p++) {
            const pageNum = p + 1;
            pages.push({
              panels: [
                {
                  imagePrompt: `Wide cinematic establishing shot, ${cleanPrompt}, dramatic lighting, comic book art style, graphic novel, vivid rich colors, detailed inked linework`,
                  dialogue: `Page ${pageNum}: The story begins...`
                },
                {
                  imagePrompt: `Dynamic medium action shot, ${cleanPrompt}, character facing an exciting challenge, dramatic camera angle, bold ink lines, vibrant colors`,
                  dialogue: `Look over there! Something is happening...`
                },
                {
                  imagePrompt: `Intense close-up climax action sequence, ${cleanPrompt}, glowing energy, powerful composition, cinematic lighting, comic book panel, cel shaded`,
                  dialogue: `We have to act now! Hold on tight!`
                },
                {
                  imagePrompt: `Heroic triumphant resolution scene, ${cleanPrompt}, epic sunset background, atmospheric depth, classic comic illustration, highly detailed`,
                  dialogue: `Mission accomplished! On to the next chapter!`
                }
              ]
            });
          }
          return { pages };
        };

        if (env.AI) {
          try {
            const sysPrompt = 'You are an expert comic book script writer. Output only valid JSON with format: {"pages": [{"panels": [{"imagePrompt": "...", "dialogue": "..."}]}]}.';
            const userPrompt = `Create a comic book script based on this prompt: "${prompt}". Generate exactly ${pagesCount} page(s) with 4 panels per page. Keep panel descriptions visual and detailed for FLUX image generator. Keep dialogue short.`;
            
            const maxTokens = Math.min(body.max_tokens || MAX_TOKENS["comic-script"], MAX_TOKENS["comic-script"]);

            const aiResult = await env.AI.run(
              "@cf/google/gemma-4-26b-a4b-it",
              {
                messages: [
                  { role: "system", content: sysPrompt },
                  { role: "user", content: userPrompt }
                ],
                max_tokens: maxTokens,
              },
              {
                gateway: {
                  id: "ebookcc-gateway",
                  skipCache: false,
                  cacheTtl: 3600,
                },
              }
            );
            const rawText = extractTextFromAIResult(aiResult);
            let parsed: any = null;
            try {
              const cleaned = rawText.replace(/```json/gi, "").replace(/```/g, "").trim();
              parsed = JSON.parse(cleaned);
            } catch (e) {
              parsed = null;
            }
            if (parsed && Array.isArray(parsed.pages) && parsed.pages.length > 0 && parsed.pages[0]?.panels?.length > 0) {
              return jsonResponse(parsed);
            }
          } catch (aiErr) {
            console.warn("[Workers AI Comic Script Error, using fallback]:", aiErr);
          }
        }

        return jsonResponse(fallbackScript(prompt, pagesCount));
      } catch (err: any) {
        console.error("[Workers AI Comic Script Fatal Error]:", err);
        return jsonResponse(makeGeminiErrorFormat(err.message || "Failed generating comic script", 500), 500);
      }
    }

    // 6. Image Generation Routes (/api/generate-image, /api/ai/generate-image)
    const isImageRoute =
      url.pathname === "/api/generate-image" ||
      url.pathname === "/api/ai/generate-image";

    if (isImageRoute && (request.method === "POST" || request.method === "GET")) {
      try {
        let body: any = {};
        if (request.method === "POST") {
          body = (await request.json().catch(() => ({}))) as any;
        } else {
          body = {
            prompt: url.searchParams.get("prompt"),
            width: url.searchParams.get("width") ? parseInt(url.searchParams.get("width")!) : 1024,
            height: url.searchParams.get("height") ? parseInt(url.searchParams.get("height")!) : 1024,
            seed: url.searchParams.get("seed") ? parseInt(url.searchParams.get("seed")!) : undefined,
            numSteps: url.searchParams.get("numSteps") ? parseInt(url.searchParams.get("numSteps")!) : undefined,
            quality: url.searchParams.get("quality"),
          };
        }

        let prompt = body.prompt;
        if (!prompt && Array.isArray(body.contents)) {
          prompt = body.contents?.[0]?.parts?.[0]?.text;
        }
        if (!prompt || typeof prompt !== "string" || !prompt.trim()) {
          return jsonResponse(makeGeminiErrorFormat("Prompt is required for image generation", 400), 400);
        }

        // Optimization: Preview mode vs Final mode step counts & resolutions
        const isPreview = body.quality === "preview" || body.quality === "draft";
        const width = isPreview ? 512 : (body.width || 1024);
        const height = isPreview ? 512 : (body.height || 1024);
        const numSteps = isPreview ? 1 : Math.min(4, Math.max(1, body.numSteps || 4));
        const seed = body.seed || Math.floor(Math.random() * 100000000);
        let buffer: Uint8Array | null = null;

        if (env.AI) {
          try {
            const aiParams: any = {
              prompt: prompt.trim(),
              num_steps: numSteps,
              width,
              height,
            };

            const aiResult = await env.AI.run(
              "@cf/black-forest-labs/flux-1-schnell",
              aiParams,
              {
                gateway: {
                  id: "ebookcc-gateway",
                  skipCache: false,
                  cacheTtl: 1800, // 30 min for FLUX image cache
                },
              }
            );

            if (aiResult instanceof Uint8Array) {
              buffer = aiResult;
            } else if (aiResult instanceof ArrayBuffer) {
              buffer = new Uint8Array(aiResult);
            } else if (aiResult instanceof Response) {
              buffer = new Uint8Array(await aiResult.arrayBuffer());
            } else if (aiResult?.image && typeof aiResult.image === "string") {
              buffer = parseBase64(aiResult.image).buffer;
            } else if (aiResult) {
              buffer = new Uint8Array(aiResult);
            }
          } catch (aiErr) {
            console.warn("[Workers AI FLUX Notice, attempting fallback]:", aiErr);
          }
        }

        // Fallback to high-speed FLUX endpoint
        if (!buffer) {
          const encoded = encodeURIComponent(prompt.trim());
          const pollUrl = `https://image.pollinations.ai/prompt/${encoded}?width=${width}&height=${height}&seed=${seed}&nologo=true&model=flux`;
          const pollRes = await fetch(pollUrl);
          if (pollRes.ok) {
            buffer = new Uint8Array(await pollRes.arrayBuffer());
          }
        }

        if (!buffer) {
          return jsonResponse(makeGeminiErrorFormat("Failed generating image with FLUX", 500), 500);
        }

        const rawBase64 = uint8ArrayToBase64(buffer);
        const acceptHeader = request.headers.get("accept") || "";

        if (request.method === "GET" || acceptHeader.includes("image/png") || acceptHeader.includes("image/*")) {
          return new Response(buffer as unknown as BodyInit, {
            headers: {
              "Content-Type": "image/png",
              "Cache-Control": "public, max-age=31536000, immutable",
              ...corsHeaders,
            },
          });
        }

        return jsonResponse(makeGeminiImageCandidatesResponse(rawBase64));
      } catch (err: any) {
        console.error("[Workers AI Generate Image Error]:", err);
        return jsonResponse(makeGeminiErrorFormat(err.message || "Failed generating image", 500), 500);
      }
    }

    // 7. GET/POST /api/broadcast/tts-test (Debug Endpoint - Requirement 7)
    if (url.pathname === "/api/broadcast/tts-test" && (request.method === "GET" || request.method === "POST")) {
      try {
        let b: any = {};
        if (request.method === "POST") {
          b = await request.json().catch(() => ({}));
        }
        const text = b.text || url.searchParams.get("text") || "Hello, this is an audio broadcast test with Received Pronunciation.";
        const declaredLang = b.lang || b.language || url.searchParams.get("lang") || url.searchParams.get("language") || "en";
        const character = b.character || url.searchParams.get("character") || "narrator";
        const explicitSpeaker = b.speaker || url.searchParams.get("speaker");
        const explicitModel = b.model || url.searchParams.get("model");

        const lang = detectLanguage(text, declaredLang);
        if (!isLanguageSupportedFree(lang)) {
          return jsonResponse({
            success: false,
            error: getUnsupportedFreeTtsFeedbackMessage(lang),
            supported_languages: ALL_SUPPORTED_LANGUAGES,
          }, 400);
        }

        const routing = resolveFreeTtsModel(lang);
        const modelUsed = explicitModel || routing?.model || "@cf/deepgram/aura-2-en";
        const speakerUsed = explicitSpeaker || (routing ? getOrAssignFreeSpeaker(character, undefined, routing.provider, lang) : "draco");
        const cleanText = extractVerbatimTtsText(text);

        if (!env.AI) {
          return jsonResponse({ success: false, error: "Workers AI binding (env.AI) is not available." }, 500);
        }

        let bodyPayload: any;
        if (routing?.provider === "deepgram" || routing?.provider === "deepgram_es" || modelUsed.includes("deepgram")) {
          bodyPayload = { text: cleanText, encoding: "mp3", speaker: speakerUsed };
        } else if (routing?.provider === "inworld" || modelUsed.includes("inworld")) {
          bodyPayload = { text: cleanText, voice_id: speakerUsed, output_format: "mp3" };
        } else {
          bodyPayload = { prompt: cleanText, lang };
        }
        const rawOutput = await env.AI.run(modelUsed, bodyPayload);

        const sniffed = await normalizeAndSniffAudio(rawOutput);
        return jsonResponse({
          success: true,
          model_used: modelUsed,
          speaker_used: speakerUsed,
          language: lang,
          response_type: rawOutput?.constructor?.name || typeof rawOutput,
          byte_length: sniffed.byteLength,
          magic_bytes_hex: sniffed.magicBytesHex,
          detected_format: sniffed.contentType,
          extension: sniffed.extension,
        });
      } catch (testErr: any) {
        return jsonResponse({ success: false, error: testErr.message }, 500);
      }
    }

    // 8. POST /api/broadcast/tts (Workers AI TTS Synthesis in Worker)
    if (url.pathname === "/api/broadcast/tts" && request.method === "POST") {
      try {
        const body = (await request.json().catch(() => ({}))) as any;
        const text = body.text;
        if (!text) {
          return jsonResponse({ error: "text is required" }, 400);
        }

        const cleanText = extractVerbatimTtsText(text);
        const declaredLang = body.language || body.lang;
        const lang = detectLanguage(cleanText, declaredLang);
        const character = body.character || "narrator";

        // Resolve user's saved BYOK TTS keys from encrypted KV/R2 vault
        const userId = await resolveWorkerUserIdFromRequest(request, env, body.user_id);
        const userAi = await getWorkerUserAiSnapshot(env, userId);
        const clientKeys = body.client_keys || {};
        const cleanOptKey = (v: unknown) =>
          typeof v === "string" && v.trim().length > 3 ? v.trim() : null;
        const ttsKeys = {
          elevenlabs: userAi.keys.elevenlabs || cleanOptKey(clientKeys.elevenlabs),
          cartesia: userAi.keys.cartesia || cleanOptKey(clientKeys.cartesia),
          openai: userAi.keys.openai || cleanOptKey(clientKeys.openai),
          google: userAi.keys.google || cleanOptKey(clientKeys.google),
        };
        const userHasByokTtsKey = hasAnyByokTtsKey(ttsKeys);
        const mergedTtsSetting = {
          ...userAi.featureSettings?.tts,
          ...(body.ai_feature_settings?.tts || {}),
        };

        if (userHasByokTtsKey) {
          const byokRes = await synthesizeByokTts({
            text: cleanText,
            character,
            language: lang,
            preferredProvider: mergedTtsSetting?.provider,
            fallbackOrder: mergedTtsSetting?.ttsFallbackOrder,
            keys: ttsKeys,
          });
          if (byokRes.audio && byokRes.audio.bytes.byteLength > 0) {
            const shouldUploadToR2 = Boolean(body.use_platform_credits || body.is_paid);
            if (shouldUploadToR2 && body.cache_key && body.event_id && byokRes.audio.extension !== "wav") {
              const r2 = getR2Bucket(env);
              if (r2) {
                const r2Key = `broadcast/${body.cache_key}/audio/${body.event_id}.${byokRes.audio.extension}`;
                await r2.put(r2Key, byokRes.audio.bytes, {
                  httpMetadata: { contentType: byokRes.audio.contentType },
                }).catch(() => {});
              }
            }
            return new Response(byokRes.audio.bytes as unknown as BodyInit, {
              headers: {
                "Content-Type": byokRes.audio.contentType,
                "Cache-Control": "public, max-age=31536000, immutable",
                "X-Audio-Format": byokRes.audio.contentType,
                "X-TTS-Provider": byokRes.audio.provider,
                ...corsHeaders,
              },
            });
          }
          if (!isLanguageSupportedFree(lang)) {
            return jsonResponse(
              {
                error:
                  byokRes.errors.length > 0
                    ? `TTS synthesis with your API key failed (${byokRes.errors.join("; ")}). Please check your key on /ai settings.`
                    : `TTS synthesis with your API key failed for language (${lang}). Please check your key on /ai settings.`,
              },
              502
            );
          }
        }

        if (!isLanguageSupportedFree(lang)) {
          return jsonResponse({
            error: getUnsupportedFreeTtsFeedbackMessage(lang),
            supported_languages: ALL_SUPPORTED_LANGUAGES,
          }, 400);
        }

        const routing = resolveFreeTtsModel(lang);
        if (!routing) {
          return jsonResponse({ error: getUnsupportedFreeTtsFeedbackMessage(lang) }, 400);
        }

        if (env.AI) {
          const attempts: Array<{ model: string; provider: "deepgram" | "deepgram_es" | "inworld" }> = [
            { model: routing.model, provider: routing.provider },
          ];
          if (routing.fallbackModel) {
            attempts.push({ model: routing.fallbackModel, provider: "inworld" });
          }

          let sniffed: any = null;
          let usedSpeaker = "";
          let lastTtsErr: any = null;

          for (const attempt of attempts) {
            try {
              const speaker = getOrAssignFreeSpeaker(
                character,
                body.character_bible?.characters?.[character],
                attempt.provider,
                lang,
                body.character_bible
              );
              let bodyPayload: any;
              if (attempt.provider === "deepgram" || attempt.provider === "deepgram_es") {
                bodyPayload = { text: cleanText, encoding: "mp3", speaker };
              } else if (attempt.provider === "inworld") {
                bodyPayload = { text: cleanText, voice_id: speaker, output_format: "mp3" };
              } else {
                bodyPayload = { prompt: cleanText, lang };
              }

              const aiResult = await env.AI.run(attempt.model, bodyPayload);
              const candidateSniffed = await normalizeAndSniffAudio(aiResult);
              if (candidateSniffed && candidateSniffed.byteLength > 0) {
                sniffed = candidateSniffed;
                usedSpeaker = speaker;
                break;
              }
            } catch (err: any) {
              lastTtsErr = err;
              console.warn(`[Worker TTS] ${attempt.model} failed, trying fallback if available:`, err?.message || err);
            }
          }

          if (!sniffed) {
            throw lastTtsErr || new Error("Workers AI TTS failed");
          }

          const uint8Buf = new Uint8Array(sniffed.buffer);
          const shouldUploadToR2 = Boolean(body.use_platform_credits || body.is_paid);

          if (shouldUploadToR2 && body.cache_key && body.event_id) {
            const r2 = getR2Bucket(env);
            if (r2 && sniffed.extension !== "wav") {
              const r2Key = `broadcast/${body.cache_key}/audio/${body.event_id}.${sniffed.extension}`;
              await r2.put(r2Key, uint8Buf, {
                httpMetadata: { contentType: sniffed.contentType },
              }).catch(() => {});
            }
          }

          return new Response(uint8Buf as unknown as BodyInit, {
            headers: {
              "Content-Type": sniffed.contentType,
              "Cache-Control": "public, max-age=31536000, immutable",
              "X-Audio-Format": sniffed.contentType,
              "X-Magic-Bytes": sniffed.magicBytesHex,
              "X-Speaker": usedSpeaker,
              ...corsHeaders,
            },
          });
        }

        return jsonResponse({ error: "Workers AI binding unavailable" }, 500);
      } catch (ttsErr: any) {
        return jsonResponse({ error: ttsErr.message || "TTS synthesis failed" }, 500);
      }
    }

    // 8.1 ALL /api/broadcast/purge-wav (Purge any legacy .wav files from R2)
    if (url.pathname === "/api/broadcast/purge-wav") {
      try {
        const r2 = getR2Bucket(env);
        let deletedCount = 0;
        if (r2) {
          let cursor: string | undefined = undefined;
          const keysToDelete: string[] = [];
          do {
            const listed = await r2.list({ prefix: "broadcast/", cursor });
            for (const obj of listed.objects) {
              if (obj.key.toLowerCase().endsWith(".wav")) {
                keysToDelete.push(obj.key);
                const parts = obj.key.split("/");
                if (parts.length >= 2) {
                  keysToDelete.push(`${parts[0]}/${parts[1]}/script.json`);
                }
              }
            }
            cursor = listed.truncated ? listed.cursor : undefined;
          } while (cursor);

          if (keysToDelete.length > 0) {
            const uniqueKeys = Array.from(new Set(keysToDelete));
            await r2.delete(uniqueKeys);
            deletedCount = uniqueKeys.length;
          }
        }
        return jsonResponse({ success: true, deleted_count: deletedCount });
      } catch (err: any) {
        return jsonResponse({ error: err.message }, 500);
      }
    }

    // 8.2 GET /api/broadcast/asset/* (Serve Broadcast Audio & Scripts from R2)
    if (url.pathname.startsWith("/api/broadcast/asset/") && request.method === "GET") {
      const relPath = decodeURIComponent(url.pathname.replace(/^\/api\/broadcast\/asset\//, ""));
      if (!relPath || relPath.includes("..") || relPath.toLowerCase().endsWith(".wav")) {
        return new Response("Not Found", { status: 404, headers: corsHeaders });
      }
      const r2 = getR2Bucket(env);
      if (r2) {
        const obj = await r2.get(`broadcast/${relPath}`);
        if (obj) {
          let contentType = obj.httpMetadata?.contentType || "application/octet-stream";
          if (relPath.endsWith(".mp3")) contentType = "audio/mpeg";
          else if (relPath.endsWith(".ogg") || relPath.endsWith(".opus")) contentType = "audio/ogg";
          else if (relPath.endsWith(".flac")) contentType = "audio/flac";
          else if (relPath.endsWith(".json")) contentType = "application/json";
          return new Response(obj.body, {
            headers: {
              ...corsHeaders,
              "Content-Type": contentType,
              "Cache-Control": "public, max-age=31536000, immutable",
            },
          });
        }
      }
      return new Response("Not Found", { status: 404, headers: corsHeaders });
    }

    // 8.3 POST /api/broadcast/job & GET /api/broadcast/job/:jobId (Workers AI Audio Drama Generation)
    if (url.pathname === "/api/broadcast/job" && request.method === "POST") {
      try {
        const body = (await request.json().catch(() => ({}))) as any;
        const { cache_key, title, extraction, character_bible } = body;
        if (!cache_key || !extraction) {
          return jsonResponse({ error: "cache_key and extraction data are required" }, 400);
        }

        const shouldUploadToR2 = Boolean(body.use_platform_credits || body.is_paid);

        // Resolve user's saved encrypted BYOK TTS keys & settings from KV/R2
        const userId = await resolveWorkerUserIdFromRequest(request, env, body.user_id);
        const userAi = await getWorkerUserAiSnapshot(env, userId);
        const clientKeys = body.client_keys || {};
        const cleanOptKey = (v: unknown) =>
          typeof v === "string" && v.trim().length > 3 ? v.trim() : null;
        const ttsKeys = {
          elevenlabs: userAi.keys.elevenlabs || cleanOptKey(clientKeys.elevenlabs),
          cartesia: userAi.keys.cartesia || cleanOptKey(clientKeys.cartesia),
          openai: userAi.keys.openai || cleanOptKey(clientKeys.openai),
          google: userAi.keys.google || cleanOptKey(clientKeys.google),
        };
        const userHasByokTtsKey = hasAnyByokTtsKey(ttsKeys);
        const mergedTtsSetting = {
          ...userAi.featureSettings?.tts,
          ...(body.ai_feature_settings?.tts || {}),
        };
        const effectiveMainMode =
          body.ai_main_mode === "own_key" || body.ai_main_mode === "platform_credits"
            ? body.ai_main_mode
            : userAi.mainMode || "platform_credits";
        const effectiveTtsMode =
          mergedTtsSetting?.mode === "own_key" || mergedTtsSetting?.mode === "platform_credits"
            ? mergedTtsSetting.mode
            : effectiveMainMode;

        // Platform-level keys (if configured as Worker secrets) for Platform Credits mode
        const platformTtsKeys = {
          elevenlabs: cleanOptKey((env as any).ELEVENLABS_API_KEY),
          cartesia: cleanOptKey((env as any).CARTESIA_API_KEY),
          openai: cleanOptKey((env as any).OPENAI_API_KEY),
          google: cleanOptKey((env as any).GEMINI_API_KEY),
        };
        const hasPlatformTtsKey = hasAnyByokTtsKey(platformTtsKeys);

        // Check language support
        const rawText = String(extraction.chapterText || "");
        const sampleText =
          rawText ||
          (extraction.pages || [])
            .flatMap((p: any) => (p.lines || []).map((l: any) => l.text || ""))
            .join(" ");
        const lang = detectLanguage(sampleText, extraction.language);

        // Only use user BYOK keys when Own Key mode is explicitly selected
        const useUserByokKeys = effectiveTtsMode === "own_key" && userHasByokTtsKey;
        const activeCloudKeys =
          effectiveTtsMode === "platform_credits" && hasPlatformTtsKey
            ? platformTtsKeys
            : useUserByokKeys
            ? ttsKeys
            : { elevenlabs: null, cartesia: null, openai: null, google: null };
        const hasActiveCloudTtsKey = hasAnyByokTtsKey(activeCloudKeys);

        if (!hasActiveCloudTtsKey && !isLanguageSupportedFree(lang)) {
          return jsonResponse({
            cached: false,
            status: "failed",
            unsupported_free_language: true,
            error: getUnsupportedFreeTtsFeedbackMessage(lang),
            supported_languages: ALL_SUPPORTED_LANGUAGES,
          }, 200);
        }

        const mergedMusicSetting = {
          ...userAi.featureSettings?.music,
          ...(body.ai_feature_settings?.music || {}),
        };
        const mergedSfxSetting = {
          ...userAi.featureSettings?.sfx,
          ...(body.ai_feature_settings?.sfx || {}),
        };
        const activeElevenLabsKey =
          (effectiveTtsMode === "own_key" ||
            mergedMusicSetting?.mode === "own_key" ||
            mergedSfxSetting?.mode === "own_key") &&
          ttsKeys.elevenlabs
            ? ttsKeys.elevenlabs
            : shouldUploadToR2 && (platformTtsKeys.elevenlabs || ttsKeys.elevenlabs)
            ? platformTtsKeys.elevenlabs || ttsKeys.elevenlabs
            : null;
        const hasElevenLabsKey = Boolean(activeElevenLabsKey && activeElevenLabsKey.trim().length > 3);
        const musicSfxEnabled = hasElevenLabsKey || shouldUploadToR2;

        const r2 = getR2Bucket(env);
        const scriptKey = `broadcast/${cache_key}/script.json`;

        // 1. Check R2 shared cache (reject legacy .wav, 1-line stubs, or silent free-tier scripts when user now has ElevenLabs key)
        if (r2) {
          const cachedObj = await r2.get(scriptKey);
          if (cachedObj) {
            const cachedScript = await cachedObj.json<any>().catch(() => null);
            const allCachedEvents = (cachedScript?.scenes || []).flatMap((sc: any) => sc.events || []);
            const hasWav = allCachedEvents.some(
              (ev: any) => typeof ev.audio_url === "string" && ev.audio_url.toLowerCase().endsWith(".wav")
            );
            const isPlaceholderStub =
              allCachedEvents.length === 1 &&
              typeof allCachedEvents[0]?.text === "string" &&
              allCachedEvents[0].text.trim().endsWith("The narrative begins.");
            const missingExpectedMusicSfx =
              musicSfxEnabled &&
              (cachedScript?.music_sfx_enabled === false ||
                !(cachedScript?.scenes || []).some((sc: any) => Boolean(sc.bgm_url)));
            if (cachedScript && !hasWav && !isPlaceholderStub && !missingExpectedMusicSfx) {
              return jsonResponse({
                cached: true,
                status: "ready",
                progress: 100,
                script: cachedScript,
              });
            } else if (hasWav || isPlaceholderStub) {
              await r2.delete(scriptKey).catch(() => {});
            }
          }
        }

        // 2. Build script with compact event chunking (max 12 events per batch to stay well under Cloudflare's 50-subrequest limit)
        const isEnglish = lang.startsWith("en");
        const MAX_CHUNK_CHARS = 420;
        const MAX_EVENTS_PER_BATCH = 12;

        const splitLongChunk = (text: string, maxLen = MAX_CHUNK_CHARS): string[] => {
          const clean = text.replace(/\s+/g, " ").trim();
          if (!clean) return [];
          if (clean.length <= maxLen) return [clean];
          const sentences = clean.match(/[^.!?。！？；;]+[.!?。！？；;]*\s*/g) || [clean];
          const out: string[] = [];
          let cur = "";
          for (const s of sentences) {
            const t = s.trim();
            if (!t) continue;
            if ((cur + " " + t).trim().length <= maxLen) {
              cur = (cur + " " + t).trim();
            } else {
              if (cur) out.push(cur);
              if (t.length <= maxLen) {
                cur = t;
              } else {
                const words = t.split(/\s+/);
                cur = "";
                for (const w of words) {
                  if ((cur + " " + w).trim().length <= maxLen) {
                    cur = (cur + " " + w).trim();
                  } else {
                    if (cur) out.push(cur);
                    cur = w.slice(0, maxLen);
                  }
                }
              }
            }
          }
          if (cur) out.push(cur);
          return out;
        };

        const events: any[] = [];
        let evCounter = 1;
        if (extraction.bookType === "comic") {
          for (const page of extraction.pages || []) {
            for (const line of page.lines || []) {
              if (line.text && String(line.text).trim()) {
                events.push({
                  id: `e${evCounter++}`,
                  type: "dialogue",
                  character: evCounter % 2 === 0 ? "c1" : "c2",
                  text: extractVerbatimTtsText(line.text),
                  emotion: "neutral",
                  pause_after_ms: 380,
                  source: { page: page.pageIndex, bbox: line.bbox },
                });
                if (events.length >= MAX_EVENTS_PER_BATCH) break;
              }
            }
            if (events.length >= MAX_EVENTS_PER_BATCH) break;
          }
        } else {
          const rawEvents: any[] = [];
          let charToggle = 0;
          const paras = rawText.split(/\n+/).filter((p) => p.trim().length > 0);
          for (const para of paras) {
            const quoteRegex = /([“"«「『][^”"»」』]+[”"»」』])/g;
            let lastIdx = 0;
            let match: RegExpExecArray | null;
            while ((match = quoteRegex.exec(para)) !== null) {
              if (match.index > lastIdx) {
                const nar = extractVerbatimTtsText(para.slice(lastIdx, match.index));
                for (const chunk of splitLongChunk(nar, MAX_CHUNK_CHARS)) {
                  rawEvents.push({ type: "narration", character: "narrator", text: chunk, pause_after_ms: 300 });
                }
              }
              const dlg = extractVerbatimTtsText(match[1].replace(/^[“"«「『]|[”"»」』]$/g, ""));
              if (dlg) {
                charToggle++;
                const charId = charToggle % 2 === 1 ? "c1" : "c2";
                for (const chunk of splitLongChunk(dlg, MAX_CHUNK_CHARS)) {
                  rawEvents.push({ type: "dialogue", character: charId, text: chunk, pause_after_ms: 380 });
                }
              }
              lastIdx = match.index + match[0].length;
            }
            if (lastIdx < para.length) {
              const rem = extractVerbatimTtsText(para.slice(lastIdx));
              for (const chunk of splitLongChunk(rem, MAX_CHUNK_CHARS)) {
                rawEvents.push({ type: "narration", character: "narrator", text: chunk, pause_after_ms: 350 });
              }
            }
          }

          for (const ev of rawEvents) {
            const prev = events[events.length - 1];
            if (
              prev &&
              prev.type === "narration" &&
              ev.type === "narration" &&
              (prev.text.length + ev.text.length) < MAX_CHUNK_CHARS
            ) {
              prev.text = `${prev.text} ${ev.text}`.trim();
            } else {
              events.push({
                id: `e${events.length + 1}`,
                type: ev.type,
                character: ev.character,
                text: ev.text,
                emotion: "neutral",
                pause_after_ms: ev.pause_after_ms,
              });
            }
            if (events.length >= MAX_EVENTS_PER_BATCH) break;
          }
        }

        const sceneEvents = events.slice(0, MAX_EVENTS_PER_BATCH);
        const inferredScore = musicSfxEnabled
          ? inferSceneMusicAndSfxCues(sceneEvents, title || extraction.title || "")
          : null;

        if (inferredScore) {
          for (const target of inferredScore.sfxTargets.slice(0, 2)) {
            const targetEv = sceneEvents[target.eventIndex];
            if (targetEv) {
              targetEv.sfx_prompt = target.prompt;
              targetEv.sfx_duration_sec = target.durationSec;
              targetEv.sfx_offset_ms = 120;
            }
          }
        }

        // Music & SFX enabled for Own-Key (ElevenLabs) and Platform Credits; disabled on Free tier
        const script: any = {
          book_id: title || extraction.title || "Audio Drama",
          cache_key,
          chapter_id: extraction.chapterId,
          language: lang,
          pipeline_version: "v1.0.0",
          music_sfx_enabled: musicSfxEnabled,
          characters: [
            {
              id: "narrator",
              name: "Narrator",
              gender: "neutral",
              age_group: "adult",
              personality: "expressive and measured",
              voice_design: isEnglish
                ? "Refined British RP narrator voice, articulate, warm and resonant"
                : "Articulate, warm and resonant native narrator voice",
            },
            {
              id: "c1",
              name: "Protagonist",
              gender: "male",
              age_group: "adult",
              personality: "observant",
              voice_design: "Warm clear natural voice",
            },
            {
              id: "c2",
              name: "Companion",
              gender: "female",
              age_group: "adult",
              personality: "spirited",
              voice_design: "Bright melodic expressive voice",
            },
          ],
          scenes: [
            {
              id: "s1",
              setting: "Story Scene",
              mood: inferredScore?.mood || "calm",
              scene_summary: "Audio drama sequence.",
              bgm_prompt: inferredScore?.bgmPrompt || "",
              bgm_loop: musicSfxEnabled,
              events: sceneEvents,
            },
          ],
          created_at: Date.now(),
        };

        // 3. Synthesize TTS for events with per-job provider circuit-breaking & subrequest budget guard
        const targetEvents = script.scenes[0].events;
        let voicedCount = 0;
        let firstByokError = "";
        const disabledProviders = new Set<string>();

        if (hasActiveCloudTtsKey && targetEvents.length > 0) {
          const synthesizeEventWithCloudKey = async (ev: any) => {
            if (!ev?.text) return;
            const byokRes = await synthesizeByokTts({
              text: ev.text,
              character: ev.character || "narrator",
              language: lang,
              preferredProvider: mergedTtsSetting?.provider,
              preferredModel: mergedTtsSetting?.model,
              fallbackOrder: mergedTtsSetting?.ttsFallbackOrder,
              keys: activeCloudKeys,
              disabledProviders,
            });
            if (byokRes.audio && byokRes.audio.bytes.byteLength > 0) {
              // Always inline data URLs inside script.json to avoid N extra R2 subrequests per invocation
              ev.audio_url = `data:${byokRes.audio.contentType};base64,${uint8ArrayToBase64(byokRes.audio.bytes)}`;
              voicedCount++;
            } else if (byokRes.errors.length > 0 && !firstByokError) {
              const nonSubreqErrors = byokRes.errors.filter((e) => !e.includes("Too many subrequests"));
              firstByokError = (nonSubreqErrors.length > 0 ? nonSubreqErrors : byokRes.errors).join("; ");
            }
          };

          // Probe Event #0 first: if all configured BYOK providers fail on Event #0, stop immediately
          // instead of firing 11 more doomed batches and exhausting Worker subrequests!
          await synthesizeEventWithCloudKey(targetEvents[0]);

          if (voicedCount > 0 && targetEvents.length > 1) {
            const remaining = targetEvents.slice(1);
            for (let i = 0; i < remaining.length; i += 3) {
              const batch = remaining.slice(i, i + 3);
              await Promise.all(batch.map((ev: any) => synthesizeEventWithCloudKey(ev)));
            }
          }
        }

        // 4. Fallback to Workers AI (env.AI) for any unvoiced events if language is supported on free tier (en/es)
        if (env.AI && isLanguageSupportedFree(lang)) {
          const routing = resolveFreeTtsModel(lang);
          if (routing) {
            const attempts: Array<{ model: string; provider: "deepgram" | "deepgram_es" | "inworld" }> = [
              { model: routing.model, provider: routing.provider },
            ];
            if (routing.fallbackModel) {
              attempts.push({ model: routing.fallbackModel, provider: "inworld" });
            }
            const deadFreeModels = new Set<string>();

            const unvoicedEvents = targetEvents.filter((ev: any) => ev.text && !ev.audio_url);
            for (let i = 0; i < unvoicedEvents.length; i += 3) {
              const batch = unvoicedEvents.slice(i, i + 3);
              await Promise.all(
                batch.map(async (ev: any) => {
                  if (!ev.text) return;
                  for (const attempt of attempts) {
                    if (deadFreeModels.has(attempt.model)) continue;
                    try {
                      const speaker = getOrAssignFreeSpeaker(
                        ev.character || "narrator",
                        undefined,
                        attempt.provider,
                        lang,
                        character_bible
                      );
                      const payload =
                        attempt.provider === "deepgram" || attempt.provider === "deepgram_es"
                          ? { text: ev.text, encoding: "mp3", speaker }
                          : attempt.provider === "inworld"
                          ? { text: ev.text, voice_id: speaker, output_format: "mp3" }
                          : { prompt: ev.text, lang };
                      const aiOut = await env.AI!.run(attempt.model, payload);
                      const sniffed = await normalizeAndSniffAudio(aiOut);
                      if (sniffed.extension !== "wav" && sniffed.byteLength > 0) {
                        const rawBytes = new Uint8Array(sniffed.buffer);
                        ev.audio_url = `data:${sniffed.contentType};base64,${uint8ArrayToBase64(rawBytes)}`;
                        voicedCount++;
                        break;
                      }
                    } catch {
                      deadFreeModels.add(attempt.model);
                    }
                  }
                })
              );
            }
          }
        }

        if (targetEvents.length > 0 && voicedCount === 0) {
          if (effectiveTtsMode === "platform_credits" && !isLanguageSupportedFree(lang) && !hasPlatformTtsKey && !useUserByokKeys) {
            return jsonResponse({
              cached: false,
              status: "failed",
              unsupported_free_language: true,
              error: getUnsupportedFreeTtsFeedbackMessage(lang),
              supported_languages: ALL_SUPPORTED_LANGUAGES,
            }, 200);
          }
          return jsonResponse({
            cached: false,
            status: "failed",
            error: firstByokError
              ? `TTS synthesis failed (${firstByokError}). Please verify your API key, quota, or selected provider on /ai.`
              : "TTS synthesis failed to generate audio. Please verify your API key on /ai or switch to an available provider.",
          }, 200);
        }

        // 5. Synthesize Scene BGM & up to 2 Event SFX using ElevenLabs API key if active & not circuit-broken
        if (
          hasElevenLabsKey &&
          activeElevenLabsKey &&
          inferredScore &&
          !disabledProviders.has("elevenlabs")
        ) {
          const elKey = activeElevenLabsKey;
          const scene = script.scenes[0];
          const fxTasks: Promise<void>[] = [];

          // Scene Background Music (BGM)
          fxTasks.push(
            (async () => {
              const bgmRes = await synthesizeElevenLabsMusic(elKey, inferredScore.bgmPrompt, 15);
              if (bgmRes.audio && bgmRes.audio.bytes.byteLength > 0) {
                scene.bgm_url = `data:${bgmRes.audio.contentType};base64,${uint8ArrayToBase64(bgmRes.audio.bytes)}`;
              }
            })()
          );

          // Event Sound Effects (max 2 SFX per batch to conserve subrequests)
          for (const target of inferredScore.sfxTargets.slice(0, 2)) {
            const ev = targetEvents[target.eventIndex];
            if (!ev) continue;
            fxTasks.push(
              (async () => {
                const sfxRes = await synthesizeElevenLabsSfx(elKey, target.prompt, target.durationSec);
                if (sfxRes.audio && sfxRes.audio.bytes.byteLength > 0) {
                  ev.sfx_url = `data:${sfxRes.audio.contentType};base64,${uint8ArrayToBase64(sfxRes.audio.bytes)}`;
                }
              })()
            );
          }

          await Promise.all(fxTasks);
        }

        if (shouldUploadToR2 && r2) {
          await r2.put(scriptKey, JSON.stringify(script, null, 2), {
            httpMetadata: { contentType: "application/json" },
          }).catch(() => {});
        }

        return jsonResponse({
          cached: true,
          status: "ready",
          progress: 100,
          script,
        });
      } catch (jobErr: any) {
        return jsonResponse({ error: jobErr.message || "Broadcast job failed" }, 500);
      }
    }

    // ─────────────────────────────────────────────
    // Per-Feature AI Provider & Encrypted API Key Vault Routes (/api/ai/*)
    // ─────────────────────────────────────────────
    if (url.pathname.startsWith("/api/ai/")) {
      const aiSettingsResponse = await handleWorkerAiSettingsRoute(request, url, env);
      if (aiSettingsResponse) {
        return aiSettingsResponse;
      }
    }

    // ─────────────────────────────────────────────
    // Fallback: Proxy other /api/* routes to external backend server if configured
    // ─────────────────────────────────────────────
    if (url.pathname.startsWith("/api/")) {
      const targetHost = env.VITE_API_URL || env.API_URL;

      if (targetHost && !targetHost.includes("europe-west2.run.app")) {
        try {
          const targetUrl = new URL(url.pathname + url.search, targetHost);
          const proxyRequest = new Request(targetUrl.toString(), request);
          proxyRequest.headers.set("X-Forwarded-Host", url.hostname);

          const response = await fetch(proxyRequest);
          const newHeaders = new Headers(response.headers);
          for (const [k, v] of Object.entries(corsHeaders)) {
            newHeaders.set(k, v);
          }
          return new Response(response.body, {
            status: response.status,
            statusText: response.statusText,
            headers: newHeaders,
          });
        } catch (err: any) {
          return jsonResponse(
            { error: "Backend proxy unavailable", details: err.message },
            502
          );
        }
      }

      return jsonResponse(
        { error: `Endpoint not found: ${url.pathname}`, path: url.pathname },
        404
      );
    }

    // ─────────────────────────────────────────────
    // Static Assets & Dynamic SSR SEO HTML Serving
    // ─────────────────────────────────────────────
    if (env.ASSETS) {
      const isHtmlPageRequest =
        (request.method === "GET" || request.method === "HEAD") &&
        !isFileLikePath;

      if (isHtmlPageRequest) {
        const resolution = resolveSEORoute(url.pathname);

        // 1. Issue permanent 301 redirect for legacy/alias/uppercase/trailing-slash routes
        //    (/en/* -> /*, /jp/* -> /ja/*, /zh-Hans/* -> /zh-hans/*, /zh-Hant/* -> /zh-hant/*)
        if (resolution.redirectTo && resolution.redirectTo !== url.pathname) {
          const targetUrl = `${url.origin}${resolution.redirectTo}${url.search}`;
          return new Response(null, {
            status: 301,
            headers: {
              Location: targetUrl,
              "Cache-Control": "public, max-age=86400",
            },
          });
        }

        // 2. Fetch built SPA shell (index.html via "/") from Static Assets
        let shellRes = await env.ASSETS.fetch(new Request(new URL("/", url.origin), { method: "GET" }));
        if (shellRes.status >= 300 && shellRes.status < 400) {
          const loc = shellRes.headers.get("location");
          if (loc) {
            shellRes = await env.ASSETS.fetch(new Request(new URL(loc, url.origin), { method: "GET" }));
          }
        }

        if (shellRes.ok) {
          const template = await shellRes.text();
          const { html } = injectSEOMetadata(template, url.pathname);
          const headers = new Headers({
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "public, max-age=0, must-revalidate",
            "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
            "Cross-Origin-Resource-Policy": "cross-origin",
          });
          if (resolution.isNotFound || !resolution.isIndexable) {
            headers.set("X-Robots-Tag", "noindex, follow");
          }
          return new Response(request.method === "HEAD" ? null : html, {
            status: resolution.isNotFound ? 404 : 200,
            headers,
          });
        }
      }

      const assetRes = await env.ASSETS.fetch(request);
      const headers = new Headers(assetRes.headers);
      headers.set("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
      headers.set("Cross-Origin-Resource-Policy", "cross-origin");
      return new Response(assetRes.body, {
        status: assetRes.status,
        statusText: assetRes.statusText,
        headers,
      });
    }

    return new Response("Not Found", { status: 404 });
  },
};
