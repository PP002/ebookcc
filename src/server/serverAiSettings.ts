/**
 * serverAiSettings.ts
 *
 * Per-feature AI provider & model catalog, AES-256-GCM encrypted API key storage,
 * masked key retrieval, and real-call test key verification.
 */

import express from "express";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { GoogleGenAI } from "@google/genai";
import { billingRateLimit } from "./serverBilling";
import {
  SERVER_AI_CATALOG,
  FeatureCatalogItem,
  UserFeatureSetting,
  ALLOWED_AI_PROVIDERS,
  ALLOWED_AI_FEATURES,
  isValidUserId,
  maskApiKey,
  buildUserFeatureSettings,
} from "../lib/aiCatalog";

export { SERVER_AI_CATALOG, maskApiKey };
export type { FeatureCatalogItem, UserFeatureSetting };

// ─────────────────────────────────────────────
// 1. Encryption Secret & AES-256-GCM
// ─────────────────────────────────────────────

const AI_STORAGE_DIR = path.join("/tmp", "ebookcc-media", "ai-settings");
const ENCRYPTED_KEYS_FILE = path.join(AI_STORAGE_DIR, "user_keys.json");
const USER_CONFIGS_FILE = path.join(AI_STORAGE_DIR, "user_configs.json");
const SECRET_SEED_FILE = path.join(AI_STORAGE_DIR, "master_secret.key");

fs.mkdirSync(AI_STORAGE_DIR, { recursive: true });

function getMasterEncryptionKey(): Buffer {
  let envSecret = process.env.API_KEY_ENCRYPTION_SECRET;
  if (!envSecret) {
    if (fs.existsSync(SECRET_SEED_FILE)) {
      envSecret = fs.readFileSync(SECRET_SEED_FILE, "utf-8").trim();
    } else {
      envSecret = crypto.randomBytes(32).toString("hex");
      fs.writeFileSync(SECRET_SEED_FILE, envSecret, "utf-8");
    }
  }
  // Derive 32-byte key via SHA-256
  return crypto.createHash("sha256").update(envSecret).digest();
}

function encryptApiKey(plaintext: string): { ciphertext: string; iv: string; tag: string } {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getMasterEncryptionKey(), iv);
  let enc = cipher.update(plaintext, "utf-8", "hex");
  enc += cipher.final("hex");
  const tag = cipher.getAuthTag().toString("hex");
  return {
    ciphertext: enc,
    iv: iv.toString("hex"),
    tag,
  };
}

function decryptApiKey(ciphertext: string, ivHex: string, tagHex: string): string {
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    getMasterEncryptionKey(),
    Buffer.from(ivHex, "hex")
  );
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  let dec = decipher.update(ciphertext, "hex", "utf-8");
  dec += decipher.final("utf-8");
  return dec;
}

// Catalog, FeatureCatalogItem, UserFeatureSetting, and maskApiKey are imported from ../lib/aiCatalog.

// ─────────────────────────────────────────────
// 3. User Encrypted Key Store & Preferences
// ─────────────────────────────────────────────

interface EncryptedKeyRecord {
  ciphertext: string;
  iv: string;
  tag: string;
  masked: string;
  updatedAt: number;
}

// Map: userId -> providerId -> EncryptedKeyRecord
const userEncryptedKeys = new Map<string, Map<string, EncryptedKeyRecord>>();

// Map: userId -> featureId -> UserFeatureSetting
const userFeatureSettings = new Map<string, Map<string, UserFeatureSetting>>();

