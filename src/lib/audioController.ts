export interface SpeakWordOptions {
  accent?: 'us' | 'uk' | 'US' | 'UK';
  rate?: number;
  voiceGender?: 'female' | 'male';
  audioUrl?: string | null;
}

const DUPLICATE_TRIGGER_WINDOW_MS = 180;
const TTS_FETCH_TIMEOUT_MS = 6500;
const EXTERNAL_AUDIO_TIMEOUT_MS = 6500;

let activePlaybackId = 0;
let activeAudio: HTMLAudioElement | null = null;
let activeObjectUrl: string | null = null;
let activeAbortController: AbortController | null = null;
let activeRequestTimer: number | null = null;
let activeUtterance: SpeechSynthesisUtterance | null = null;
let fallbackSpeechTimer: number | null = null;
let lastSpeakAt = 0;
let lastSpeakKey = '';

function clearRequestTimer(): void {
  if (activeRequestTimer !== null) {
    window.clearTimeout(activeRequestTimer);
    activeRequestTimer = null;
  }
}

function clearFallbackSpeechTimer(): void {
  if (fallbackSpeechTimer !== null) {
    window.clearTimeout(fallbackSpeechTimer);
    fallbackSpeechTimer = null;
  }
}

function revokeActiveObjectUrl(): void {
  if (activeObjectUrl) {
    try {
      URL.revokeObjectURL(activeObjectUrl);
    } catch {
      // Ignore revoke errors
    }
    activeObjectUrl = null;
  }
}

function teardownAudioElement(audio: HTMLAudioElement | null): void {
  if (!audio) return;
  try {
    audio.onplaying = null;
    audio.onended = null;
    audio.onerror = null;
    audio.onloadedmetadata = null;
    audio.oncanplay = null;
    audio.pause();
    audio.currentTime = 0;
  } catch {
    // Ignore media teardown errors on engines without full support
  }
  try {
    audio.removeAttribute('src');
    audio.load();
  } catch {
    // Ignore unload errors
  }
}

function teardownActiveMedia(): void {
  clearRequestTimer();
  clearFallbackSpeechTimer();

  if (activeAbortController) {
    try {
      activeAbortController.abort();
    } catch {
      // Ignore abort errors
    }
    activeAbortController = null;
  }

  if (activeAudio) {
    const audio = activeAudio;
    activeAudio = null;
    teardownAudioElement(audio);
  }

  revokeActiveObjectUrl();
  activeUtterance = null;

  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore if speech synthesis is unavailable
    }
  }
}

/**
 * Immediately cancels any in-flight /api/tts fetch, stops active HTMLAudioElement
 * playback, revokes temporary object URLs, and cancels window.speechSynthesis.
 */
export function stopAllAudio(): void {
  activePlaybackId += 1;
  lastSpeakAt = 0;
  lastSpeakKey = '';
  if (typeof window === 'undefined') return;
  teardownActiveMedia();
}

function normalizeAccent(accent?: SpeakWordOptions['accent']): 'US' | 'UK' {
  if (!accent) return 'US';
  return accent.toLowerCase() === 'uk' ? 'UK' : 'US';
}

function normalizeRate(rate?: number): number {
  if (typeof rate === 'number' && Number.isFinite(rate)) {
    return Math.max(0.5, Math.min(1.5, rate));
  }
  return 0.95;
}

