/**
 * byokTts.ts
 *
 * Runtime-agnostic BYOK (Bring Your Own Key) TTS synthesizer for both
 * Cloudflare Workers and Express servers.
 *
 * Supports all cloud TTS providers configurable on /ai:
 * - ElevenLabs (eleven_multilingual_v2 -> MP3)
 * - Cartesia (sonic-2 -> MP3)
 * - OpenAI (tts-1 -> MP3)
 * - Google Gemini Native TTS (gemini-2.5-flash-preview-tts -> WAV PCM)
 *   with secondary fallback to Google Cloud Text-to-Speech (MP3)
 *
 * All outbound requests go strictly to hardcoded official HTTPS provider URLs.
 */

import { normalizeAndSniffAudio } from "./broadcastTtsRouting";

export interface ByokTtsKeys {
  elevenlabs?: string | null;
  cartesia?: string | null;
  openai?: string | null;
  google?: string | null;
}

export interface ByokTtsResult {
  bytes: Uint8Array;
  contentType: string;
  extension: "mp3" | "ogg" | "flac" | "wav";
  provider: string;
}

export interface ByokTtsResponse {
  audio: ByokTtsResult | null;
  errors: string[];
}

function base64ToUint8Array(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, "");
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(clean, "base64"));
  }
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Wraps raw signed 16-bit little-endian mono PCM (e.g. Gemini 24kHz TTS output)
 * in a valid 44-byte RIFF/WAVE header so browsers can natively decode it via Web Audio API.
 */
function wrapPcm16ToWav(pcmBytes: Uint8Array, sampleRate = 24000, channels = 1): Uint8Array {
  const byteRate = sampleRate * channels * 2;
  const blockAlign = channels * 2;
  const wav = new Uint8Array(44 + pcmBytes.length);
  const view = new DataView(wav.buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      wav[offset + i] = str.charCodeAt(i);
    }
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + pcmBytes.length, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // AudioFormat = PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // BitsPerSample
  writeStr(36, "data");
  view.setUint32(40, pcmBytes.length, true);
  wav.set(pcmBytes, 44);

  return wav;
}

function pickGeminiVoice(character: string): string {
  const c = (character || "narrator").toLowerCase();
  if (c === "narrator") return "Charon";
  if (c === "c2" || c.includes("female") || c.includes("girl") || c.includes("woman")) return "Kore";
  if (c === "c1" || c.includes("male") || c.includes("protagonist")) return "Fenrir";
  const pool = ["Puck", "Zephyr", "Kore", "Charon", "Fenrir"];
  let hash = 0;
  for (let i = 0; i < c.length; i++) hash = (hash * 31 + c.charCodeAt(i)) >>> 0;
  return pool[hash % pool.length];
}

function pickOpenAiVoice(character: string, isEnglish: boolean): string {
  const c = (character || "narrator").toLowerCase();
  if (c === "narrator") return isEnglish ? "fable" : "onyx";
  if (c === "c2") return "nova";
  if (c === "c1") return "echo";
  const pool = ["alloy", "shimmer", "ash", "coral", "sage"];
  let hash = 0;
  for (let i = 0; i < c.length; i++) hash = (hash * 31 + c.charCodeAt(i)) >>> 0;
  return pool[hash % pool.length];
}

function pickElevenLabsVoice(character: string, isEnglish: boolean): string {
  const c = (character || "narrator").toLowerCase();
  if (c === "narrator" && isEnglish) return "JBFqnCBsd6RMkjVDRZzb"; // George (British RP narrator)
  if (c === "narrator") return "onwK4e9ZLuTAKqWW03F9"; // Daniel (clear multilingual narrator)
  if (c === "c2") return "21m00Tcm4TlvDq8ikWAM"; // Rachel
  if (c === "c1") return "ErXwobaYiN019PkySvjV"; // Antoni
  return "21m00Tcm4TlvDq8ikWAM";
}