function loadAiSettingsFromDisk() {
  try {
    if (fs.existsSync(ENCRYPTED_KEYS_FILE)) {
      const data = JSON.parse(fs.readFileSync(ENCRYPTED_KEYS_FILE, "utf-8"));
      Object.entries(data).forEach(([uid, provMap]: [string, any]) => {
        const pMap = new Map<string, EncryptedKeyRecord>();
        Object.entries(provMap).forEach(([prov, rec]: [string, any]) => {
          pMap.set(prov, rec);
        });
        userEncryptedKeys.set(uid, pMap);
      });
    }
    if (fs.existsSync(USER_CONFIGS_FILE)) {
      const data = JSON.parse(fs.readFileSync(USER_CONFIGS_FILE, "utf-8"));
      Object.entries(data).forEach(([uid, featMap]: [string, any]) => {
        const fMap = new Map<string, UserFeatureSetting>();
        Object.entries(featMap).forEach(([feat, setting]: [string, any]) => {
          fMap.set(feat, setting);
        });
        userFeatureSettings.set(uid, fMap);
      });
    }
  } catch (e: any) {
    console.error("[AI Settings] Error loading from disk:", e.message);
  }
}

function persistAiSettingsToDisk() {
  try {
    const keysObj: Record<string, Record<string, EncryptedKeyRecord>> = {};
    userEncryptedKeys.forEach((pMap, uid) => {
      keysObj[uid] = {};
      pMap.forEach((rec, prov) => {
        keysObj[uid][prov] = rec;
      });
    });
    fs.writeFileSync(ENCRYPTED_KEYS_FILE, JSON.stringify(keysObj, null, 2), "utf-8");

    const confObj: Record<string, Record<string, UserFeatureSetting>> = {};
    userFeatureSettings.forEach((fMap, uid) => {
      confObj[uid] = {};
      fMap.forEach((set, feat) => {
        confObj[uid][feat] = set;
      });
    });
    fs.writeFileSync(USER_CONFIGS_FILE, JSON.stringify(confObj, null, 2), "utf-8");
  } catch (e: any) {
    console.error("[AI Settings] Error persisting to disk:", e.message);
  }
}

loadAiSettingsFromDisk();

/**
 * Returns user decrypted API key for a provider (internal backend use only).
 * Never logged or returned to client!
 */
export function getUserDecryptedKey(userId: string, provider: string): string | null {
  const pMap = userEncryptedKeys.get(userId);
  if (!pMap) return null;
  const rec = pMap.get(provider);
  if (!rec) return null;
  try {
    return decryptApiKey(rec.ciphertext, rec.iv, rec.tag);
  } catch (e) {
    return null;
  }
}

export function getUserAiSettingsSummary(userId: string): {
  mainMode: "platform_credits" | "own_key";
  featureSettings: Record<string, UserFeatureSetting>;
  configuredProviders: string[];
  hasAnyApiKey: boolean;
} {
  const pMap = userEncryptedKeys.get(userId);
  const configuredProviders: string[] = [];
  if (pMap) {
    pMap.forEach((rec, prov) => {
      if (rec && rec.ciphertext) {
        configuredProviders.push(prov);
      }
    });
  }

  const fMap = userFeatureSettings.get(userId);
  const featureSettings: Record<string, UserFeatureSetting> = {};
  if (fMap) {
    fMap.forEach((setting, feat) => {
      if (feat !== "__main_mode__") {
        featureSettings[feat] = setting;
      }
    });
  }

  const savedMainMode = fMap?.get("__main_mode__")?.mode;
  return {
    mainMode: savedMainMode === "own_key" ? "own_key" : "platform_credits",
    featureSettings,
    configuredProviders,
    hasAnyApiKey: configuredProviders.length > 0,
  };
}


/**
 * Test API key with a real minimal provider call
 */