function playExternalAudioUrl(
  url: string,
  myId: number,
  rate: number
): Promise<boolean> {
  return new Promise((resolve) => {
    if (myId !== activePlaybackId) {
      resolve(false);
      return;
    }

    let settled = false;
    let audio: HTMLAudioElement;
    try {
      audio = new Audio();
      audio.preload = 'auto';
    } catch {
      resolve(false);
      return;
    }

    const finish = (ok: boolean, cleanupElement: boolean) => {
      if (settled) return;
      settled = true;
      clearRequestTimer();
      if (cleanupElement && activeAudio === audio) {
        activeAudio = null;
        teardownAudioElement(audio);
      }
      resolve(ok);
    };

    activeAudio = audio;
    activeRequestTimer = window.setTimeout(() => {
      if (myId !== activePlaybackId) {
        finish(false, true);
        return;
      }
      finish(false, true);
    }, EXTERNAL_AUDIO_TIMEOUT_MS);

    audio.onloadedmetadata = () => {
      if (myId !== activePlaybackId) {
        finish(false, true);
        return;
      }
      try {
        audio.playbackRate = rate;
      } catch {
        // Ignore engines that restrict playbackRate
      }
    };

    audio.onplaying = () => {
      if (myId !== activePlaybackId) {
        finish(false, true);
        return;
      }
      finish(true, false);
    };

    audio.onended = () => {
      if (activeAudio === audio) {
        activeAudio = null;
        teardownAudioElement(audio);
      }
      finish(true, false);
    };

    audio.onerror = () => {
      if (myId !== activePlaybackId) {
        finish(false, true);
        return;
      }
      finish(false, true);
    };

    try {
      audio.defaultPlaybackRate = rate;
      audio.playbackRate = rate;
      audio.src = url;
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.then === 'function') {
        playPromise
          .then(() => {
            if (myId !== activePlaybackId) {
              finish(false, true);
              return;
            }
            finish(true, false);
          })
          .catch(() => {
            finish(false, true);
          });
      }
    } catch {
      finish(false, true);
    }
  });
}

async function playServerTts(
  word: string,
  accent: 'US' | 'UK',
  rate: number,
  myId: number
): Promise<boolean> {
  if (myId !== activePlaybackId) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;

  const controller = new AbortController();
  activeAbortController = controller;
  const endpoint = `/api/tts?word=${encodeURIComponent(word)}&accent=${accent}`;

  let fetchTimer: number | null = window.setTimeout(() => {
    try {
      controller.abort();
    } catch {
      // Ignore abort errors
    }
  }, TTS_FETCH_TIMEOUT_MS);

  const clearFetchTimer = () => {
    if (fetchTimer !== null) {
      window.clearTimeout(fetchTimer);
      fetchTimer = null;
    }
  };

  let objectUrl: string | null = null;

  try {
    const res = await fetch(endpoint, { signal: controller.signal });
    clearFetchTimer();
    if (activeAbortController === controller) {
      activeAbortController = null;
    }
    if (myId !== activePlaybackId || !res.ok) return false;

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (contentType && !contentType.startsWith('audio/')) return false;

    const blob = await res.blob();
    if (myId !== activePlaybackId || blob.size <= 256) return false;

    objectUrl = URL.createObjectURL(blob);
    activeObjectUrl = objectUrl;

    return await new Promise<boolean>((resolve) => {
      if (myId !== activePlaybackId || !objectUrl) {
        if (objectUrl && activeObjectUrl === objectUrl) {
          revokeActiveObjectUrl();
        }
        resolve(false);
        return;
      }

      let settled = false;
      let audio: HTMLAudioElement;
      try {
        audio = new Audio();
        audio.preload = 'auto';
      } catch {
        if (activeObjectUrl === objectUrl) revokeActiveObjectUrl();
        resolve(false);
        return;
      }

      const finish = (ok: boolean, cleanup: boolean) => {
        if (settled) return;
        settled = true;
        clearRequestTimer();
        if (cleanup) {
          if (activeAudio === audio) {
            activeAudio = null;
            teardownAudioElement(audio);
          }
          if (activeObjectUrl === objectUrl) {
            revokeActiveObjectUrl();
          }
        }
        resolve(ok);
      };

      activeAudio = audio;
      activeRequestTimer = window.setTimeout(() => {
        finish(false, true);
      }, TTS_FETCH_TIMEOUT_MS);

      audio.onloadedmetadata = () => {
        if (myId !== activePlaybackId) {
          finish(false, true);
          return;
        }
        try {
          audio.playbackRate = rate;
        } catch {
          // Ignore playbackRate errors
        }
      };

      audio.onplaying = () => {
        if (myId !== activePlaybackId) {
          finish(false, true);
          return;
        }
        finish(true, false);
      };

      audio.onended = () => {
        if (activeAudio === audio) {
          activeAudio = null;
          teardownAudioElement(audio);
        }
        if (activeObjectUrl === objectUrl) {
          revokeActiveObjectUrl();
        }
        finish(true, false);
      };

      audio.onerror = () => {
        finish(false, true);
      };

      try {
        audio.defaultPlaybackRate = rate;
        audio.playbackRate = rate;
        audio.src = objectUrl;
        const playPromise = audio.play();
        if (playPromise && typeof playPromise.then === 'function') {
          playPromise
            .then(() => {
              if (myId !== activePlaybackId) {
                finish(false, true);
                return;
              }
              finish(true, false);
            })
            .catch(() => {
              finish(false, true);
            });
        }
      } catch {
        finish(false, true);
      }
    });
  } catch {
    clearFetchTimer();
    if (activeAbortController === controller) {
      activeAbortController = null;
    }
    if (objectUrl && activeObjectUrl === objectUrl) {
      revokeActiveObjectUrl();
    }
    return false;
  }
}