function resolveGeminiTtsModel(preferredModel?: string): string {
  if (!preferredModel) return "gemini-3.8-flash-tts";
  const trimmed = preferredModel.trim();
  if (trimmed === "gemini-3.8-flash-tts" || trimmed === "gemini-3.8-flash-lite-tts") {
    return trimmed;
  }
  if (trimmed === "gemini-3.8-live") {
    return "gemini-3.8-flash-tts";
  }
  if (trimmed.startsWith("gemini-") && trimmed.includes("tts")) {
    return trimmed;
  }
  return "gemini-3.8-flash-tts";
}

async function callElevenLabsTts(
  apiKey: string,
  text: string,
  character: string,
  isEnglish: boolean
): Promise<{ audio?: ByokTtsResult; error?: string }> {
  const voiceId = pickElevenLabsVoice(character, isEnglish);
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`, {
    method: "POST",
    signal: AbortSignal.timeout(18000),
    headers: {
      "Content-Type": "application/json",
      "xi-api-key": apiKey,
    },
    body: JSON.stringify({
      text,
      model_id: "eleven_multilingual_v2",
      voice_settings: {
        stability: character === "narrator" ? 0.65 : 0.5,
        similarity_boost: 0.8,
      },
    }),
  });

  if (!res.ok) {
    const errBody: any = await res.json().catch(() => ({}));
    return {
      error: `ElevenLabs: ${errBody?.detail?.message || errBody?.message || `HTTP ${res.status}`}`,
    };
  }

  const ab = await res.arrayBuffer();
  const sniffed = await normalizeAndSniffAudio(ab);
  if (sniffed.byteLength > 0 && sniffed.extension !== "wav") {
    return {
      audio: {
        bytes: new Uint8Array(sniffed.buffer),
        contentType: sniffed.contentType,
        extension: sniffed.extension,
        provider: "elevenlabs",
      },
    };
  }
  return { error: "ElevenLabs returned empty or unsupported audio." };
}

async function callCartesiaTts(
  apiKey: string,
  text: string,
  character: string,
  lang: string
): Promise<{ audio?: ByokTtsResult; error?: string }> {
  const normLang = (lang || "en").toLowerCase().split(/[-_]/)[0];
  // Built-in Cartesia voices (multilingual sonic-2 supports en/fr/es/de/it/pt/ja/zh/ko/ru/etc.)
  const voiceId =
    character === "c2"
      ? "a0e99841-438c-4a64-b679-ae501e7d6091"
      : "79a125e8-cd45-4c13-8a67-188112f4dd22";

  const res = await fetch("https://api.cartesia.ai/tts/bytes", {
    method: "POST",
    signal: AbortSignal.timeout(18000),
    headers: {
      "Content-Type": "application/json",
      "X-API-Key": apiKey,
      "Cartesia-Version": "2024-06-10",
    },
    body: JSON.stringify({
      model_id: "sonic-2",
      transcript: text,
      voice: { mode: "id", id: voiceId },
      language: normLang,
      output_format: {
        container: "mp3",
        bit_rate: 128000,
        sample_rate: 44100,
      },
    }),
  });

  if (!res.ok) {
    const errBody: any = await res.json().catch(() => ({}));
    return {
      error: `Cartesia: ${errBody?.error || errBody?.message || `HTTP ${res.status}`}`,
    };
  }

  const ab = await res.arrayBuffer();
  const sniffed = await normalizeAndSniffAudio(ab);
  if (sniffed.byteLength > 0 && sniffed.extension !== "wav") {
    return {
      audio: {
        bytes: new Uint8Array(sniffed.buffer),
        contentType: sniffed.contentType,
        extension: sniffed.extension,
        provider: "cartesia",
      },
    };
  }
  return { error: "Cartesia returned empty or unsupported audio." };
}

async function callOpenAiTts(
  apiKey: string,
  text: string,
  character: string,
  isEnglish: boolean
): Promise<{ audio?: ByokTtsResult; error?: string }> {
  const voice = pickOpenAiVoice(character, isEnglish);
  const res = await fetch("https://api.openai.com/v1/audio/speech", {
    method: "POST",
    signal: AbortSignal.timeout(18000),
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: "tts-1",
      voice,
      input: text,
      response_format: "mp3",
    }),
  });

  if (!res.ok) {
    const errBody: any = await res.json().catch(() => ({}));
    return {
      error: `OpenAI TTS: ${errBody?.error?.message || `HTTP ${res.status}`}`,
    };
  }

  const ab = await res.arrayBuffer();
  const sniffed = await normalizeAndSniffAudio(ab);
  if (sniffed.byteLength > 0 && sniffed.extension !== "wav") {
    return {
      audio: {
        bytes: new Uint8Array(sniffed.buffer),
        contentType: sniffed.contentType,
        extension: sniffed.extension,
        provider: "openai",
      },
    };
  }
  return { error: "OpenAI TTS returned empty or unsupported audio." };
}

async function callGoogleTts(
  apiKey: string,
  text: string,
  character: string,
  preferredModel?: string
): Promise<{ audio?: ByokTtsResult; error?: string }> {
  const voiceName = pickGeminiVoice(character);
  const modelId = resolveGeminiTtsModel(preferredModel);

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent`,
      {
        method: "POST",
        signal: AbortSignal.timeout(22000),
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
          "User-Agent": "aistudio-build",
        },
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [{ text }],
            },
          ],
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
          },
        }),
      }
    );

    if (res.ok) {
      const json: any = await res.json();
      const parts = json?.candidates?.[0]?.content?.parts || [];
      const audioPart = parts.find((p: any) => p?.inlineData?.data);
      if (audioPart?.inlineData?.data) {
        const mime: string = String(audioPart.inlineData.mimeType || "audio/wav");
        const rawBytes = base64ToUint8Array(audioPart.inlineData.data);
        if (rawBytes.byteLength > 0) {
          if (mime.includes("mpeg") || mime.includes("mp3")) {
            return {
              audio: {
                bytes: rawBytes,
                contentType: "audio/mpeg",
                extension: "mp3",
                provider: "google",
              },
            };
          }
          if (mime.includes("ogg")) {
            return {
              audio: {
                bytes: rawBytes,
                contentType: "audio/ogg",
                extension: "ogg",
                provider: "google",
              },
            };
          }
          const rateMatch = mime.match(/rate=(\d+)/i);
          const sampleRate = rateMatch ? Number(rateMatch[1]) || 24000 : 24000;
          const isAlreadyWav =
            rawBytes.length >= 4 &&
            rawBytes[0] === 0x52 &&
            rawBytes[1] === 0x49 &&
            rawBytes[2] === 0x46 &&
            rawBytes[3] === 0x46;
          const wavBytes = isAlreadyWav ? rawBytes : wrapPcm16ToWav(rawBytes, sampleRate, 1);
          return {
            audio: {
              bytes: wavBytes,
              contentType: "audio/wav",
              extension: "wav",
              provider: "google",
            },
          };
        }
      }
      return { error: `Google Gemini TTS (${modelId}): Model returned no audio data.` };
    }

    const errBody: any = await res.json().catch(() => ({}));
    const msg = errBody?.error?.message || `HTTP ${res.status}`;
    return { error: `Google Gemini TTS (${modelId}): ${msg}` };
  } catch (e: any) {
    return { error: `Google Gemini TTS (${modelId}): ${e?.message || "Request failed"}` };
  }
}

