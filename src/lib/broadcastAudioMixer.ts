/**
 * broadcastAudioMixer.ts
 *
 * Professional 3-bus Web Audio API mixer for the Broadcast Audio Drama engine:
 * - Voice Bus (GainNode, loudness normalized ~-16 LUFS, per-character mute)
 * - BGM Bus (GainNode with 2s crossfading, loop support, auto-ducking to 0.08 during dialogue)
 * - SFX Bus (GainNode with precise millisecond event offsets and procedural synth fallback)
 * - Master GainNode with playback rate control (0.75x - 1.5x)
 * - Event lookahead & prefetching (3-5 clips ahead)
 */

import { BROADCAST_CONFIG } from "./broadcastConfig";
import { DirectorEvent, DirectorScene, DirectorScript } from "./broadcastTypes";
import { toPlainText } from "./cleanPlainText";

export interface MixerEventCallback {
  onEventStart?: (event: DirectorEvent, sceneIndex: number, eventIndex: number) => void;
  onEventEnd?: (event: DirectorEvent, sceneIndex: number, eventIndex: number) => void;
  onSceneChange?: (scene: DirectorScene, sceneIndex: number) => void;
  onProgress?: (currentTimeSec: number, totalDurationSec: number, currentEventIndex: number) => void;
  onPlaybackComplete?: () => void;
  onError?: (err: Error) => void;
}

export class BroadcastAudioMixer {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private voiceGain: GainNode | null = null;
  private bgmGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;

  // Active sources
  private currentVoiceSource: AudioBufferSourceNode | null = null;
  private currentVoiceUtterance: SpeechSynthesisUtterance | null = null;
  private activeSfxSources = new Set<AudioBufferSourceNode>();
  private currentBgmSource: AudioBufferSourceNode | null = null;
  private currentBgmGain: GainNode | null = null;
  private previousBgmGain: GainNode | null = null;
  private activeBgmOscillators: OscillatorNode[] = [];
  private activeBgmKey: string | null = null;
  private bgmLoadToken = 0;
  private bgmFadeTimer: ReturnType<typeof setTimeout> | null = null;

  // Audio Buffers Cache
  private bufferCache = new Map<string, AudioBuffer>();
  private prefetchingUrls = new Set<string>();

  // State
  private script: DirectorScript | null = null;
  private mutedCharacters = new Set<string>();
  private isBgmEnabled = true;
  private isSfxEnabled = true;
  private bgmVolume = BROADCAST_CONFIG.AUDIO_DEFAULTS.DEFAULT_BGM_GAIN;
  private sfxVolume = BROADCAST_CONFIG.AUDIO_DEFAULTS.DEFAULT_SFX_GAIN;
  private voiceVolume = BROADCAST_CONFIG.AUDIO_DEFAULTS.DEFAULT_VOICE_GAIN;
  private playbackRate = 1.0;

  // Playhead tracking & strict serialization token
  private isPlaying = false;
  private playbackToken = 0;
  private currentSceneIndex = 0;
  private currentEventIndex = 0;
  private eventPlayheadTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingSfxTimers: ReturnType<typeof setTimeout>[] = [];
  private callbacks: MixerEventCallback = {};

  constructor(callbacks: MixerEventCallback = {}) {
    this.callbacks = callbacks;
  }

  public setCallbacks(callbacks: MixerEventCallback) {
    this.callbacks = { ...this.callbacks, ...callbacks };
  }

  /**
   * Initializes or resumes the AudioContext on user gesture
   */
  public async initContext(): Promise<AudioContext> {
    if (!this.ctx) {
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      this.ctx = new AudioContextClass();

      // Master output
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.setValueAtTime(1.0, this.ctx.currentTime);
      this.masterGain.connect(this.ctx.destination);

      // Voice Bus
      this.voiceGain = this.ctx.createGain();
      this.voiceGain.gain.setValueAtTime(this.voiceVolume, this.ctx.currentTime);
      this.voiceGain.connect(this.masterGain);

      // BGM Bus
      this.bgmGain = this.ctx.createGain();
      this.bgmGain.gain.setValueAtTime(this.isBgmEnabled ? this.bgmVolume : 0, this.ctx.currentTime);
      this.bgmGain.connect(this.masterGain);

      // SFX Bus
      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.setValueAtTime(this.isSfxEnabled ? this.sfxVolume : 0, this.ctx.currentTime);
      this.sfxGain.connect(this.masterGain);
    }

    if (this.ctx.state === "suspended") {
      await this.ctx.resume();
    }

    return this.ctx;
  }

  public loadScript(script: DirectorScript) {
    // Always stop any previous playback cleanly before loading a new script
    this.stop();
    this.script = script;
    this.currentSceneIndex = 0;
    this.currentEventIndex = 0;
    // Prefetch first batch (voices, BGM, SFX)
    this.prefetchAhead();
  }