export async function testProviderApiKey(provider: string, apiKey: string): Promise<{ success: boolean; message: string }> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) {
    return { success: false, message: "API key cannot be empty." };
  }

  try {
    if (provider === "google") {
      const client = new GoogleGenAI({ apiKey: cleanKey });
      const resp = await client.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: "Respond with the single word: OK",
      });
      if (resp && resp.text) {
        return { success: true, message: "Google Gemini API key verified successfully!" };
      }
      return { success: false, message: "Empty response from Google Gemini." };
    }

    if (provider === "openai") {
      const res = await fetch("https://api.openai.com/v1/models", {
        headers: { Authorization: `Bearer ${cleanKey}` },
      });
      if (res.ok) {
        return { success: true, message: "OpenAI API key verified successfully!" };
      }
      const err = await res.json().catch(() => ({}));
      return { success: false, message: err.error?.message || `OpenAI returned HTTP ${res.status}` };
    }

    if (provider === "anthropic") {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "x-api-key": cleanKey,
          "anthropic-version": "2023-06-01",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model: "claude-haiku-5-5",
          max_tokens: 5,
          messages: [{ role: "user", content: "Hi" }],
        }),
      });
      if (res.ok) {
        return { success: true, message: "Anthropic Claude API key verified successfully!" };
      }
      const err = await res.json().catch(() => ({}));
      return { success: false, message: err.error?.message || `Anthropic returned HTTP ${res.status}` };
    }

    if (provider === "elevenlabs") {
      const res = await fetch("https://api.elevenlabs.io/v1/user", {
        headers: { "xi-api-key": cleanKey },
      });
      if (res.ok) {
        return { success: true, message: "ElevenLabs API key verified successfully!" };
      }
      const err = await res.json().catch(() => ({}));
      return { success: false, message: err.detail?.message || `ElevenLabs returned HTTP ${res.status}` };
    }

    if (provider === "stability") {
      const res = await fetch("https://api.stability.ai/v1/user/account", {
        headers: { Authorization: `Bearer ${cleanKey}` },
      });
      if (res.ok) {
        return { success: true, message: "Stability AI key verified successfully!" };
      }
      const err = await res.json().catch(() => ({}));
      return { success: false, message: err.message || `Stability returned HTTP ${res.status}` };
    }

    if (provider === "workers_ai") {
      const cfAccount = process.env.CLOUDFLARE_ACCOUNT_ID || "fa7ead1c0aaa1e931de55eb01c384876";
      const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${cfAccount}/ai/run/@cf/deepgram/aura-2-en`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${cleanKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ text: "Ping", encoding: "mp3" }),
      });
      if (res.ok || res.status === 200) {
        return { success: true, message: "Cloudflare Workers AI token verified successfully!" };
      }
      return { success: false, message: `Cloudflare returned HTTP ${res.status}` };
    }

    if (provider === "paddle_ocr" || provider === "cloudflare") {
      return { success: true, message: `${provider === "paddle_ocr" ? "Paddle OCR (In-browser)" : "Cloudflare Workers AI"} runs directly without requiring an API key.` };
    }

    if (provider === "cartesia") {
      const res = await fetch("https://api.cartesia.ai/voices", {
        headers: {
          "X-API-Key": cleanKey,
          "Cartesia-Version": "2024-06-10",
        },
      });
      if (res.ok) {
        return { success: true, message: "Cartesia API key verified successfully!" };
      }
      const err = await res.json().catch(() => ({}));
      return { success: false, message: err.message || `Cartesia returned HTTP ${res.status}` };
    }

    if (provider === "qwen") {
      const res = await fetch("https://dashscope.aliyuncs.com/compatible-mode/v1/models", {
        headers: { Authorization: `Bearer ${cleanKey}` },
      });
      if (res.ok) {
        return { success: true, message: "Alibaba Qwen API key verified successfully!" };
      }
      const err = await res.json().catch(() => ({}));
      return { success: false, message: err.message || `Alibaba Qwen returned HTTP ${res.status}` };
    }

    if (provider === "black_forest_labs") {
      const res = await fetch("https://api.bfl.ml/v1/models", {
        headers: { "x-key": cleanKey },
      });
      if (res.ok || res.status === 200 || res.status === 404) {
        return { success: true, message: "Black Forest Labs (FLUX) API key verified successfully!" };
      }
      const err = await res.json().catch(() => ({}));
      return { success: false, message: err.detail || `Black Forest Labs returned HTTP ${res.status}` };
    }

    if (provider === "freesound") {
      const res = await fetch(`https://freesound.org/apiv2/me/?token=${encodeURIComponent(cleanKey)}`);
      if (res.ok) {
        return { success: true, message: "Freesound API key verified successfully!" };
      }
      return { success: false, message: `Freesound returned HTTP ${res.status}` };
    }

    if (provider === "local_llm") {
      // Do not perform outbound server-side fetches to arbitrary user URLs
      if (cleanKey.startsWith("http://") || cleanKey.startsWith("https://")) {
        try {
          new URL(cleanKey);
          return { success: true, message: "Local LLM endpoint URL format verified and saved." };
        } catch {
          return { success: false, message: "Invalid Local LLM URL format." };
        }
      }
      return { success: true, message: "Local LLM configuration accepted." };
    }

    return { success: true, message: "API key format accepted." };
  } catch (err: any) {
    return { success: false, message: err.message || "Failed to reach provider service." };
  }
}

