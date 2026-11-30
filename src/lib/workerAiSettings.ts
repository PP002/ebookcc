/**
 * workerAiSettings.ts
 *
 * Cloudflare Worker implementation of the Per-Feature AI Provider & Encrypted API Key Vault routes:
 * - GET  /api/ai/config
 * - GET  /api/ai/user-settings
 * - POST /api/ai/save-key
 * - POST /api/ai/delete-key
 * - POST /api/ai/test-key
 * - POST /api/ai/save-feature-setting
 * - POST /api/ai/save-main-mode
 *
 * Uses Web Crypto API (AES-256-GCM) with persistent storage in Cloudflare KV (ebookcckv / CACHE)
 * and automatic R2 fallback (MEDIA_BUCKET / MEDIA).
 */

import {
  SERVER_AI_CATALOG,
  ALLOWED_AI_PROVIDERS,
  ALLOWED_AI_FEATURES,
  UserFeatureSetting,
  isValidUserId,
  maskApiKey,
  buildUserFeatureSettings,
} from "./aiCatalog";

export interface WorkerAiEnv {
  ebookcckv?: {
    get(key: string, options?: any): Promise<string | null>;
    put(key: string, value: string, options?: any): Promise<void>;
    delete(key: string): Promise<void>;
  };
  CACHE?: {
    get(key: string, options?: any): Promise<string | null>;
    put(key: string, value: string, options?: any): Promise<void>;
    delete(key: string): Promise<void>;
  };
  MEDIA?: {
    get(key: string): Promise<{ text(): Promise<string> } | null>;
    put(key: string, value: string, options?: any): Promise<any>;
  };
  MEDIA_BUCKET?: {
    get(key: string): Promise<{ text(): Promise<string> } | null>;
    put(key: string, value: string, options?: any): Promise<any>;
  };
  API_KEY_ENCRYPTION_SECRET?: string;
  CLOUDFLARE_ACCOUNT_ID?: string;
  CF_ACCOUNT_ID?: string;
  SUPABASE_URL?: string;
  VITE_SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  VITE_SUPABASE_ANON_KEY?: string;
}

interface EncryptedKeyRecord {
  ciphertext: string; // base64 (includes 16-byte GCM auth tag in Web Crypto)
  iv: string; // base64 (12 bytes)
  masked: string;
  updatedAt: number;
}

// In-memory fallback (used only if neither KV nor R2 binding is attached)
const memStore = new Map<string, string>();
let cachedMasterSeed: string | null = null;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function storeGet(env: WorkerAiEnv, key: string): Promise<string | null> {
  const kv = env.ebookcckv || env.CACHE;
  if (kv) {
    try {
      const val = await kv.get(key);
      if (val !== null) return val;
    } catch (e) {
      console.warn("[Worker AI Settings] KV get fallback:", e);
    }
  }
  const r2 = env.MEDIA_BUCKET || env.MEDIA;
  if (r2) {
    try {
      const obj = await r2.get(`ai-settings/${key}.json`);
      if (obj) return await obj.text();
    } catch (e) {
      console.warn("[Worker AI Settings] R2 get fallback:", e);
    }
  }
  return memStore.get(key) ?? null;
}

async function storePut(env: WorkerAiEnv, key: string, value: string): Promise<void> {
  let persisted = false;
  const kv = env.ebookcckv || env.CACHE;
  if (kv) {
    try {
      await kv.put(key, value);
      persisted = true;
    } catch (e) {
      console.warn("[Worker AI Settings] KV put failed, trying R2:", e);
    }
  }
  const r2 = env.MEDIA_BUCKET || env.MEDIA;
  if (r2 && !persisted) {
    try {
      await r2.put(`ai-settings/${key}.json`, value, {
        httpMetadata: { contentType: "application/json" },
      });
      persisted = true;
    } catch (e) {
      console.warn("[Worker AI Settings] R2 put failed:", e);
    }
  }
  memStore.set(key, value);
}

async function getMasterAesKey(env: WorkerAiEnv): Promise<CryptoKey> {
  let secret = env.API_KEY_ENCRYPTION_SECRET?.trim();
  if (!secret) {
    if (cachedMasterSeed) {
      secret = cachedMasterSeed;
    } else {
      const storedSeed = await storeGet(env, "_system:ai-vault-master-seed");
      if (storedSeed && storedSeed.length >= 32) {
        secret = storedSeed.trim();
      } else {
        const rand = new Uint8Array(32);
        crypto.getRandomValues(rand);
        secret = bytesToBase64(rand);
        await storePut(env, "_system:ai-vault-master-seed", secret);
      }
      cachedMasterSeed = secret;
    }
  }

  const rawHash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(secret)
  );
  return crypto.subtle.importKey("raw", rawHash, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
}