  public updateScript(script: DirectorScript) {
    this.script = script;
    this.prefetchAhead();
  }

  public setMutedCharacters(characterIds: string[]) {
    this.mutedCharacters = new Set(characterIds);
  }

  public toggleCharacterMute(characterId: string): boolean {
    if (this.mutedCharacters.has(characterId)) {
      this.mutedCharacters.delete(characterId);
      return false;
    } else {
      this.mutedCharacters.add(characterId);
      return true;
    }
  }

  public isCharacterMuted(characterId: string): boolean {
    return this.mutedCharacters.has(characterId);
  }

  public setPlaybackRate(rate: number) {
    this.playbackRate = Math.max(0.75, Math.min(1.5, rate));
    if (this.currentVoiceSource) {
      try {
        this.currentVoiceSource.playbackRate.setValueAtTime(
          this.playbackRate,
          this.ctx?.currentTime || 0
        );
      } catch {
        // ignore
      }
    }
  }

  public setBgmVolume(gain: number) {
    this.bgmVolume = Math.max(0, Math.min(1, gain));
    if (this.bgmGain && this.ctx && this.isBgmEnabled) {
      this.bgmGain.gain.setTargetAtTime(this.bgmVolume, this.ctx.currentTime, 0.05);
    }
  }

  public setVoiceVolume(gain: number) {
    this.voiceVolume = Math.max(0, Math.min(1.5, gain));
    if (this.voiceGain && this.ctx) {
      this.voiceGain.gain.setTargetAtTime(this.voiceVolume, this.ctx.currentTime, 0.05);
    }
  }

  public setSfxVolume(gain: number) {
    this.sfxVolume = Math.max(0, Math.min(1, gain));
    if (this.sfxGain && this.ctx && this.isSfxEnabled) {
      this.sfxGain.gain.setTargetAtTime(this.sfxVolume, this.ctx.currentTime, 0.05);
    }
  }

