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
  if (c === "c2" || c.includes("female") || c.includes("girl") || c.includes("woman")) return "Aoede";
  if (c === "c1" || c.includes("male") || c.includes("protagonist")) return "Fenrir";
  const pool = ["Kore", "Puck", "Orus", "Leda", "Zephyr"];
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

function pickGoogleCloudLangCode(lang: string): string {
  const norm = (lang || "en").toLowerCase().split(/[-_]/)[0];
  const map: Record<string, string> = {
    en: "en-GB",
    fr: "fr-FR",
    es: "es-ES",
    de: "de-DE",
    it: "it-IT",
    pt: "pt-BR",
    ja: "ja-JP",
    ko: "ko-KR",
    zh: "cmn-CN",
    ru: "ru-RU",
    ar: "ar-XA",
    hi: "hi-IN",
    nl: "nl-NL",
    pl: "pl-PL",
  };
  return map[norm] || "en-US";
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
  lang: string
): Promise<{ audio?: ByokTtsResult; error?: string }> {
  const voiceName = pickGeminiVoice(character);
  let geminiErr = "";

  // 1. Primary: Google Gemini Native Audio TTS (works with standard Gemini API keys)
  try {
    const res = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent",
      {
        method: "POST",
        signal: AbortSignal.timeout(22000),
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          contents: [
            {
              parts: [{ text: `Read the following verbatim without adding any extra words:\n${text}` }],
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
        const mime: string = String(audioPart.inlineData.mimeType || "audio/L16;codec=pcm;rate=24000");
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
          // Parse sample rate if provided (default 24000 for Gemini TTS PCM)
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
      geminiErr = "Gemini TTS returned no audio data.";
    } else {
      const errBody: any = await res.json().catch(() => ({}));
      geminiErr = errBody?.error?.message || `HTTP ${res.status}`;
    }
  } catch (e: any) {
    geminiErr = e?.message || "Gemini TTS request failed";
  }

  // 2. Secondary fallback: Google Cloud Text-to-Speech API (MP3) if key has Cloud TTS enabled
  try {
    const res = await fetch("https://texttospeech.googleapis.com/v1/text:synthesize", {
      method: "POST",
      signal: AbortSignal.timeout(15000),
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        input: { text },
        voice: {
          languageCode: pickGoogleCloudLangCode(lang),
          ssmlGender: character === "c2" ? "FEMALE" : "MALE",
        },
        audioConfig: {
          audioEncoding: "MP3",
        },
      }),
    });

    if (res.ok) {
      const json: any = await res.json();
      if (json?.audioContent) {
        const mp3Bytes = base64ToUint8Array(json.audioContent);
        if (mp3Bytes.byteLength > 0) {
          return {
            audio: {
              bytes: mp3Bytes,
              contentType: "audio/mpeg",
              extension: "mp3",
              provider: "google",
            },
          };
        }
      }
    }
  } catch {
    // Ignore secondary fallback error and surface primary Gemini error
  }

  return { error: `Google Gemini TTS: ${geminiErr || "Synthesis failed"}` };
}

/**
 * Synthesizes speech using the user's own API key(s) in configured priority order.
 */
export async function synthesizeByokTts(params: {
  text: string;
  character: string;
  language?: string;
  preferredProvider?: string;
  fallbackOrder?: string[];
  keys: ByokTtsKeys;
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
    if (prov === "elevenlabs" && params.keys.elevenlabs) {
      try {
        const res = await callElevenLabsTts(params.keys.elevenlabs, params.text, params.character, isEnglish);
        if (res.audio) return { audio: res.audio, errors };
        if (res.error) errors.push(res.error);
      } catch (e: any) {
        errors.push(`ElevenLabs: ${e?.message || "Network error"}`);
      }
    } else if (prov === "cartesia" && params.keys.cartesia) {
      try {
        const res = await callCartesiaTts(params.keys.cartesia, params.text, params.character, lang);
        if (res.audio) return { audio: res.audio, errors };
        if (res.error) errors.push(res.error);
      } catch (e: any) {
        errors.push(`Cartesia: ${e?.message || "Network error"}`);
      }
    } else if (prov === "openai" && params.keys.openai) {
      try {
        const res = await callOpenAiTts(params.keys.openai, params.text, params.character, isEnglish);
        if (res.audio) return { audio: res.audio, errors };
        if (res.error) errors.push(res.error);
      } catch (e: any) {
        errors.push(`OpenAI TTS: ${e?.message || "Network error"}`);
      }
    } else if (prov === "google" && params.keys.google) {
      try {
        const res = await callGoogleTts(params.keys.google, params.text, params.character, lang);
        if (res.audio) return { audio: res.audio, errors };
        if (res.error) errors.push(res.error);
      } catch (e: any) {
        errors.push(`Google Gemini TTS: ${e?.message || "Network error"}`);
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