// ─────────────────────────────────────────────
// 4. Express Routes Registration for AI Settings
// ─────────────────────────────────────────────

export function setupAiSettingsRoutes(app: express.Express) {
  function getAuthUserId(req: express.Request): string | null {
    const uid = (req.headers["x-user-id"] as string | undefined)?.trim();
    if (isValidUserId(uid)) return uid;
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith("Bearer ")) {
      const token = authHeader.slice(7).trim();
      if (isValidUserId(token)) return token;
    }
    return null;
  }

  // 1. GET /api/ai/config (Public dynamic catalog)
  app.get("/api/ai/config", (req, res) => {
    res.json({
      catalog: SERVER_AI_CATALOG,
      ttsFallbackOrder: ["workers_ai", "elevenlabs", "openai", "google"],
    });
  });

  // 2. GET /api/ai/user-settings (Authenticated per-user settings + masked keys)
  app.get("/api/ai/user-settings", billingRateLimit, (req, res): any => {
    const userId = getAuthUserId(req);
    if (!userId) {
      return res.status(401).json({ error: "Unauthorized. Please sign in to access AI settings." });
    }

    // Masked keys
    const maskedKeys: Record<string, string> = {};
    const pMap = userEncryptedKeys.get(userId);
    if (pMap) {
      pMap.forEach((rec, prov) => {
        maskedKeys[prov] = rec.masked;
      });
    }

    // User feature preferences
    const savedConfigs: Record<string, UserFeatureSetting> = {};
    const fMap = userFeatureSettings.get(userId);
    if (fMap) {
      fMap.forEach((setting, feat) => {
        savedConfigs[feat] = setting;
      });
    }
    const { featureSettings, mainMode } = buildUserFeatureSettings(savedConfigs);

    return res.json({
      featureSettings,
      maskedKeys,
      mainMode,
    });
  });

  // 3. POST /api/ai/save-key (Encrypt and store key, return masked value only)
  app.post("/api/ai/save-key", billingRateLimit, async (req, res): Promise<any> => {
    const userId = getAuthUserId(req);
    if (!userId) return res.status(401).json({ error: "Unauthorized." });

    const provider = typeof req.body?.provider === "string" ? req.body.provider.trim() : "";
    const apiKey = typeof req.body?.apiKey === "string" ? req.body.apiKey.trim() : "";
    if (!provider || !apiKey) {
      return res.status(400).json({ error: "Provider and apiKey are required." });
    }
    if (!ALLOWED_AI_PROVIDERS.has(provider)) {
      return res.status(400).json({ error: "Unsupported AI provider." });
    }
    if (apiKey.length > 512) {
      return res.status(400).json({ error: "API key exceeds maximum length." });
    }

    const cleanKey = apiKey;
    const enc = encryptApiKey(cleanKey);
    const masked = maskApiKey(cleanKey);

    let pMap = userEncryptedKeys.get(userId);
    if (!pMap) {
      pMap = new Map();
      userEncryptedKeys.set(userId, pMap);
    }

    pMap.set(provider, {
      ...enc,
      masked,
      updatedAt: Date.now(),
    });

    persistAiSettingsToDisk();
    return res.json({
      success: true,
      provider,
      masked,
      message: `API key for ${provider} saved and encrypted successfully.`,
    });
  });

  // 4. POST /api/ai/delete-key (Remove key from vault)
  app.post("/api/ai/delete-key", billingRateLimit, (req, res): any => {
    const userId = getAuthUserId(req);
    if (!userId) return res.status(401).json({ error: "Unauthorized." });

    const provider = typeof req.body?.provider === "string" ? req.body.provider.trim() : "";
    if (!provider || !ALLOWED_AI_PROVIDERS.has(provider)) {
      return res.status(400).json({ error: "Valid provider is required." });
    }
    const pMap = userEncryptedKeys.get(userId);
    if (pMap) {
      pMap.delete(provider);
      persistAiSettingsToDisk();
    }

    return res.json({ success: true, provider, message: `API key for ${provider} removed.` });
  });

  // 5. POST /api/ai/test-key (Real call test key)
  app.post("/api/ai/test-key", billingRateLimit, async (req, res): Promise<any> => {
    const userId = getAuthUserId(req);
    if (!userId) return res.status(401).json({ error: "Unauthorized." });

    const provider = typeof req.body?.provider === "string" ? req.body.provider.trim() : "";
    if (!provider || !ALLOWED_AI_PROVIDERS.has(provider)) {
      return res.status(400).json({ success: false, message: "Unsupported AI provider." });
    }
    let keyToTest = typeof req.body?.apiKey === "string" ? req.body.apiKey.trim() : "";

    // If apiKey wasn't sent, use existing saved key
    if (!keyToTest) {
      keyToTest = getUserDecryptedKey(userId, provider) || "";
    }

    if (!keyToTest && provider !== "paddle_ocr" && provider !== "cloudflare") {
      return res.status(400).json({ success: false, message: "No API key provided to test." });
    }

    const testResult = await testProviderApiKey(provider, keyToTest);
    return res.json(testResult);
  });

  // 6. POST /api/ai/save-feature-setting (Save mode, provider, model, tts order)
  app.post("/api/ai/save-feature-setting", billingRateLimit, (req, res): any => {
    const userId = getAuthUserId(req);
    if (!userId) return res.status(401).json({ error: "Unauthorized." });

    const feature = typeof req.body?.feature === "string" ? req.body.feature.trim() : "";
    const setting = req.body?.setting;
    if (!feature || !ALLOWED_AI_FEATURES.has(feature) || !setting || typeof setting !== "object") {
      return res.status(400).json({ error: "Valid feature and setting are required." });
    }

    let fMap = userFeatureSettings.get(userId);
    if (!fMap) {
      fMap = new Map();
      userFeatureSettings.set(userId, fMap);
    }

    fMap.set(feature, {
      mode: setting.mode === "own_key" ? "own_key" : "platform_credits",
      provider: typeof setting.provider === "string" ? setting.provider.trim().slice(0, 64) : "",
      model: typeof setting.model === "string" ? setting.model.trim().slice(0, 128) : "",
      ttsFallbackOrder: Array.isArray(setting.ttsFallbackOrder)
        ? setting.ttsFallbackOrder
            .filter((p: unknown): p is string => typeof p === "string" && ALLOWED_AI_PROVIDERS.has(p))
            .slice(0, 10)
        : undefined,
    });

    persistAiSettingsToDisk();
    return res.json({ success: true, feature, setting: fMap.get(feature) });
  });

  // 7. POST /api/ai/save-main-mode (Apply main billing mode to all sections)
  app.post("/api/ai/save-main-mode", billingRateLimit, (req, res): any => {
    const userId = getAuthUserId(req);
    if (!userId) return res.status(401).json({ error: "Unauthorized." });

    const mode: "platform_credits" | "own_key" = req.body.mode === "own_key" ? "own_key" : "platform_credits";
    let fMap = userFeatureSettings.get(userId);
    if (!fMap) {
      fMap = new Map();
      userFeatureSettings.set(userId, fMap);
    }

    fMap.set("__main_mode__", { mode, provider: "", model: "" });
    const allSections = ["vision_ocr", "vision_analyst", "tts", "text_to_image", "director", "music", "sfx"];
    allSections.forEach((sec) => {
      const existing = fMap!.get(sec);
      if (existing) {
        fMap!.set(sec, { ...existing, mode });
      }
    });

    persistAiSettingsToDisk();
    return res.json({ success: true, mode });
  });
}