  public toggleBgm(enabled?: boolean) {
    this.isBgmEnabled = enabled !== undefined ? enabled : !this.isBgmEnabled;
    if (this.bgmGain && this.ctx) {
      const target = this.isBgmEnabled ? this.bgmVolume : 0;
      this.bgmGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.1);
    }
    if (this.isBgmEnabled && this.isPlaying && this.script) {
      const scene = this.script.scenes[this.currentSceneIndex];
      if (scene) {
        this.ensureSceneBgm(scene);
      }
    }
    return this.isBgmEnabled;
  }

  public toggleSfx(enabled?: boolean) {
    this.isSfxEnabled = enabled !== undefined ? enabled : !this.isSfxEnabled;
    if (this.sfxGain && this.ctx) {
      const target = this.isSfxEnabled ? this.sfxVolume : 0;
      this.sfxGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.1);
    }
    return this.isSfxEnabled;
  }

  /**
   * Auto-duck BGM down smoothly while character or narrator speaks,
   * then restore smoothly afterwards.
   */
  private duckBgm(duck: boolean) {
    if (!this.bgmGain || !this.ctx || !this.isBgmEnabled) return;
    const now = this.ctx.currentTime;
    const rampSec = BROADCAST_CONFIG.AUDIO_DEFAULTS.DUCK_RAMP_MS / 1000;
    const ratio = BROADCAST_CONFIG.AUDIO_DEFAULTS.DEFAULT_BGM_GAIN > 0
      ? this.bgmVolume / BROADCAST_CONFIG.AUDIO_DEFAULTS.DEFAULT_BGM_GAIN
      : 1;
    const targetGain = duck
      ? Math.min(this.bgmVolume, BROADCAST_CONFIG.AUDIO_DEFAULTS.DUCKED_BGM_GAIN * ratio)
      : this.bgmVolume;

    this.bgmGain.gain.cancelScheduledValues(now);
    this.bgmGain.gain.setTargetAtTime(targetGain, now, rampSec / 3);
  }

  /**
   * Immediately stops active speech, clears timers, and detaches onended callbacks
   * so stopped nodes can NEVER trigger ghost advanceEvent() chains.
   */
  private stopActiveVoice(): void {
    if (this.eventPlayheadTimer) {
      clearTimeout(this.eventPlayheadTimer);
      this.eventPlayheadTimer = null;
    }

    if (this.pendingSfxTimers.length > 0) {
      for (const timer of this.pendingSfxTimers) {
        clearTimeout(timer);
      }
      this.pendingSfxTimers = [];
    }

    if (this.currentVoiceSource) {
      const src = this.currentVoiceSource;
      this.currentVoiceSource = null;
      src.onended = null;
      try {
        src.stop();
      } catch {
        // already stopped
      }
      try {
        src.disconnect();
      } catch {
        // already disconnected
      }
    }

    if (this.currentVoiceUtterance) {
      this.currentVoiceUtterance.onend = null;
      this.currentVoiceUtterance.onerror = null;
      this.currentVoiceUtterance = null;
    }

    if (typeof window !== "undefined" && window.speechSynthesis) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
  }

  private stopActiveSfx(): void {
    for (const sfxSrc of this.activeSfxSources) {
      sfxSrc.onended = null;
      try {
        sfxSrc.stop();
      } catch {
        // ignore
      }
      try {
        sfxSrc.disconnect();
      } catch {
        // ignore
      }
    }
    this.activeSfxSources.clear();
  }

  private stopActiveBgm(): void {
    this.bgmLoadToken++;
    this.activeBgmKey = null;

    if (this.bgmFadeTimer) {
      clearTimeout(this.bgmFadeTimer);
      this.bgmFadeTimer = null;
    }

    if (this.currentBgmSource) {
      const bgmSrc = this.currentBgmSource;
      this.currentBgmSource = null;
      bgmSrc.onended = null;
      try {
        bgmSrc.stop();
      } catch {
        // ignore
      }
      try {
        bgmSrc.disconnect();
      } catch {
        // ignore
      }
    }

    if (this.currentBgmGain) {
      try {
        this.currentBgmGain.disconnect();
      } catch {
        // ignore
      }
      this.currentBgmGain = null;
    }

    if (this.previousBgmGain) {
      try {
        this.previousBgmGain.disconnect();
      } catch {
        // ignore
      }
      this.previousBgmGain = null;
    }

    if (this.activeBgmOscillators.length > 0) {
      for (const osc of this.activeBgmOscillators) {
        try {
          osc.stop();
        } catch {
          // ignore
        }
        try {
          osc.disconnect();
        } catch {
          // ignore
        }
      }
      this.activeBgmOscillators = [];
    }
  }

  /**
   * Start or resume playing the audio drama (strictly serialized — never overlaps)
   */
  public async play(): Promise<void> {
    const token = ++this.playbackToken;
    this.stopActiveVoice();
    await this.initContext();
    if (token !== this.playbackToken) return;
    if (!this.script || this.script.scenes.length === 0) return;

    this.isPlaying = true;
    this.playCurrentEvent(token);
  }

  public pause(): void {
    this.playbackToken++;
    this.isPlaying = false;
    this.stopActiveVoice();
    this.stopActiveSfx();
    this.stopActiveBgm();
    this.duckBgm(false);
  }

  public stop(): void {
    this.pause();
    this.currentSceneIndex = 0;
    this.currentEventIndex = 0;
  }

  public nextEvent(): void {
    if (!this.script) return;
    const scene = this.script.scenes[this.currentSceneIndex];
    if (!scene) return;

    if (this.currentEventIndex + 1 < scene.events.length) {
      this.jumpTo(this.currentSceneIndex, this.currentEventIndex + 1);
    } else if (this.currentSceneIndex + 1 < this.script.scenes.length) {
      this.jumpTo(this.currentSceneIndex + 1, 0);
    }
  }

  public previousEvent(): void {
    if (!this.script) return;
    if (this.currentEventIndex > 0) {
      this.jumpTo(this.currentSceneIndex, this.currentEventIndex - 1);
    } else if (this.currentSceneIndex > 0) {
      const prevScene = this.script.scenes[this.currentSceneIndex - 1];
      this.jumpTo(this.currentSceneIndex - 1, Math.max(0, prevScene.events.length - 1));
    }
  }

  public jumpTo(sceneIndex: number, eventIndex: number) {
    if (!this.script) return;
    const wasPlaying = this.isPlaying;
    // Cancel active voice/timers cleanly; keep BGM running if staying in same scene
    const prevSceneIdx = this.currentSceneIndex;
    this.playbackToken++;
    this.isPlaying = false;
    this.stopActiveVoice();
    this.stopActiveSfx();

    this.currentSceneIndex = Math.max(0, Math.min(sceneIndex, this.script.scenes.length - 1));
    const scene = this.script.scenes[this.currentSceneIndex];
    this.currentEventIndex = Math.max(0, Math.min(eventIndex, (scene?.events.length || 1) - 1));

    if (prevSceneIdx !== this.currentSceneIndex || !wasPlaying) {
      this.stopActiveBgm();
    }

    if (wasPlaying) {
      this.play();
    } else {
      const ev = scene?.events[this.currentEventIndex];
      if (ev && this.callbacks.onEventStart) {
        this.callbacks.onEventStart(ev, this.currentSceneIndex, this.currentEventIndex);
      }
    }
  }

  /**
   * Main playback driver: plays the active event strictly one at a time,
   * schedules scene BGM (once per scene) and SFX, ducks BGM, and advances sequentially.
   */
  private async playCurrentEvent(expectedToken?: number): Promise<void> {
    const token = expectedToken ?? ++this.playbackToken;
    if (!this.isPlaying || !this.script || token !== this.playbackToken) return;

    // Guarantee zero overlapping voice before starting this event
    this.stopActiveVoice();

    const scene = this.script.scenes[this.currentSceneIndex];
    if (!scene) {
      this.isPlaying = false;
      this.stopActiveBgm();
      this.callbacks.onPlaybackComplete?.();
      return;
    }

    // Ensure scene BGM is playing (deduplicated per scene so it never restarts on each line)
    this.ensureSceneBgm(scene);

    const event = scene.events[this.currentEventIndex];
    if (!event) {
      // Scene finished, advance to next scene
      if (this.currentSceneIndex + 1 < this.script.scenes.length) {
        this.currentSceneIndex++;
        this.currentEventIndex = 0;
        this.callbacks.onSceneChange?.(this.script.scenes[this.currentSceneIndex], this.currentSceneIndex);
        this.playCurrentEvent(token);
      } else {
        this.isPlaying = false;
        this.stopActiveBgm();
        this.callbacks.onPlaybackComplete?.();
      }
      return;
    }

    // Notify listeners
    this.callbacks.onEventStart?.(event, this.currentSceneIndex, this.currentEventIndex);

    // Prefetch upcoming audio clips
    this.prefetchAhead();

    // Check if character is muted
    const isMuted = event.character && this.mutedCharacters.has(event.character);

    // If this is a standalone SFX event
    if (event.type === "sfx") {
      await this.triggerSfx(event, token);
      if (!this.isPlaying || token !== this.playbackToken) return;
      const sfxDuration = ((event.sfx_duration_sec || 2.0) * 1000) / this.playbackRate;
      this.eventPlayheadTimer = setTimeout(() => {
        if (!this.isPlaying || token !== this.playbackToken) return;
        this.callbacks.onEventEnd?.(event, this.currentSceneIndex, this.currentEventIndex);
        this.advanceEvent(token);
      }, sfxDuration);
      return;
    }

    // Dialogue or Narration:
    // If the event also specifies an embedded SFX (stored in event.sfx_url or procedural fallback)
    if (event.sfx_prompt || event.sfx_url) {
      const offsetMs = Math.max(0, (event.sfx_offset_ms || 0) / this.playbackRate);
      const sfxTimer = setTimeout(() => {
        if (!this.isPlaying || token !== this.playbackToken) return;
        this.triggerSfx(event, token);
      }, offsetMs);
      this.pendingSfxTimers.push(sfxTimer);
    }

    if (isMuted) {
      // Muted line: calculate reading duration and skip audio
      const textLen = (event.text || "").length;
      const readingMs = Math.max(1200, (textLen * 60) / this.playbackRate);
      this.eventPlayheadTimer = setTimeout(() => {
        if (!this.isPlaying || token !== this.playbackToken) return;
        this.callbacks.onEventEnd?.(event, this.currentSceneIndex, this.currentEventIndex);
        this.advanceEvent(token);
      }, readingMs);
      return;
    }

    // Play speech audio (from audio_url or fallback synthesizer)
    this.duckBgm(true);

    let speechEndedFired = false;
    const onSpeechEnd = () => {
      if (speechEndedFired) return;
      speechEndedFired = true;
      if (!this.isPlaying || token !== this.playbackToken) return;

      this.duckBgm(false);
      this.callbacks.onEventEnd?.(event, this.currentSceneIndex, this.currentEventIndex);

      const pauseAfter = (event.pause_after_ms || 300) / this.playbackRate;
      this.eventPlayheadTimer = setTimeout(() => {
        if (!this.isPlaying || token !== this.playbackToken) return;
        this.advanceEvent(token);
      }, pauseAfter);
    };

    if (event.audio_url) {
      try {
        const buffer = await this.loadAudioBuffer(event.audio_url);
        // Critical: verify playback was not paused, skipped, or restarted while awaiting decode
        if (!this.isPlaying || token !== this.playbackToken) return;
        this.playBufferOnBus(buffer, this.voiceGain!, onSpeechEnd, token);
      } catch (err) {
        if (!this.isPlaying || token !== this.playbackToken) return;
        console.warn("Failed to load audio clip, using voice synthesis fallback:", err);
        this.speakWithSpeechSynthesis(event, onSpeechEnd, token);
      }
    } else {
      // Audio URL not yet ready or failed: use local voice synthesis fallback
      this.speakWithSpeechSynthesis(event, onSpeechEnd, token);
    }
  }

  private advanceEvent(expectedToken: number): void {
    if (!this.isPlaying || !this.script || expectedToken !== this.playbackToken) return;
    const scene = this.script.scenes[this.currentSceneIndex];
    if (!scene) return;

    if (this.currentEventIndex + 1 < scene.events.length) {
      this.currentEventIndex++;
      this.playCurrentEvent(expectedToken);
    } else if (this.currentSceneIndex + 1 < this.script.scenes.length) {
      this.currentSceneIndex++;
      this.currentEventIndex = 0;
      this.callbacks.onSceneChange?.(this.script.scenes[this.currentSceneIndex], this.currentSceneIndex);
      this.playCurrentEvent(expectedToken);
    } else {
      this.isPlaying = false;
      this.stopActiveBgm();
      this.callbacks.onPlaybackComplete?.();
    }
  }

  /**
   * Plays an AudioBuffer on the Voice Bus, guaranteeing any prior voice node is stopped first.
   */
  private playBufferOnBus(
    buffer: AudioBuffer,
    bus: GainNode,
    onEnded?: () => void,
    expectedToken?: number
  ) {
    if (!this.ctx) return;
    if (expectedToken !== undefined && (!this.isPlaying || expectedToken !== this.playbackToken)) return;

    // Guarantee no previous voice buffer can ever play concurrently
    if (this.currentVoiceSource) {
      const prev = this.currentVoiceSource;
      this.currentVoiceSource = null;
      prev.onended = null;
      try {
        prev.stop();
      } catch {}
      try {
        prev.disconnect();
      } catch {}
    }

    const source = this.ctx.createBufferSource();
    source.buffer = buffer;

    // Check debug flag via window.__BROADCAST_AUDIO_DEBUG__, localStorage, or URL param ?audio_debug=1
    const isAudioDebug = typeof window !== "undefined" && Boolean(
      (window as any).__BROADCAST_AUDIO_DEBUG__ ||
      localStorage.getItem("broadcast_audio_debug") === "true" ||
      new URLSearchParams(window.location.search).get("audio_debug") === "1"
    );

    if (isAudioDebug) {
      const clampedRate = Math.max(0.9, Math.min(1.1, this.playbackRate));
      source.playbackRate.setValueAtTime(clampedRate, this.ctx.currentTime);
      if (source.detune) {
        source.detune.setValueAtTime(0, this.ctx.currentTime);
      }
    } else {
      source.playbackRate.setValueAtTime(1.0, this.ctx.currentTime);
      if (source.detune) {
        source.detune.setValueAtTime(0, this.ctx.currentTime);
      }
    }

    source.connect(bus);

    source.onended = () => {
      if (this.currentVoiceSource === source) {
        this.currentVoiceSource = null;
      }
      if (expectedToken !== undefined && (!this.isPlaying || expectedToken !== this.playbackToken)) {
        return;
      }
      onEnded?.();
    };

    this.currentVoiceSource = source;
    source.start(0);
  }

  /**
   * Browser SpeechSynthesis fallback with voice customization per character
   */
  private speakWithSpeechSynthesis(
    event: DirectorEvent,
    onEnded: () => void,
    expectedToken: number
  ) {
    if (!this.isPlaying || expectedToken !== this.playbackToken) return;
    const cleanSpeechText = toPlainText(event.text || "");
    if (typeof window === "undefined" || !window.speechSynthesis) {
      const textLen = cleanSpeechText.length;
      const readingMs = Math.max(1000, (textLen * 50) / this.playbackRate);
      this.eventPlayheadTimer = setTimeout(() => {
        if (!this.isPlaying || expectedToken !== this.playbackToken) return;
        onEnded();
      }, readingMs);
      return;
    }

    if (this.currentVoiceUtterance) {
      this.currentVoiceUtterance.onend = null;
      this.currentVoiceUtterance.onerror = null;
      this.currentVoiceUtterance = null;
    }
    window.speechSynthesis.cancel();

    const utterance = new SpeechSynthesisUtterance(cleanSpeechText);
    utterance.rate = this.playbackRate;

    const charMeta = this.script?.characters.find((c) => c.id === event.character);
    const isNarrator = event.character === "narrator" || !event.character;
    const scriptLang = (this.script?.language || "en").toLowerCase().split(/[-_]/)[0];
    const isEnglishScript = scriptLang === "en";

    const availableVoices = window.speechSynthesis.getVoices?.() || [];
    if (!isEnglishScript) {
      utterance.lang = scriptLang === "es" ? "es-ES" : scriptLang;
      const isFemale = charMeta?.gender?.toLowerCase().includes("female") || charMeta?.gender?.toLowerCase().includes("girl");
      const nativeVoice =
        availableVoices.find(
          (v) =>
            v.lang.toLowerCase().startsWith(scriptLang) &&
            (isFemale ? v.name.toLowerCase().includes("female") : true)
        ) || availableVoices.find((v) => v.lang.toLowerCase().startsWith(scriptLang));
      if (nativeVoice) {
        utterance.voice = nativeVoice;
      }
      utterance.pitch = isNarrator ? 0.98 : isFemale ? 1.15 : 0.95;
      utterance.rate = isNarrator ? this.playbackRate * 0.96 : this.playbackRate;
    } else if (isNarrator) {
      utterance.lang = BROADCAST_CONFIG.VOICE_DEFAULTS.SPEECH_SYNTHESIS_LANG;
      const britishVoice = availableVoices.find(
        (v) =>
          (v.lang === "en-GB" || v.lang === "en_GB") &&
          (v.name.toLowerCase().includes("daniel") ||
           v.name.toLowerCase().includes("george") ||
           v.name.toLowerCase().includes("oliver") ||
           v.name.toLowerCase().includes("natural") ||
           v.name.toLowerCase().includes("male") ||
           v.name.toLowerCase().includes("british"))
      ) || availableVoices.find((v) => v.lang === "en-GB" || v.lang === "en_GB");

      if (britishVoice) {
        utterance.voice = britishVoice;
      }
      utterance.pitch = 0.98;
      utterance.rate = this.playbackRate * 0.96;
    } else if (charMeta) {
      const isFemale = charMeta.gender?.toLowerCase().includes("female") || charMeta.gender?.toLowerCase().includes("girl");
      utterance.pitch = isFemale ? 1.25 : 0.95;

      if (charMeta.voice_design?.toLowerCase().includes("british")) {
        utterance.lang = "en-GB";
        const brVoice = availableVoices.find(
          (v) =>
            (v.lang === "en-GB" || v.lang === "en_GB") &&
            (isFemale ? v.name.toLowerCase().includes("female") : true)
        );
        if (brVoice) utterance.voice = brVoice;
      }
    }

    if (event.emotion === "whisper") {
      utterance.volume = 0.5;
      utterance.pitch *= 0.9;
    } else if (event.emotion === "shout" || event.emotion === "angry") {
      utterance.volume = 1.0;
      utterance.rate *= 1.15;
    }

    utterance.onend = () => {
      if (this.currentVoiceUtterance === utterance) {
        this.currentVoiceUtterance = null;
      }
      if (!this.isPlaying || expectedToken !== this.playbackToken) return;
      onEnded();
    };
    utterance.onerror = () => {
      if (this.currentVoiceUtterance === utterance) {
        this.currentVoiceUtterance = null;
      }
      if (!this.isPlaying || expectedToken !== this.playbackToken) return;
      onEnded();
    };

    this.currentVoiceUtterance = utterance;
    window.speechSynthesis.speak(utterance);
  }

  /**
   * Trigger SFX: loads dedicated sfx_url (or audio_url ONLY for standalone sfx events)
   * and falls back to procedural Web Audio synth when music_sfx_enabled !== false.
   * Never plays a dialogue event's voice audio_url on the SFX bus!
   */
  private async triggerSfx(event: DirectorEvent, expectedToken?: number): Promise<void> {
    if (!this.ctx || !this.sfxGain || !this.isSfxEnabled) return;
    if (this.script?.music_sfx_enabled === false) return;
    if (expectedToken !== undefined && (!this.isPlaying || expectedToken !== this.playbackToken)) return;

    const sfxSrc = event.sfx_url || (event.type === "sfx" ? event.audio_url : undefined);
    if (sfxSrc) {
      try {
        const buffer = await this.loadAudioBuffer(sfxSrc);
        if (!this.ctx || !this.sfxGain || !this.isSfxEnabled) return;
        if (expectedToken !== undefined && (!this.isPlaying || expectedToken !== this.playbackToken)) return;

        const source = this.ctx.createBufferSource();
        source.buffer = buffer;
        source.playbackRate.setValueAtTime(1.0, this.ctx.currentTime);
        source.connect(this.sfxGain);
        this.activeSfxSources.add(source);
        source.onended = () => {
          this.activeSfxSources.delete(source);
          try {
            source.disconnect();
          } catch {}
        };
        source.start(0);
        return;
      } catch {
        // Fall back to procedural synth
      }
    }

    if (expectedToken !== undefined && (!this.isPlaying || expectedToken !== this.playbackToken)) return;
    this.synthesizeProceduralSfx(event.sfx_prompt || "impact");
  }

  /**
   * Procedural SFX synthesizer using Web Audio oscillators and filtered noise
   */
  private synthesizeProceduralSfx(prompt: string) {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const p = prompt.toLowerCase();

    if (p.includes("explosion") || p.includes("boom") || p.includes("thunder") || p.includes("blast")) {
      this.playNoiseBurst(now, 1.8, 150, 0.9);
    } else if (p.includes("punch") || p.includes("hit") || p.includes("slap") || p.includes("strike") || p.includes("impact")) {
      this.playToneSweep(now, 260, 40, 0.18, "triangle");
      this.playNoiseBurst(now, 0.15, 600, 0.7);
    } else if (p.includes("sword") || p.includes("blade") || p.includes("slash") || p.includes("cut")) {
      this.playToneSweep(now, 1400, 800, 0.22, "sine");
      this.playNoiseBurst(now, 0.25, 2500, 0.5);
    } else if (p.includes("magic") || p.includes("chime") || p.includes("sparkle") || p.includes("spell") || p.includes("bell") || p.includes("clock")) {
      [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
        this.playPluckTone(now + i * 0.08, freq, 0.45);
      });
    } else if (p.includes("door") || p.includes("creak") || p.includes("close")) {
      this.playToneSweep(now, 85, 55, 0.35, "sawtooth");
    } else if (p.includes("heartbeat") || p.includes("pulse")) {
      this.playToneSweep(now, 65, 35, 0.12, "sine");
      this.playToneSweep(now + 0.22, 60, 30, 0.14, "sine");
    } else {
      this.playNoiseBurst(now, 0.25, 1200, 0.3);
    }
  }

  private playToneSweep(start: number, freqFrom: number, freqTo: number, duration: number, type: OscillatorType) {
    if (!this.ctx || !this.sfxGain) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqFrom, start);
    osc.frequency.exponentialRampToValueAtTime(Math.max(10, freqTo), start + duration);

    gain.gain.setValueAtTime(0.4, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + duration);

    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(start);
    osc.stop(start + duration);
  }

  private playPluckTone(start: number, freq: number, duration: number) {
    if (!this.ctx || !this.sfxGain) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, start);

    gain.gain.setValueAtTime(0.3, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + duration);

    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(start);
    osc.stop(start + duration);
  }

  private playNoiseBurst(start: number, duration: number, cutoff: number, volume: number) {
    if (!this.ctx || !this.sfxGain) return;
    const bufferSize = Math.floor(this.ctx.sampleRate * duration);
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufferSize * 0.4));
    }

    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(cutoff, start);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(volume, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + duration);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);

    noise.start(start);
    noise.stop(start + duration);
  }

  /**
   * Scene BGM Management with 2.0s Crossfades (deduplicated per scene so BGM never stacks)
   */
  private async ensureSceneBgm(scene: DirectorScene) {
    if (!this.ctx || !this.bgmGain || !this.isBgmEnabled || !this.isPlaying) return;
    if (this.script?.music_sfx_enabled === false) return;

    const bgmKey = `${scene.id}::${scene.bgm_url || `pad:${scene.mood || "calm"}`}`;
    if (
      this.activeBgmKey === bgmKey &&
      (this.currentBgmSource || this.activeBgmOscillators.length > 0)
    ) {
      // Already playing this scene's BGM
      return;
    }

    const loadToken = ++this.bgmLoadToken;
    this.activeBgmKey = bgmKey;

    if (!scene.bgm_url) {
      this.playProceduralBgmPad(scene.mood || "calm");
      return;
    }

    try {
      const buffer = await this.loadAudioBuffer(scene.bgm_url);
      if (!this.ctx || !this.bgmGain || !this.isPlaying || !this.isBgmEnabled || loadToken !== this.bgmLoadToken) {
        return;
      }

      const crossfadeSec = BROADCAST_CONFIG.AUDIO_DEFAULTS.BGM_CROSSFADE_SEC;
      const now = this.ctx.currentTime;

      // Stop any procedural pad oscillators before starting real BGM buffer
      if (this.activeBgmOscillators.length > 0) {
        for (const osc of this.activeBgmOscillators) {
          try { osc.stop(); } catch {}
          try { osc.disconnect(); } catch {}
        }
        this.activeBgmOscillators = [];
      }

      // Crossfade out previous BGM
      if (this.currentBgmGain) {
        this.previousBgmGain = this.currentBgmGain;
        this.previousBgmGain.gain.setValueAtTime(this.previousBgmGain.gain.value, now);
        this.previousBgmGain.gain.linearRampToValueAtTime(0.0001, now + crossfadeSec);
        const oldSource = this.currentBgmSource;
        if (this.bgmFadeTimer) clearTimeout(this.bgmFadeTimer);
        this.bgmFadeTimer = setTimeout(() => {
          try {
            oldSource?.stop();
            oldSource?.disconnect();
          } catch {}
        }, crossfadeSec * 1000 + 100);
      }

      // Crossfade in new BGM
      const newSource = this.ctx.createBufferSource();
      newSource.buffer = buffer;
      newSource.loop = scene.bgm_loop !== false;

      const newGain = this.ctx.createGain();
      newGain.gain.setValueAtTime(0.0001, now);
      newGain.gain.linearRampToValueAtTime(1.0, now + crossfadeSec);

      newSource.connect(newGain);
      newGain.connect(this.bgmGain);
      newSource.start(0);

      this.currentBgmSource = newSource;
      this.currentBgmGain = newGain;
    } catch (e) {
      if (!this.isPlaying || loadToken !== this.bgmLoadToken) return;
      console.warn("Failed to load scene BGM, falling back to ambient pad:", e);
      this.playProceduralBgmPad(scene.mood || "calm");
    }
  }

  /**
   * Procedural Ambient BGM pad fallback (cleaned up on pause/stop/scene change)
   */
  private playProceduralBgmPad(mood: string) {
    if (!this.ctx || !this.bgmGain || !this.isBgmEnabled || !this.isPlaying) return;

    // Stop any previous oscillators so they never accumulate
    if (this.activeBgmOscillators.length > 0) {
      for (const osc of this.activeBgmOscillators) {
        try { osc.stop(); } catch {}
        try { osc.disconnect(); } catch {}
      }
      this.activeBgmOscillators = [];
    }

    const chords: Record<string, number[]> = {
      calm: [261.63, 329.63, 392.0, 523.25], // C major
      mystery: [220.0, 261.63, 329.63, 440.0], // A minor
      action: [146.83, 220.0, 293.66, 440.0], // D power
      dramatic: [196.0, 246.94, 293.66, 392.0], // G minor
    };

    const notes = chords[mood.toLowerCase()] || chords.calm;
    const now = this.ctx.currentTime;

    notes.forEach((freq) => {
      const osc = this.ctx!.createOscillator();
      const gain = this.ctx!.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.035, now + 1.5);
      osc.connect(gain);
      gain.connect(this.bgmGain!);
      osc.start(now);
      this.activeBgmOscillators.push(osc);
    });
  }

  /**
   * Audio Buffer Caching & Network Fetching
   */
  public async loadAudioBuffer(url: string): Promise<AudioBuffer> {
    const cached = this.bufferCache.get(url);
    if (cached) return cached;

    const ctx = await this.initContext();
    const resp = await fetch(url);
    if (!resp.ok) {
      console.error(`[Broadcast Audio Load Error] HTTP ${resp.status} fetching ${url}`);
      throw new Error(`HTTP ${resp.status} fetching ${url}`);
    }
    const contentType = resp.headers.get("content-type") || "unknown";
    if (contentType.includes("text/html") || contentType.includes("application/json")) {
      console.warn(`[Broadcast Audio Load Notice] Expected audio stream from ${url} but received "${contentType}". Falling back to procedural soundscape.`);
      throw new Error(`Non-audio response (${contentType}) from ${url}`);
    }
    const arrayBuffer = await resp.arrayBuffer();

    try {
      const audioBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0));
      this.bufferCache.set(url, audioBuffer);
      return audioBuffer;
    } catch (decodeErr: any) {
      console.error(
        `[Broadcast Audio Decode Failure] Failed to decode audio from ${url}. ` +
        `Response Content-Type: "${contentType}", Byte length: ${arrayBuffer.byteLength} bytes. ` +
        `Error: ${decodeErr?.message || decodeErr}`
      );
      throw decodeErr;
    }
  }

  /**
   * Prefetch current scene BGM and upcoming 3-5 voice & SFX clips ahead of current playhead
   */
  private prefetchAhead() {
    if (!this.script) return;
    const enqueueUrl = (u?: string) => {
      if (!u || this.bufferCache.has(u) || this.prefetchingUrls.has(u)) return;
      this.prefetchingUrls.add(u);
      this.loadAudioBuffer(u)
        .catch(() => {})
        .finally(() => this.prefetchingUrls.delete(u));
    };

    const currentScene = this.script.scenes[this.currentSceneIndex];
    if (this.script.music_sfx_enabled !== false && currentScene?.bgm_url) {
      enqueueUrl(currentScene.bgm_url);
    }

    const prefetchLimit = BROADCAST_CONFIG.AUDIO_DEFAULTS.DEFAULT_PREFETCH_COUNT;
    let count = 0;
    let sIdx = this.currentSceneIndex;
    let eIdx = this.currentEventIndex + 1;

    while (count < prefetchLimit && sIdx < this.script.scenes.length) {
      const scene = this.script.scenes[sIdx];
      if (eIdx < scene.events.length) {
        const ev = scene.events[eIdx];
        if (ev.audio_url) {
          enqueueUrl(ev.audio_url);
          count++;
        }
        if (this.script.music_sfx_enabled !== false && ev.sfx_url) {
          enqueueUrl(ev.sfx_url);
        }
        eIdx++;
      } else {
        sIdx++;
        eIdx = 0;
      }
    }
  }

  // Getters
  public getIsPlaying(): boolean {
    return this.isPlaying;
  }

  public getCurrentPosition() {
    return {
      sceneIndex: this.currentSceneIndex,
      eventIndex: this.currentEventIndex,
      currentEvent: this.script?.scenes[this.currentSceneIndex]?.events[this.currentEventIndex] || null,
      currentScene: this.script?.scenes[this.currentSceneIndex] || null,
    };
  }

  public destroy() {
    this.stop();
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.bufferCache.clear();
  }
}