async function encryptApiKeyWebCrypto(
  env: WorkerAiEnv,
  plaintext: string
): Promise<{ ciphertext: string; iv: string }> {
  const key = await getMasterAesKey(env);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const encryptedBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(plaintext)
  );
  return {
    ciphertext: bytesToBase64(new Uint8Array(encryptedBuf)),
    iv: bytesToBase64(iv),
  };
}

async function decryptApiKeyWebCrypto(
  env: WorkerAiEnv,
  ciphertextB64: string,
  ivB64: string
): Promise<string> {
  const key = await getMasterAesKey(env);
  const iv = base64ToBytes(ivB64);
  const cipherBytes = base64ToBytes(ciphertextB64);
  const plainBuf = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: iv as BufferSource },
    key,
    cipherBytes as BufferSource
  );
  return new TextDecoder().decode(plainBuf);
}

async function loadUserKeys(
  env: WorkerAiEnv,
  userId: string
): Promise<Record<string, EncryptedKeyRecord>> {
  const raw = await storeGet(env, `ai-vault:keys:${userId}`);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

async function saveUserKeys(
  env: WorkerAiEnv,
  userId: string,
  keys: Record<string, EncryptedKeyRecord>
): Promise<void> {
  await storePut(env, `ai-vault:keys:${userId}`, JSON.stringify(keys));
}

async function loadUserConfigs(
  env: WorkerAiEnv,
  userId: string
): Promise<Record<string, UserFeatureSetting>> {
  const raw = await storeGet(env, `ai-vault:configs:${userId}`);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

async function saveUserConfigs(
  env: WorkerAiEnv,
  userId: string,
  configs: Record<string, UserFeatureSetting>
): Promise<void> {
  await storePut(env, `ai-vault:configs:${userId}`, JSON.stringify(configs));
}

/**
 * Retrieve a user's decrypted API key for internal server-side provider calls only.
 * Never log or expose this value in HTTP responses.
 */
export async function getWorkerUserDecryptedKey(
  env: WorkerAiEnv,
  userId: string,
  provider: string
): Promise<string | null> {
  if (!isValidUserId(userId) || !ALLOWED_AI_PROVIDERS.has(provider)) return null;
  const keys = await loadUserKeys(env, userId);
  const rec = keys[provider];
  if (!rec || !rec.ciphertext || !rec.iv) return null;
  try {
    return await decryptApiKeyWebCrypto(env, rec.ciphertext, rec.iv);
  } catch {
    return null;
  }
}

export interface WorkerUserAiSnapshot {
  keys: {
    elevenlabs: string | null;
    cartesia: string | null;
    openai: string | null;
    google: string | null;
    anthropic: string | null;
    qwen: string | null;
  };
  featureSettings: Record<string, UserFeatureSetting>;
  mainMode: "platform_credits" | "own_key";
}

/**
 * Loads a user's decrypted BYOK keys and saved AI feature settings for internal
 * server-side Worker execution (never logged or returned to clients).
 */
export async function getWorkerUserAiSnapshot(
  env: WorkerAiEnv,
  userId: string | null
): Promise<WorkerUserAiSnapshot> {
  const emptyKeys = {
    elevenlabs: null,
    cartesia: null,
    openai: null,
    google: null,
    anthropic: null,
    qwen: null,
  };
  if (!userId || !isValidUserId(userId)) {
    const built = buildUserFeatureSettings({});
    return { keys: emptyKeys, featureSettings: built.featureSettings, mainMode: built.mainMode };
  }

  const [rawKeys, savedConfigs] = await Promise.all([
    loadUserKeys(env, userId),
    loadUserConfigs(env, userId),
  ]);

  const decryptOne = async (prov: string): Promise<string | null> => {
    const rec = rawKeys[prov];
    if (!rec || !rec.ciphertext || !rec.iv) return null;
    try {
      return await decryptApiKeyWebCrypto(env, rec.ciphertext, rec.iv);
    } catch {
      return null;
    }
  };

  const [elevenlabs, cartesia, openai, google, anthropic, qwen] = await Promise.all([
    decryptOne("elevenlabs"),
    decryptOne("cartesia"),
    decryptOne("openai"),
    decryptOne("google"),
    decryptOne("anthropic"),
    decryptOne("qwen"),
  ]);

  const built = buildUserFeatureSettings(savedConfigs);
  return {
    keys: { elevenlabs, cartesia, openai, google, anthropic, qwen },
    featureSettings: built.featureSettings,
    mainMode: built.mainMode,
  };
}

/**
 * Resolve authenticated userId from Bearer token (verified with Supabase when configured),
 * x-user-id header, or optional validated fallback body user_id.
 */
export async function resolveWorkerUserIdFromRequest(
  request: Request,
  env: WorkerAiEnv,
  fallbackUserId?: unknown
): Promise<string | null> {
  const authUid = await resolveAuthenticatedUserId(request, env);
  if (authUid) return authUid;
  if (typeof fallbackUserId === "string" && isValidUserId(fallbackUserId.trim())) {
    return fallbackUserId.trim();
  }
  return null;
}

/**
 * Resolve authenticated userId from Bearer token (verified with Supabase when configured)
 * or validated x-user-id header.
 */
async function resolveAuthenticatedUserId(
  request: Request,
  env: WorkerAiEnv
): Promise<string | null> {
  const authHeader = request.headers.get("authorization");
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const token = authHeader.slice(7).trim();
    const supabaseUrl = env.SUPABASE_URL || env.VITE_SUPABASE_URL;
    const supabaseAnonKey = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY;
    if (token && supabaseUrl && supabaseAnonKey) {
      try {
        const res = await fetch(`${supabaseUrl.replace(/\/$/, "")}/auth/v1/user`, {
          headers: {
            Authorization: `Bearer ${token}`,
            apikey: supabaseAnonKey,
          },
        });
        if (res.ok) {
          const userData: any = await res.json();
          if (isValidUserId(userData?.id)) {
            return userData.id;
          }
        }
      } catch {
        // Fall through to header validation
      }
    }
  }

  const uid = request.headers.get("x-user-id")?.trim();
  if (isValidUserId(uid)) {
    return uid;
  }
  return null;
}

function buildSafeCorsHeaders(request: Request, url: URL, isPublicRoute: boolean): Record<string, string> {
  const origin = request.headers.get("origin");
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, x-user-id, X-Requested-With, Accept, Origin",
    "Content-Type": "application/json",
    "Cache-Control": "no-cache, no-store, must-revalidate",
    Pragma: "no-cache",
    Expires: "0",
  };

  if (isPublicRoute) {
    headers["Access-Control-Allow-Origin"] = "*";
  } else if (origin) {
    try {
      const originUrl = new URL(origin);
      const isSameOrigin = originUrl.origin === url.origin;
      const isTrustedAppOrigin =
        originUrl.hostname === "ebookcc.com" ||
        originUrl.hostname === "www.ebookcc.com" ||
        originUrl.hostname.endsWith(".run.app") ||
        originUrl.hostname === "localhost" ||
        originUrl.hostname === "127.0.0.1";
      if (isSameOrigin || isTrustedAppOrigin) {
        headers["Access-Control-Allow-Origin"] = origin;
        headers["Vary"] = "Origin";
      }
    } catch {
      // Ignore malformed Origin header
    }
  }

  return headers;
}