/**
 * Synthesizes speech using the user's own API key(s) in configured priority order.
 * Supports a per-job `disabledProviders` circuit-breaker Set so any provider that fails
 * once during a job is skipped on remaining lines instead of exhausting Cloudflare Worker subrequest limits.
 */
export async function synthesizeByokTts(params: {
  text: string;
  character: string;
  language?: string;
  preferredProvider?: string;
  preferredModel?: string;
  fallbackOrder?: string[];
  keys: ByokTtsKeys;
  disabledProviders?: Set<string>;
}): Promise<ByokTtsResponse> {
  const lang = (params.language || "en").toLowerCase().split(/[-_]/)[0];
  const isEnglish = lang === "en";

  const candidateOrder: string[] = [];
  const pushIfNew = (p?: string) => {
    if (p && !candidateOrder.includes(p)) candidateOrder.push(p);
  };

  pushIfNew(params.preferredProvider);
  if (Array.isArray(params.fallbackOrder)) {
    for (const p of params.fallbackOrder) pushIfNew(p);
  }
  for (const def of ["elevenlabs", "cartesia", "openai", "google"]) {
    pushIfNew(def);
  }

  const errors: string[] = [];

  for (const prov of candidateOrder) {
    if (params.disabledProviders?.has(prov)) continue;

    if (prov === "elevenlabs" && params.keys.elevenlabs) {
      try {
        const res = await callElevenLabsTts(params.keys.elevenlabs, params.text, params.character, isEnglish);
        if (res.audio) return { audio: res.audio, errors };
        if (res.error) {
          errors.push(res.error);
          params.disabledProviders?.add("elevenlabs");
          if (res.error.includes("Too many subrequests")) break;
        }
      } catch (e: any) {
        const msg = `ElevenLabs: ${e?.message || "Network error"}`;
        errors.push(msg);
        params.disabledProviders?.add("elevenlabs");
        if (msg.includes("Too many subrequests")) break;
      }
    } else if (prov === "cartesia" && params.keys.cartesia) {
      try {
        const res = await callCartesiaTts(params.keys.cartesia, params.text, params.character, lang);
        if (res.audio) return { audio: res.audio, errors };
        if (res.error) {
          errors.push(res.error);
          params.disabledProviders?.add("cartesia");
          if (res.error.includes("Too many subrequests")) break;
        }
      } catch (e: any) {
        const msg = `Cartesia: ${e?.message || "Network error"}`;
        errors.push(msg);
        params.disabledProviders?.add("cartesia");
        if (msg.includes("Too many subrequests")) break;
      }
    } else if (prov === "openai" && params.keys.openai) {
      try {
        const res = await callOpenAiTts(params.keys.openai, params.text, params.character, isEnglish);
        if (res.audio) return { audio: res.audio, errors };
        if (res.error) {
          errors.push(res.error);
          params.disabledProviders?.add("openai");
          if (res.error.includes("Too many subrequests")) break;
        }
      } catch (e: any) {
        const msg = `OpenAI TTS: ${e?.message || "Network error"}`;
        errors.push(msg);
        params.disabledProviders?.add("openai");
        if (msg.includes("Too many subrequests")) break;
      }
    } else if (prov === "google" && params.keys.google) {
      try {
        const res = await callGoogleTts(
          params.keys.google,
          params.text,
          params.character,
          params.preferredModel
        );
        if (res.audio) return { audio: res.audio, errors };
        if (res.error) {
          errors.push(res.error);
          params.disabledProviders?.add("google");
          if (res.error.includes("Too many subrequests")) break;
        }
      } catch (e: any) {
        const msg = `Google Gemini TTS: ${e?.message || "Network error"}`;
        errors.push(msg);
        params.disabledProviders?.add("google");
        if (msg.includes("Too many subrequests")) break;
      }
    }
  }

  return { audio: null, errors };
}

