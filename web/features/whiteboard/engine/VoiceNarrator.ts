import { apiFetch, apiUrl } from "@/lib/api";

export interface VoiceNarratorCallbacks {
  onStart: () => void;
  onProgress: (progress01: number) => void;
  onEnded: () => void;
  onUnavailable: () => void;
}

/**
 * Synced Edge-TTS Voice Narrator for the Sitor Interactive Whiteboard.
 * Fetches audio from DeepTutor's built-in POST /api/voice/tts endpoint (free Edge TTS
 * by default), caches Blob URLs per beat, prefetches the next beat in the background,
 * and emits smooth 60fps audio progress so animated marker strokes & karaoke subtitles
 * stay locked to the teacher's spoken voice.
 */
export class VoiceNarrator {
  private cache = new Map<string, string>();
  private inFlight = new Map<string, Promise<string | null>>();
  private audio: HTMLAudioElement | null = null;
  private rafId: number | null = null;
  private activeToken = 0;
  private speed = 1.0;
  private usingSpeechSynthesis = false;
  private synthTimer: ReturnType<typeof setInterval> | null = null;
  private callbacks: VoiceNarratorCallbacks | null = null;

  private cacheKey(beatId: string, text: string): string {
    return `${beatId}::${text.trim()}`;
  }

  setSpeed(speed: number): void {
    this.speed = Math.max(0.5, Math.min(2.5, speed));
    if (this.audio) {
      this.audio.playbackRate = this.speed;
    }
  }

  prefetch(beatId: string, text: string): void {
    const clean = (text || "").trim();
    if (!clean) return;
    void this.fetchAudioUrl(beatId, clean);
  }

  async speak(
    beatId: string,
    text: string,
    speed: number,
    callbacks: VoiceNarratorCallbacks,
  ): Promise<void> {
    this.stop();
    this.speed = Math.max(0.5, Math.min(2.5, speed));
    this.callbacks = callbacks;
    const token = ++this.activeToken;
    const clean = (text || "").trim();

    if (!clean || typeof window === "undefined") {
      callbacks.onUnavailable();
      return;
    }

    const url = await this.fetchAudioUrl(beatId, clean);
    if (token !== this.activeToken) return;

    if (url && typeof Audio !== "undefined") {
      const started = await this.playAudioUrl(url, token, callbacks);
      if (started || token !== this.activeToken) return;
    }

    // Fallback to native browser speechSynthesis if backend TTS is unavailable
    if (this.trySpeechSynthesis(clean, token, callbacks)) {
      return;
    }

    if (token === this.activeToken) {
      callbacks.onUnavailable();
    }
  }

  pause(): void {
    this.stopProgressLoop();
    if (this.audio && !this.audio.paused) {
      this.audio.pause();
    }
    if (this.usingSpeechSynthesis && typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
      this.usingSpeechSynthesis = false;
    }
    if (this.synthTimer) {
      clearInterval(this.synthTimer);
      this.synthTimer = null;
    }
  }

  stop(): void {
    this.activeToken += 1;
    this.pause();
    if (this.audio) {
      this.audio.onended = null;
      this.audio.onerror = null;
      this.audio.src = "";
      this.audio = null;
    }
    this.callbacks = null;
  }

  destroy(): void {
    this.stop();
    for (const url of this.cache.values()) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
    }
    this.cache.clear();
    this.inFlight.clear();
  }

  private async fetchAudioUrl(beatId: string, text: string): Promise<string | null> {
    const key = this.cacheKey(beatId, text);
    const cached = this.cache.get(key);
    if (cached) return cached;

    const existing = this.inFlight.get(key);
    if (existing) return existing;

    const task = (async () => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      try {
        const res = await apiFetch(apiUrl("/api/voice/tts"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text }),
          signal: controller.signal,
        });
        if (!res.ok) return null;
        const contentType = (res.headers.get("content-type") || "").toLowerCase();
        if (!contentType.includes("audio") && !contentType.includes("octet-stream")) {
          return null;
        }
        const blob = await res.blob();
        if (!blob || blob.size < 128) return null;
        const url = URL.createObjectURL(blob);
        this.cache.set(key, url);
        return url;
      } catch {
        return null;
      } finally {
        clearTimeout(timeout);
        this.inFlight.delete(key);
      }
    })();

    this.inFlight.set(key, task);
    return task;
  }

  private async playAudioUrl(
    url: string,
    token: number,
    callbacks: VoiceNarratorCallbacks,
  ): Promise<boolean> {
    try {
      const audio = new Audio(url);
      audio.preload = "auto";
      audio.playbackRate = this.speed;
      this.audio = audio;

      audio.onended = () => {
        if (token !== this.activeToken) return;
        this.stopProgressLoop();
        callbacks.onProgress(1);
        callbacks.onEnded();
      };
      audio.onerror = () => {
        if (token !== this.activeToken) return;
        this.stopProgressLoop();
        callbacks.onUnavailable();
      };

      await audio.play();
      if (token !== this.activeToken) {
        audio.pause();
        return true;
      }
      callbacks.onStart();
      this.startProgressLoop(token);
      return true;
    } catch {
      return false;
    }
  }

  private startProgressLoop(token: number): void {
    this.stopProgressLoop();
    if (typeof requestAnimationFrame !== "function") return;
    const step = () => {
      if (token !== this.activeToken || !this.audio || this.audio.paused) {
        this.rafId = null;
        return;
      }
      const dur = this.audio.duration;
      if (Number.isFinite(dur) && dur > 0.05) {
        const frac = Math.max(0, Math.min(1, this.audio.currentTime / dur));
        this.callbacks?.onProgress(frac);
      }
      this.rafId = requestAnimationFrame(step);
    };
    this.rafId = requestAnimationFrame(step);
  }

  private stopProgressLoop(): void {
    if (this.rafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private trySpeechSynthesis(
    text: string,
    token: number,
    callbacks: VoiceNarratorCallbacks,
  ): boolean {
    if (
      typeof window === "undefined" ||
      !("speechSynthesis" in window) ||
      typeof SpeechSynthesisUtterance === "undefined"
    ) {
      return false;
    }
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = /[\u4e00-\u9fff]/.test(text) ? "zh-CN" : "en-US";
      utter.rate = Math.max(0.7, Math.min(2.0, this.speed));

      const estDurationMs = Math.max(1500, (text.length * 165) / this.speed);
      const startedAt = Date.now();
      this.usingSpeechSynthesis = true;

      utter.onstart = () => {
        if (token !== this.activeToken) return;
        callbacks.onStart();
      };
      utter.onend = () => {
        if (token !== this.activeToken) return;
        this.usingSpeechSynthesis = false;
        if (this.synthTimer) {
          clearInterval(this.synthTimer);
          this.synthTimer = null;
        }
        callbacks.onProgress(1);
        callbacks.onEnded();
      };
      utter.onerror = () => {
        if (token !== this.activeToken) return;
        this.usingSpeechSynthesis = false;
        if (this.synthTimer) {
          clearInterval(this.synthTimer);
          this.synthTimer = null;
        }
        callbacks.onUnavailable();
      };

      this.synthTimer = setInterval(() => {
        if (token !== this.activeToken) return;
        const frac = Math.min(0.96, (Date.now() - startedAt) / estDurationMs);
        callbacks.onProgress(frac);
      }, 60);

      window.speechSynthesis.speak(utter);
      return true;
    } catch {
      return false;
    }
  }
}