function speakWithWebSpeech(
  text: string,
  accent: 'US' | 'UK',
  rate: number,
  myId: number,
  _voiceGender?: 'female' | 'male'
): void {
  if (myId !== activePlaybackId) return;
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;

  try {
    const synth = window.speechSynthesis;
    const wasActive = synth.speaking || synth.pending;
    synth.cancel();
    if (synth.paused) {
      synth.resume();
    }

    const runSpeak = () => {
      if (myId !== activePlaybackId) return;
      try {
        const utter = new SpeechSynthesisUtterance(text);
        utter.lang = accent === 'UK' ? 'en-GB' : 'en-US';
        utter.rate = rate;
        const voices = synth.getVoices?.() || [];
        const preferredPattern = accent === 'UK' ? /^en[-_]GB/i : /^en[-_]US/i;
        const enVoice =
          voices.find((v) => preferredPattern.test(v.lang)) ||
          voices.find((v) => /^en/i.test(v.lang));
        if (enVoice) {
          utter.voice = enVoice;
        }
        activeUtterance = utter;
        utter.onend = () => {
          if (activeUtterance === utter) activeUtterance = null;
        };
        utter.onerror = () => {
          if (activeUtterance === utter) activeUtterance = null;
        };
        synth.speak(utter);
      } catch {
        // Ignore if speech synthesis is blocked
      }
    };

    clearFallbackSpeechTimer();
    // Small delay after cancel() avoids an Android Chrome / iOS Safari bug that drops new utterances.
    if (wasActive) {
      fallbackSpeechTimer = window.setTimeout(runSpeak, 65);
    } else {
      runSpeak();
    }
  } catch {
    // Ignore if speech synthesis is unavailable
  }
}

/**
 * Single-source pronunciation controller with strict sequential fallback:
 *   1. If `options.audioUrl` is provided, attempt ONLY that URL first.
 *   2. Otherwise (or if `audioUrl` fails while still active), fetch and play `/api/tts`.
 *   3. Only if `/api/tts` fails or the device is offline while still active, fall back
 *      to `window.speechSynthesis`.
 */
export function speakWord(text: string, options?: SpeakWordOptions): void {
  if (typeof window === 'undefined') return;
  const clean = text.trim();
  if (!clean) return;

  const accent = normalizeAccent(options?.accent);
  const rate = normalizeRate(options?.rate);
  const voiceGender = options?.voiceGender;
  const audioUrl = options?.audioUrl?.trim() || null;

  const now = Date.now();
  const speakKey = `${clean.toLowerCase()}|${accent}|${rate}|${audioUrl || ''}|${voiceGender || ''}`;
  if (now - lastSpeakAt < DUPLICATE_TRIGGER_WINDOW_MS && lastSpeakKey === speakKey) {
    return;
  }

  teardownActiveMedia();
  lastSpeakAt = now;
  lastSpeakKey = speakKey;
  const myId = ++activePlaybackId;

  const runSequence = async () => {
    if (myId !== activePlaybackId) return;

    // Offline fast-path: skip network audio and go directly to Web Speech API
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      speakWithWebSpeech(clean, accent, rate, myId, voiceGender);
      return;
    }

    // 1. External audio URL (when provided)
    if (audioUrl) {
      const ok = await playExternalAudioUrl(audioUrl, myId, rate);
      if (myId !== activePlaybackId || ok) return;
    }

    // 2. Same-origin /api/tts proxy
    const ttsOk = await playServerTts(clean, accent, rate, myId);
    if (myId !== activePlaybackId || ttsOk) return;

    // 3. Final fallback: browser Web Speech API
    speakWithWebSpeech(clean, accent, rate, myId, voiceGender);
  };

  void runSequence();
}