export function hasAnyByokTtsKey(keys: ByokTtsKeys): boolean {
  return Boolean(
    (keys.elevenlabs && keys.elevenlabs.trim().length > 3) ||
      (keys.cartesia && keys.cartesia.trim().length > 3) ||
      (keys.openai && keys.openai.trim().length > 3) ||
      (keys.google && keys.google.trim().length > 3)
  );
}

/**
 * Generates a Sound Effect (SFX) MP3 using the official ElevenLabs Sound Generation API.
 * Hardcoded official HTTPS endpoint; API key is passed exclusively via xi-api-key header.
 */
export async function synthesizeElevenLabsSfx(
  apiKey: string,
  prompt: string,
  durationSec = 2.5
): Promise<{ audio?: ByokTtsResult; error?: string }> {
  const cleanPrompt = String(prompt || "").trim().slice(0, 400);
  if (!cleanPrompt) return { error: "Empty SFX prompt" };

  const clampedDuration = Math.max(0.5, Math.min(12.0, Number(durationSec) || 2.5));

  try {
    const res = await fetch("https://api.elevenlabs.io/v1/sound-generation", {
      method: "POST",
      signal: AbortSignal.timeout(22000),
      headers: {
        "Content-Type": "application/json",
        "xi-api-key": apiKey,
      },
      body: JSON.stringify({
        text: cleanPrompt,
        duration_seconds: clampedDuration,
        prompt_influence: 0.35,
      }),
    });

    if (!res.ok) {
      const errBody: any = await res.json().catch(() => ({}));
      return {
        error: `ElevenLabs SFX: ${errBody?.detail?.message || errBody?.message || `HTTP ${res.status}`}`,
      };
    }

    const ab = await res.arrayBuffer();
    const sniffed = await normalizeAndSniffAudio(ab);
    if (sniffed.byteLength > 0 && sniffed.extension !== "wav") {
      return {
        audio: {
          bytes: new Uint8Array(sniffed.buffer),
          contentType: sniffed.contentType,
          extension: sniffed.extension,
          provider: "elevenlabs_sfx",
        },
      };
    }
    return { error: "ElevenLabs SFX returned empty or unsupported audio." };
  } catch (e: any) {
    return { error: `ElevenLabs SFX: ${e?.message || "Network error"}` };
  }
}