function workerJson(
  data: any,
  status: number,
  request: Request,
  url: URL,
  isPublicRoute = false
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: buildSafeCorsHeaders(request, url, isPublicRoute),
  });
}

/**
 * Test provider API key against strictly allowlisted official HTTPS endpoints.
 */
async function testProviderApiKeyWorker(
  env: WorkerAiEnv,
  provider: string,
  apiKey: string
): Promise<{ success: boolean; message: string }> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) {
    return { success: false, message: "API key cannot be empty." };
  }

  try {
    if (provider === "paddle_ocr" || provider === "cloudflare") {
      return {
        success: true,
        message: `${
          provider === "paddle_ocr" ? "Paddle OCR (In-browser)" : "Cloudflare Workers AI"
        } runs directly without requiring an API key.`,
      };
    }

    if (provider === "google") {
      const res = await fetch(
        "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1",
        {
          headers: { "x-goog-api-key": cleanKey },
        }
      );
      if (res.ok) {
        return { success: true, message: "Google Gemini API key verified successfully!" };
      }
      const err: any = await res.json().catch(() => ({}));
      return {
        success: false,
        message: err?.error?.message || `Google Gemini returned HTTP ${res.status}`,
      };
    }

    if (provider === "openai") {
      const res = await fetch("https://api.openai.com/v1/models", {
        headers: { Authorization: `Bearer ${cleanKey}` },
      });
      if (res.ok) {
        return { success: true, message: "OpenAI API key verified successfully!" };
      }
      const err: any = await res.json().catch(() => ({}));
      return {
        success: false,
        message: err?.error?.message || `OpenAI returned HTTP ${res.status}`,
      };
    }

    if (provider === "anthropic") {
      const res = await fetch("https://api.anthropic.com/v1/models", {
        headers: {
          "x-api-key": cleanKey,
          "anthropic-version": "2023-06-01",
        },
      });
      if (res.ok) {
        return { success: true, message: "Anthropic Claude API key verified successfully!" };
      }
      const err: any = await res.json().catch(() => ({}));
      return {
        success: false,
        message: err?.error?.message || `Anthropic returned HTTP ${res.status}`,
      };
    }

    if (provider === "elevenlabs") {
      const res = await fetch("https://api.elevenlabs.io/v1/user", {
        headers: { "xi-api-key": cleanKey },
      });
      if (res.ok) {
        return { success: true, message: "ElevenLabs API key verified successfully!" };
      }
      const err: any = await res.json().catch(() => ({}));
      return {
        success: false,
        message: err?.detail?.message || `ElevenLabs returned HTTP ${res.status}`,
      };
    }

    if (provider === "stability") {
      const res = await fetch("https://api.stability.ai/v1/user/account", {
        headers: { Authorization: `Bearer ${cleanKey}` },
      });
      if (res.ok) {
        return { success: true, message: "Stability AI key verified successfully!" };
      }
      const err: any = await res.json().catch(() => ({}));
      return {
        success: false,
        message: err?.message || `Stability returned HTTP ${res.status}`,
      };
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
      const err: any = await res.json().catch(() => ({}));
      return {
        success: false,
        message: err?.message || `Cartesia returned HTTP ${res.status}`,
      };
    }

    if (provider === "qwen") {
      const res = await fetch(
        "https://dashscope.aliyuncs.com/compatible-mode/v1/models",
        {
          headers: { Authorization: `Bearer ${cleanKey}` },
        }
      );
      if (res.ok) {
        return { success: true, message: "Alibaba Qwen API key verified successfully!" };
      }
      const err: any = await res.json().catch(() => ({}));
      return {
        success: false,
        message: err?.message || `Alibaba Qwen returned HTTP ${res.status}`,
      };
    }

    if (provider === "black_forest_labs") {
      const res = await fetch("https://api.bfl.ml/v1/models", {
        headers: { "x-key": cleanKey },
      });
      if (res.ok || res.status === 404) {
        return {
          success: true,
          message: "Black Forest Labs (FLUX) API key verified successfully!",
        };
      }
      const err: any = await res.json().catch(() => ({}));
      return {
        success: false,
        message: err?.detail || `Black Forest Labs returned HTTP ${res.status}`,
      };
    }

    if (provider === "freesound") {
      const res = await fetch(
        `https://freesound.org/apiv2/me/?token=${encodeURIComponent(cleanKey)}`
      );
      if (res.ok) {
        return { success: true, message: "Freesound API key verified successfully!" };
      }
      return { success: false, message: `Freesound returned HTTP ${res.status}` };
    }

    if (provider === "workers_ai") {
      const cfAccount = env.CLOUDFLARE_ACCOUNT_ID || env.CF_ACCOUNT_ID;
      if (!cfAccount) {
        return { success: true, message: "Cloudflare Workers AI token saved." };
      }
      const res = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cfAccount)}/ai/models/search?per_page=1`,
        {
          headers: { Authorization: `Bearer ${cleanKey}` },
        }
      );
      if (res.ok) {
        return {
          success: true,
          message: "Cloudflare Workers AI token verified successfully!",
        };
      }
      return { success: false, message: `Cloudflare returned HTTP ${res.status}` };
    }

    if (provider === "local_llm") {
      // Do not perform outbound server-side fetches to arbitrary user URLs (SSRF prevention)
      if (cleanKey.startsWith("http://") || cleanKey.startsWith("https://")) {
        try {
          new URL(cleanKey);
          return {
            success: true,
            message: "Local LLM endpoint URL format verified and saved.",
          };
        } catch {
          return { success: false, message: "Invalid Local LLM URL format." };
        }
      }
      return { success: true, message: "Local LLM configuration accepted." };
    }

    return { success: true, message: "API key format accepted." };
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to reach provider service.",
    };
  }
}

/**
 * Handles all /api/ai/* settings and encrypted key vault routes on Cloudflare Workers.
 * Returns null if the pathname does not match any settings route.
 */
export async function handleWorkerAiSettingsRoute(
  request: Request,
  url: URL,
  env: WorkerAiEnv
): Promise<Response | null> {
  const path = url.pathname;

  // 1. GET /api/ai/config (Public dynamic catalog)
  if (path === "/api/ai/config" && request.method === "GET") {
    return workerJson(
      {
        catalog: SERVER_AI_CATALOG,
        ttsFallbackOrder: ["workers_ai", "elevenlabs", "openai", "google"],
      },
      200,
      request,
      url,
      true
    );
  }

  // 2. GET /api/ai/user-settings (Authenticated per-user settings + masked keys)
  if (path === "/api/ai/user-settings" && request.method === "GET") {
    const userId = await resolveAuthenticatedUserId(request, env);
    if (!userId) {
      return workerJson(
        { error: "Unauthorized. Please sign in to access AI settings." },
        401,
        request,
        url
      );
    }

    const [keys, savedConfigs] = await Promise.all([
      loadUserKeys(env, userId),
      loadUserConfigs(env, userId),
    ]);

    const maskedKeys: Record<string, string> = {};
    for (const [prov, rec] of Object.entries(keys)) {
      if (rec?.masked) {
        maskedKeys[prov] = rec.masked;
      }
    }

    const { featureSettings, mainMode } = buildUserFeatureSettings(savedConfigs);
    return workerJson(
      {
        featureSettings,
        maskedKeys,
        mainMode,
      },
      200,
      request,
      url
    );
  }

  // 3. POST /api/ai/save-key (Encrypt and store key, return masked value only)
  if (path === "/api/ai/save-key" && request.method === "POST") {
    const userId = await resolveAuthenticatedUserId(request, env);
    if (!userId) {
      return workerJson({ error: "Unauthorized." }, 401, request, url);
    }

    let body: any;
    try {
      body = await request.json();
    } catch {
      return workerJson({ error: "Invalid JSON body." }, 400, request, url);
    }

    const provider = typeof body?.provider === "string" ? body.provider.trim() : "";
    const rawKey = typeof body?.apiKey === "string" ? body.apiKey.trim() : "";

    if (!provider || !rawKey) {
      return workerJson(
        { error: "Provider and apiKey are required." },
        400,
        request,
        url
      );
    }
    if (!ALLOWED_AI_PROVIDERS.has(provider)) {
      return workerJson({ error: "Unsupported AI provider." }, 400, request, url);
    }
    if (rawKey.length > 512) {
      return workerJson({ error: "API key exceeds maximum length." }, 400, request, url);
    }

    const enc = await encryptApiKeyWebCrypto(env, rawKey);
    const masked = maskApiKey(rawKey);
    const keys = await loadUserKeys(env, userId);

    keys[provider] = {
      ciphertext: enc.ciphertext,
      iv: enc.iv,
      masked,
      updatedAt: Date.now(),
    };

    await saveUserKeys(env, userId, keys);
    return workerJson(
      {
        success: true,
        provider,
        masked,
        message: `API key for ${provider} saved and encrypted successfully.`,
      },
      200,
      request,
      url
    );
  }

  // 4. POST /api/ai/delete-key (Remove key from vault)
  if (path === "/api/ai/delete-key" && request.method === "POST") {
    const userId = await resolveAuthenticatedUserId(request, env);
    if (!userId) {
      return workerJson({ error: "Unauthorized." }, 401, request, url);
    }

    let body: any;
    try {
      body = await request.json();
    } catch {
      return workerJson({ error: "Invalid JSON body." }, 400, request, url);
    }

    const provider = typeof body?.provider === "string" ? body.provider.trim() : "";
    if (!provider || !ALLOWED_AI_PROVIDERS.has(provider)) {
      return workerJson({ error: "Valid provider is required." }, 400, request, url);
    }

    const keys = await loadUserKeys(env, userId);
    if (keys[provider]) {
      delete keys[provider];
      await saveUserKeys(env, userId, keys);
    }

    return workerJson(
      { success: true, provider, message: `API key for ${provider} removed.` },
      200,
      request,
      url
    );
  }

  // 5. POST /api/ai/test-key (Verify provided or stored encrypted key)
  if (path === "/api/ai/test-key" && request.method === "POST") {
    const userId = await resolveAuthenticatedUserId(request, env);
    if (!userId) {
      return workerJson({ error: "Unauthorized." }, 401, request, url);
    }

    let body: any;
    try {
      body = await request.json();
    } catch {
      return workerJson({ error: "Invalid JSON body." }, 400, request, url);
    }

    const provider = typeof body?.provider === "string" ? body.provider.trim() : "";
    if (!provider || !ALLOWED_AI_PROVIDERS.has(provider)) {
      return workerJson(
        { success: false, message: "Unsupported AI provider." },
        400,
        request,
        url
      );
    }

    let keyToTest = typeof body?.apiKey === "string" ? body.apiKey.trim() : "";
    if (!keyToTest) {
      keyToTest = (await getWorkerUserDecryptedKey(env, userId, provider)) || "";
    }

    if (!keyToTest && provider !== "paddle_ocr" && provider !== "cloudflare") {
      return workerJson(
        { success: false, message: "No API key provided to test." },
        400,
        request,
        url
      );
    }

    const testResult = await testProviderApiKeyWorker(env, provider, keyToTest);
    return workerJson(testResult, 200, request, url);
  }

  // 6. POST /api/ai/save-feature-setting (Save mode, provider, model, tts order)
  if (path === "/api/ai/save-feature-setting" && request.method === "POST") {
    const userId = await resolveAuthenticatedUserId(request, env);
    if (!userId) {
      return workerJson({ error: "Unauthorized." }, 401, request, url);
    }

    let body: any;
    try {
      body = await request.json();
    } catch {
      return workerJson({ error: "Invalid JSON body." }, 400, request, url);
    }

    const feature = typeof body?.feature === "string" ? body.feature.trim() : "";
    const setting = body?.setting;
    if (!feature || !ALLOWED_AI_FEATURES.has(feature) || !setting || typeof setting !== "object") {
      return workerJson(
        { error: "Valid feature and setting are required." },
        400,
        request,
        url
      );
    }

    const sanitizedSetting: UserFeatureSetting = {
      mode: setting.mode === "own_key" ? "own_key" : "platform_credits",
      provider: typeof setting.provider === "string" ? setting.provider.trim().slice(0, 64) : "",
      model: typeof setting.model === "string" ? setting.model.trim().slice(0, 128) : "",
      ttsFallbackOrder: Array.isArray(setting.ttsFallbackOrder)
        ? setting.ttsFallbackOrder
            .filter((p: unknown): p is string => typeof p === "string" && ALLOWED_AI_PROVIDERS.has(p))
            .slice(0, 10)
        : undefined,
    };

    const configs = await loadUserConfigs(env, userId);
    configs[feature] = sanitizedSetting;
    await saveUserConfigs(env, userId, configs);

    return workerJson(
      { success: true, feature, setting: sanitizedSetting },
      200,
      request,
      url
    );
  }

  // 7. POST /api/ai/save-main-mode (Apply main billing mode to all sections)
  if (path === "/api/ai/save-main-mode" && request.method === "POST") {
    const userId = await resolveAuthenticatedUserId(request, env);
    if (!userId) {
      return workerJson({ error: "Unauthorized." }, 401, request, url);
    }

    let body: any;
    try {
      body = await request.json();
    } catch {
      return workerJson({ error: "Invalid JSON body." }, 400, request, url);
    }

    const mode: "platform_credits" | "own_key" =
      body?.mode === "own_key" ? "own_key" : "platform_credits";

    const configs = await loadUserConfigs(env, userId);
    configs["__main_mode__"] = { mode, provider: "", model: "" };
    const allSections = [
      "vision_ocr",
      "vision_analyst",
      "tts",
      "text_to_image",
      "director",
      "music",
      "sfx",
    ];
    for (const sec of allSections) {
      if (configs[sec]) {
        configs[sec] = { ...configs[sec], mode };
      }
    }
    await saveUserConfigs(env, userId, configs);

    return workerJson({ success: true, mode }, 200, request, url);
  }

  return null;
}
