export interface SpeakWordOptions {
  accent?: 'us' | 'uk' | 'US' | 'UK';
  rate?: number;
  voiceGender?: 'female' | 'male';
  audioUrl?: string | null;
}

const DUPLICATE_TRIGGER_WINDOW_MS = 180;
const TTS_FETCH_TIMEOUT_MS = 6500;
const EXTERNAL_AUDIO_TIMEOUT_MS = 12000;
const PLAYBACK_MAX_WAIT_MS = 15000;
const VOICES_WAIT_TIMEOUT_MS = 450;

const VOICE_CANDIDATES: Record<'us' | 'uk', Record<'female' | 'male', readonly string[]>> = {
  us: {
    female: [
      'samantha',
      'ava',
      'allison',
      'susan',
      'nicky',
      'zira',
      'aria',
      'jenny',
      'michelle',
      'sara',
      'google us english',
    ],
    male: [
      'aaron',
      'alex',
      'fred',
      'tom',
      'evan',
      'david',
      'mark',
      'guy',
      'andrew',
      'christopher',
      'eric',
    ],
  },
  uk: {
    female: [
      'martha',
      'serena',
      'kate',
      'stephanie',
      'fiona',
      'hazel',
      'sonia',
      'libby',
      'maisie',
      'google uk english female',
    ],
    male: [
      'daniel',
      'arthur',
      'oliver',
      'gordon',
      'george',
      'ryan',
      'thomas',
      'google uk english male',
    ],
  },
};

let activePlaybackId = 0;
let activeAudio: HTMLAudioElement | null = null;
let activeObjectUrl: string | null = null;
let activeAbortController: AbortController | null = null;
let activeRequestTimer: number | null = null;
let activeUtterance: SpeechSynthesisUtterance | null = null;
let fallbackSpeechTimer: number | null = null;
let activeSpeechCancelReject: (() => void) | null = null;
let activeAudioInterruptResolve: (() => void) | null = null;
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

  if (activeAudioInterruptResolve) {
    const interruptPending = activeAudioInterruptResolve;
    activeAudioInterruptResolve = null;
    interruptPending();
  }

  if (activeAudio) {
    const audio = activeAudio;
    activeAudio = null;
    teardownAudioElement(audio);
  }

  revokeActiveObjectUrl();

  if (activeSpeechCancelReject) {
    const cancelPending = activeSpeechCancelReject;
    activeSpeechCancelReject = null;
    cancelPending();
  }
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

function waitForVoices(myId: number): Promise<SpeechSynthesisVoice[]> {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return Promise.resolve([]);
  }
  const synth = window.speechSynthesis;
  const existing = synth.getVoices?.() || [];
  if (existing.length > 0) {
    return Promise.resolve(existing);
  }

  return new Promise((resolve) => {
    let done = false;
    let timer: number | null = null;

    const finish = () => {
      if (done) return;
      done = true;
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      try {
        synth.removeEventListener?.('voiceschanged', onVoicesChanged);
      } catch {
        // Ignore engines lacking removeEventListener
      }
      if (myId !== activePlaybackId) {
        resolve([]);
        return;
      }
      resolve(synth.getVoices?.() || []);
    };

    const onVoicesChanged = () => {
      const list = synth.getVoices?.() || [];
      if (list.length > 0) finish();
    };

    try {
      synth.addEventListener?.('voiceschanged', onVoicesChanged);
    } catch {
      // Fall through to bounded timeout
    }

    timer = window.setTimeout(finish, VOICES_WAIT_TIMEOUT_MS);
  });
}

function scoreVoiceMatch(
  voice: SpeechSynthesisVoice,
  accent: 'us' | 'uk',
  gender: 'female' | 'male'
): number {
  const nameLower = (voice.name || '').toLowerCase();
  const uriLower = (voice.voiceURI || '').toLowerCase();
  const langLower = (voice.lang || '').toLowerCase().replace(/_/g, '-');

  const isExactLocale = accent === 'uk' ? langLower === 'en-gb' || langLower.startsWith('en-gb-') : langLower === 'en-us' || langLower.startsWith('en-us-');
  if (!isExactLocale) return -1;

  const targetList = VOICE_CANDIDATES[accent][gender];
  const oppositeList = VOICE_CANDIDATES[accent][gender === 'female' ? 'male' : 'female'];

  let score = 0;

  // Reject explicit opposite gender hints
  const oppositeWord = gender === 'female' ? /\bmale\b/i : /\bfemale\b/i;
  if (oppositeWord.test(nameLower) && !(gender === 'female' && /\bfemale\b/i.test(nameLower))) {
    return -1;
  }

  // Exact/curated voice list match (highest priority)
  const targetIdx = targetList.findIndex((candidate) => {
    const escaped = candidate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`\\b${escaped}\\b`, 'i').test(nameLower) || nameLower.includes(candidate) || uriLower.includes(candidate);
  });
  if (targetIdx >= 0) {
    score = 1000 - targetIdx * 10;
  } else {
    // Reject known opposite-gender curated voices
    const oppositeIdx = oppositeList.findIndex((candidate) => {
      const escaped = candidate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`\\b${escaped}\\b`, 'i').test(nameLower);
    });
    if (oppositeIdx >= 0) return -1;

    // Secondary generic gender keyword match
    const targetWord = gender === 'female' ? /\bfemale\b|\bwoman\b/i : /\bmale\b|\bman\b/i;
    if (targetWord.test(nameLower)) {
      score = 400;
    } else {
      return -1;
    }
  }

  // Prefer higher-quality neural/enhanced/premium/natural voices
  if (/enhanced|premium|natural|neural|online/i.test(nameLower) || /premium|enhanced/i.test(uriLower)) {
    score += 40;
  }
  if (/compact/i.test(uriLower)) {
    score -= 20;
  }
  if (voice.localService) {
    score += 8;
  }

  return score;
}