/**
 * Generates atmospheric instrumental Background Music (BGM) using ElevenLabs:
 * 1. Tries ElevenLabs Music API (/v1/music) first.
 * 2. Falls back to ElevenLabs Sound Generation (/v1/sound-generation) with an instrumental
 *    cinematic score prompt so all ElevenLabs account tiers get real generated BGM.
 */
export async function synthesizeElevenLabsMusic(
  apiKey: string,
  prompt: string,
  durationSec = 18
): Promise<{ audio?: ByokTtsResult; error?: string }> {
  const cleanPrompt = String(prompt || "").trim().slice(0, 400);
  if (!cleanPrompt) return { error: "Empty music prompt" };

  const musicLengthMs = Math.max(10000, Math.min(30000, Math.round((Number(durationSec) || 18) * 1000)));
  let musicErr = "";

  // 1. Try ElevenLabs Music API
  try {
    const res = await fetch(
      "https://api.elevenlabs.io/v1/music?output_format=mp3_44100_128",
      {
        method: "POST",
        signal: AbortSignal.timeout(30000),
        headers: {
          "Content-Type": "application/json",
          "xi-api-key": apiKey,
        },
        body: JSON.stringify({
          prompt: `Instrumental background score only, no vocals or speech: ${cleanPrompt}`,
          music_length_ms: musicLengthMs,
        }),
      }
    );

    if (res.ok) {
      const ab = await res.arrayBuffer();
      const sniffed = await normalizeAndSniffAudio(ab);
      if (sniffed.byteLength > 0 && sniffed.extension !== "wav") {
        return {
          audio: {
            bytes: new Uint8Array(sniffed.buffer),
            contentType: sniffed.contentType,
            extension: sniffed.extension,
            provider: "elevenlabs_music",
          },
        };
      }
    } else {
      const errBody: any = await res.json().catch(() => ({}));
      musicErr = errBody?.detail?.message || errBody?.message || `HTTP ${res.status}`;
    }
  } catch (e: any) {
    musicErr = e?.message || "Network error";
  }

  // 2. Fallback: ElevenLabs Sound Generation API (available across all ElevenLabs tiers)
  try {
    const fallbackDuration = Math.max(8, Math.min(20, Number(durationSec) || 15));
    const res = await fetch("https://api.elevenlabs.io/v1/sound-generation", {
      method: "POST",
      signal: AbortSignal.timeout(25000),
      headers: {
        "Content-Type": "application/json",
        "xi-api-key": apiKey,
      },
      body: JSON.stringify({
        text: `Gentle cinematic instrumental background music underscore, no vocals, smooth atmospheric loop: ${cleanPrompt}`,
        duration_seconds: fallbackDuration,
        prompt_influence: 0.4,
      }),
    });

    if (res.ok) {
      const ab = await res.arrayBuffer();
      const sniffed = await normalizeAndSniffAudio(ab);
      if (sniffed.byteLength > 0 && sniffed.extension !== "wav") {
        return {
          audio: {
            bytes: new Uint8Array(sniffed.buffer),
            contentType: sniffed.contentType,
            extension: sniffed.extension,
            provider: "elevenlabs_sound_music",
          },
        };
      }
    } else {
      const errBody: any = await res.json().catch(() => ({}));
      const sfxErr = errBody?.detail?.message || errBody?.message || `HTTP ${res.status}`;
      return { error: `ElevenLabs Music: ${musicErr || sfxErr}` };
    }
  } catch (e: any) {
    return { error: `ElevenLabs Music: ${musicErr || e?.message || "Network error"}` };
  }

  return { error: `ElevenLabs Music: ${musicErr || "Failed to generate background music"}` };
}