/**
 * Picks the best matching native device voice for the requested accent & gender.
 * Returns null if no matching voice is available on the current device.
 */
export function pickDeviceVoice(
  accent: 'us' | 'uk',
  gender: 'female' | 'male',
  voicesOverride?: SpeechSynthesisVoice[]
): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = voicesOverride ?? (window.speechSynthesis.getVoices?.() || []);
  if (!voices.length) return null;

  let best: SpeechSynthesisVoice | null = null;
  let bestScore = -1;

  for (const voice of voices) {
    const score = scoreVoiceMatch(voice, accent, gender);
    if (score > bestScore) {
      bestScore = score;
      best = voice;
    }
  }

  return best;
}

function playExternalAudioUrl(
  url: string,
  myId: number,
  rate: number
): Promise<boolean> {
  return new Promise((resolve) => {
    if (myId !== activePlaybackId) {
      resolve(true);
      return;
    }

    let settled = false;
    let started = false;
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
      if (activeAudioInterruptResolve === onInterrupt) {
        activeAudioInterruptResolve = null;
      }
      if (cleanupElement && activeAudio === audio) {
        activeAudio = null;
        teardownAudioElement(audio);
      }
      resolve(ok);
    };

    const onInterrupt = () => finish(true, false);
    activeAudioInterruptResolve = onInterrupt;

    activeAudio = audio;
    activeRequestTimer = window.setTimeout(() => {
      finish(started, true);
    }, EXTERNAL_AUDIO_TIMEOUT_MS);

    audio.onloadedmetadata = () => {
      if (myId !== activePlaybackId) {
        finish(true, true);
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
        finish(true, true);
        return;
      }
      started = true;
    };

    audio.onended = () => {
      if (activeAudio === audio) {
        activeAudio = null;
        teardownAudioElement(audio);
      }
      finish(true, false);
    };

    audio.onerror = () => {
      // Never fall back to a second source if playback already started or was interrupted
      finish(started || myId !== activePlaybackId, true);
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
              finish(true, true);
              return;
            }
            started = true;
          })
          .catch(() => {
            finish(started || myId !== activePlaybackId, true);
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
      let started = false;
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
        if (activeAudioInterruptResolve === onInterrupt) {
          activeAudioInterruptResolve = null;
        }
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

      const onInterrupt = () => finish(true, false);
      activeAudioInterruptResolve = onInterrupt;

      activeAudio = audio;
      activeRequestTimer = window.setTimeout(() => {
        finish(started, true);
      }, PLAYBACK_MAX_WAIT_MS);

      audio.onloadedmetadata = () => {
        if (myId !== activePlaybackId) {
          finish(true, true);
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
          finish(true, true);
          return;
        }
        started = true;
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
        finish(started || myId !== activePlaybackId, true);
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
                finish(true, true);
                return;
              }
              started = true;
            })
            .catch(() => {
              finish(started || myId !== activePlaybackId, true);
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
  explicitVoice?: SpeechSynthesisVoice | null,
  voicesList?: SpeechSynthesisVoice[]
): Promise<boolean> {
  if (myId !== activePlaybackId) return Promise.resolve(false);
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return Promise.resolve(false);
  }

  return new Promise((resolve) => {
    let settled = false;
    let started = false;
    let safetyTimer: number | null = null;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      if (safetyTimer !== null) {
        window.clearTimeout(safetyTimer);
        safetyTimer = null;
      }
      if (activeSpeechCancelReject === cancelHandler) {
        activeSpeechCancelReject = null;
      }
      resolve(ok);
    };
    const cancelHandler = () => finish(true);
    activeSpeechCancelReject = cancelHandler;

    try {
      const synth = window.speechSynthesis;
      const wasActive = synth.speaking || synth.pending;
      synth.cancel();
      if (synth.paused) {
        synth.resume();
      }

      const runSpeak = () => {
        if (myId !== activePlaybackId) {
          finish(true);
          return;
        }
        try {
          const utter = new SpeechSynthesisUtterance(text);
          utter.lang = accent === 'UK' ? 'en-GB' : 'en-US';
          utter.rate = rate;

          if (explicitVoice) {
            utter.voice = explicitVoice;
          } else {
            const voices = voicesList ?? (synth.getVoices?.() || []);
            const preferredPattern = accent === 'UK' ? /^en[-_]GB/i : /^en[-_]US/i;
            const enVoice =
              voices.find((v) => preferredPattern.test(v.lang)) ||
              voices.find((v) => /^en/i.test(v.lang));
            if (enVoice) {
              utter.voice = enVoice;
            }
          }

          activeUtterance = utter;
          utter.onstart = () => {
            if (myId !== activePlaybackId) {
              finish(true);
              return;
            }
            started = true;
          };
          utter.onend = () => {
            if (activeUtterance === utter) activeUtterance = null;
            finish(true);
          };
          utter.onerror = (ev) => {
            if (activeUtterance === utter) activeUtterance = null;
            const errType = (ev as SpeechSynthesisErrorEvent | undefined)?.error;
            // Interrupted/canceled or post-start errors must never trigger fallback
            if (started || myId !== activePlaybackId || errType === 'interrupted' || errType === 'canceled') {
              finish(true);
              return;
            }
            finish(false);
          };

          synth.speak(utter);
          // Safety bound in case a browser engine fails to emit onend
          safetyTimer = window.setTimeout(() => {
            if (!settled) {
              finish(true);
            }
          }, PLAYBACK_MAX_WAIT_MS);
        } catch {
          finish(false);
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
      finish(false);
    }
  });
}

/**
 * Single-source pronunciation controller with strict sequential fallback (never parallel):
 *   1. When `voiceGender` is set and a matching native device voice exists via
 *      `pickDeviceVoice(accent, voiceGender)`, speak ONLY via `window.speechSynthesis`.
 *   2. Otherwise (or if gendered speech errors while still active), fall back sequentially:
 *      `audioUrl` (if provided) -> `/api/tts` -> default `window.speechSynthesis`.
 *
 * Returns a Promise<void> that resolves once playback completes (or immediately if interrupted).
 */
export function speakWord(text: string, options?: SpeakWordOptions): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  const clean = text.trim();
  if (!clean) return Promise.resolve();

  const accent = normalizeAccent(options?.accent);
  const accentKey: 'us' | 'uk' = accent === 'UK' ? 'uk' : 'us';
  const rate = normalizeRate(options?.rate);
  const voiceGender = options?.voiceGender;
  const audioUrl = options?.audioUrl?.trim() || null;

  const now = Date.now();
  const speakKey = `${clean.toLowerCase()}|${accent}|${rate}|${audioUrl || ''}|${voiceGender || ''}`;
  if (now - lastSpeakAt < DUPLICATE_TRIGGER_WINDOW_MS && lastSpeakKey === speakKey) {
    return Promise.resolve();
  }

  teardownActiveMedia();
  lastSpeakAt = now;
  lastSpeakKey = speakKey;
  const myId = ++activePlaybackId;

  const runSequence = async (): Promise<void> => {
    if (myId !== activePlaybackId) return;

    // 1. Prefer gender-matched native device voice via window.speechSynthesis
    let cachedVoices: SpeechSynthesisVoice[] | undefined;
    if (voiceGender && 'speechSynthesis' in window) {
      cachedVoices = await waitForVoices(myId);
      if (myId !== activePlaybackId) return;

      const matchedVoice = pickDeviceVoice(accentKey, voiceGender, cachedVoices);
      if (matchedVoice) {
        const spokeOk = await speakWithWebSpeech(
          clean,
          accent,
          rate,
          myId,
          matchedVoice,
          cachedVoices
        );
        if (myId !== activePlaybackId || spokeOk) return;
      }
    }

    // Offline fast-path: skip network requests and use default Web Speech API
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      await speakWithWebSpeech(clean, accent, rate, myId, null, cachedVoices);
      return;
    }

    // 2a. External dictionary audio URL (when provided)
    if (audioUrl) {
      const ok = await playExternalAudioUrl(audioUrl, myId, rate);
      if (myId !== activePlaybackId || ok) return;
    }

    // 2b. Same-origin /api/tts proxy
    const ttsOk = await playServerTts(clean, accent, rate, myId);
    if (myId !== activePlaybackId || ttsOk) return;

    // 3. Final fallback: default browser Web Speech API
    await speakWithWebSpeech(clean, accent, rate, myId, null, cachedVoices);
  };

  return runSequence().catch(() => {});
}