interface SfxRule {
  pattern: RegExp;
  prompt: string;
  durationSec: number;
}

const MULTILINGUAL_SFX_RULES: SfxRule[] = [
  {
    pattern: /\b(thunder|storm|lightning|orage|tonnerre|tormenta|trueno|donner|gewitter)\b|雷|暴风|嵐/i,
    prompt: "distant rolling thunder rumble with light rain",
    durationSec: 3.0,
  },
  {
    pattern: /\b(rain|raining|pluie|lluvia|regen)\b|雨/i,
    prompt: "gentle steady rainfall outside a window",
    durationSec: 3.0,
  },
  {
    pattern: /\b(door|knock|creak|slam|porte|frapper|puerta|golpe|tür)\b|门|敲门|扉/i,
    prompt: "wooden door creaking open and closing softly",
    durationSec: 2.2,
  },
  {
    pattern: /\b(footsteps|walked|walking|ran|running|steps|pas|marcher|pasos|schritte)\b|脚步|走|足音/i,
    prompt: "soft footsteps walking across wooden floor",
    durationSec: 2.5,
  },
  {
    pattern: /\b(wind|breeze|howl|vent|viento|brisa)\b|风|風/i,
    prompt: "soft atmospheric wind blowing through trees",
    durationSec: 3.0,
  },
  {
    pattern: /\b(fire|flame|hearth|fireplace|feu|fuego|feuer)\b|火|壁炉|炎/i,
    prompt: "warm crackling fireplace embers",
    durationSec: 3.0,
  },
  {
    pattern: /\b(sea|ocean|wave|waves|river|water|mer|vague|mar|ola|agua|wasser)\b|海|浪|河|水/i,
    prompt: "gentle ocean waves lapping against the shore",
    durationSec: 3.0,
  },
  {
    pattern: /\b(sword|blade|clash|battle|fight|épée|espada|schwert)\b|剑|刀|剣/i,
    prompt: "sharp metallic sword draw and steel shimmer",
    durationSec: 1.8,
  },
  {
    pattern: /\b(explosion|boom|crash|smash|bang|éclat|explosión|knall)\b|爆炸|轰|撞击/i,
    prompt: "dramatic muffled impact crash and debris",
    durationSec: 2.2,
  },
  {
    pattern: /\b(bell|clock|chime|cloche|horloge|campana|reloj|glocke|uhr)\b|钟|铃|鐘/i,
    prompt: "warm resonant antique clock chime",
    durationSec: 2.5,
  },
  {
    pattern: /\b(horse|carriage|hooves|cheval|calèche|caballo|pferd)\b|马|车厢|馬/i,
    prompt: "horse hooves and wooden carriage rolling on cobblestones",
    durationSec: 3.0,
  },
  {
    pattern: /\b(bird|forest|woods|trees|oiseau|forêt|bosque|pájaro|wald)\b|森林|鸟|森/i,
    prompt: "peaceful forest ambience with gentle birdsong",
    durationSec: 3.0,
  },
  {
    pattern: /\b(crowd|tavern|street|market|foule|rue|multitud|calle)\b|人群|街道|酒馆/i,
    prompt: "distant soft murmur of a lively town street",
    durationSec: 3.0,
  },
  {
    pattern: /\b(heart|heartbeat|breath|gasp|coeur|corazón|herz)\b|心跳|喘息/i,
    prompt: "tense low double heartbeat pulse",
    durationSec: 2.0,
  },
];

/**
 * Infers a fitting scene mood, instrumental BGM prompt, and contextual SFX cues
 * from the scene's text so Own-Key / Paid broadcasts always have rich scoring.
 */
export function inferSceneMusicAndSfxCues(
  events: Array<{ id?: string; type?: string; text?: string | null; sfx_prompt?: string; sfx_duration_sec?: number; sfx_offset_ms?: number }>,
  title = ""
): {
  mood: string;
  bgmPrompt: string;
  sfxTargets: Array<{ eventIndex: number; prompt: string; durationSec: number }>;
} {
  const combined = `${title} ${events.map((e) => e.text || "").join(" ")}`.toLowerCase();

  let mood = "calm";
  let bgmPrompt = "warm cinematic acoustic piano and soft strings underscore, gentle storytelling atmosphere";

  if (/\b(dark|night|shadow|mystery|secret|ghost|whisper|nuit|ombre|mystère|noche|sombra|misterio|nacht|schatten)\b|夜|暗|秘密|谜/i.test(combined)) {
    mood = "mystery";
    bgmPrompt = "mysterious atmospheric cello and soft piano underscore, intriguing nocturnal cinema mood";
  } else if (/\b(battle|fight|sword|run|chase|danger|attack|war|combat|guerre|batalla|peligro|kampf|krieg)\b|战|危险|攻击|追/i.test(combined)) {
    mood = "action";
    bgmPrompt = "tense rhythmic orchestral strings and subtle percussion underscore, cinematic adventure drama";
  } else if (/\b(tear|cry|death|lost|grief|sorrow|alone|pleur|mort|triste|dolor|trauer|tod)\b|泪|哭|悲伤|离别/i.test(combined)) {
    mood = "dramatic";
    bgmPrompt = "emotional slow solo violin and warm piano underscore, poignant literary drama";
  }

  const sfxTargets: Array<{ eventIndex: number; prompt: string; durationSec: number }> = [];
  const usedPrompts = new Set<string>();
  const maxSfx = 4;

  for (let i = 0; i < events.length && sfxTargets.length < maxSfx; i++) {
    const ev = events[i];
    if (ev.sfx_prompt && ev.sfx_prompt.trim()) {
      sfxTargets.push({
        eventIndex: i,
        prompt: ev.sfx_prompt.trim(),
        durationSec: ev.sfx_duration_sec || 2.5,
      });
      usedPrompts.add(ev.sfx_prompt.trim().toLowerCase());
      continue;
    }

    const txt = String(ev.text || "");
    if (!txt) continue;

    for (const rule of MULTILINGUAL_SFX_RULES) {
      if (rule.pattern.test(txt) && !usedPrompts.has(rule.prompt)) {
        usedPrompts.add(rule.prompt);
        sfxTargets.push({
          eventIndex: i,
          prompt: rule.prompt,
          durationSec: rule.durationSec,
        });
        break;
      }
    }
  }

  // Always include at least one subtle opening atmospheric foley cue if no keyword matched
  if (sfxTargets.length === 0 && events.length > 0) {
    const openingCue =
      mood === "mystery"
        ? "soft mysterious nocturnal breeze and distant creak"
        : mood === "action"
        ? "subtle cinematic whoosh and tense drum swell"
        : "gentle crisp book page turn and warm quiet room ambience";
    sfxTargets.push({
      eventIndex: 0,
      prompt: openingCue,
      durationSec: 2.2,
    });
  }

  return { mood, bgmPrompt, sfxTargets };
}

