import type { DictionaryResult } from '../types/vocab';

export function categoryHue(name: string): number {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  return Math.abs(hash) % 360;
}

export function parseBulkLine(line: string): { word: string; meaning: string } | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  const delims = [' - ', ' – ', ' — ', ':', '،', ',', '-'];
  for (const d of delims) {
    const idx = trimmed.indexOf(d);
    if (idx > 0 && idx < trimmed.length - d.length) {
      const word = trimmed.slice(0, idx).trim();
      const meaning = trimmed.slice(idx + d.length).trim();
      if (word && meaning) return { word, meaning };
    }
  }
  return null;
}

let sharedAudio: HTMLAudioElement | null = null;
let activeUtterance: SpeechSynthesisUtterance | null = null;
let fallbackSpeechTimer: number | null = null;

function fallbackWebSpeech(clean: string): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    const synth = window.speechSynthesis;
    const wasActive = synth.speaking || synth.pending;
    if (wasActive) {
      synth.cancel();
    }
    if (synth.paused) {
      synth.resume();
    }

    const runSpeak = () => {
      try {
        const utter = new SpeechSynthesisUtterance(clean);
        utter.lang = 'en-US';
        utter.rate = 0.92;
        const voices = synth.getVoices?.() || [];
        const enVoice =
          voices.find((v) => /^en[-_]US/i.test(v.lang)) ||
          voices.find((v) => /^en/i.test(v.lang));
        if (enVoice) {
          utter.voice = enVoice;
        }
        // Keep strong ref so mobile WebKit/Blink doesn't GC utterance mid-speech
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

    if (fallbackSpeechTimer) {
      window.clearTimeout(fallbackSpeechTimer);
      fallbackSpeechTimer = null;
    }

    // Small delay after cancel() avoids a Chrome Android / iOS Safari bug that drops new utterances
    if (wasActive) {
      fallbackSpeechTimer = window.setTimeout(runSpeak, 65);
    } else {
      runSpeak();
    }
  } catch {
    // Ignore if speech synthesis is unavailable
  }
}

export function speakWord(word: string): void {
  if (typeof window === 'undefined') return;
  const clean = word.trim();
  if (!clean) return;

  try {
    if (!sharedAudio) {
      sharedAudio = new Audio();
      sharedAudio.preload = 'auto';
    }

    const audio = sharedAudio;
    let fellBack = false;
    const triggerFallback = () => {
      if (fellBack) return;
      fellBack = true;
      fallbackWebSpeech(clean);
    };

    audio.pause();
    audio.onended = null;
    audio.onerror = triggerFallback;
    audio.src = `/api/tts?word=${encodeURIComponent(clean)}`;

    // Call .play() synchronously inside the user tap/click handler so iOS Safari allows playback
    const playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        triggerFallback();
      });
    }
  } catch {
    fallbackWebSpeech(clean);
  }
}

export async function lookupEnglishWord(word: string): Promise<DictionaryResult> {
  const res = await fetch(
    'https://api.dictionaryapi.dev/api/v2/entries/en/' + encodeURIComponent(word.trim())
  );
  if (!res.ok) {
    throw new Error('NOT_FOUND');
  }
  const data = await res.json();
  const entry = data?.[0];
  const definitions: Array<{ partOfSpeech: string; definition: string }> = [];
  const seenDefs = new Set<string>();
  const synonyms = new Set<string>();

  const phonetics = Array.isArray(entry?.phonetics) ? entry.phonetics : [];
  const phoneticText =
    entry?.phonetic ||
    phonetics.find((p: { text?: string }) => p?.text)?.text ||
    undefined;
  const audioUrl =
    phonetics.find((p: { audio?: string }) => p?.audio)?.audio || undefined;

  (entry?.meanings || []).forEach(
    (m: {
      partOfSpeech?: string;
      synonyms?: string[];
      definitions?: Array<{ definition?: string; synonyms?: string[] }>;
    }) => {
      (m.synonyms || []).forEach((s) => synonyms.add(s));
      (m.definitions || []).slice(0, 2).forEach((d) => {
        if (!d.definition) return;
        const pos = m.partOfSpeech || 'word';
        const key = pos + ':' + d.definition;
        if (!seenDefs.has(key)) {
          seenDefs.add(key);
          definitions.push({ partOfSpeech: pos, definition: d.definition });
        }
        (d.synonyms || []).forEach((s) => synonyms.add(s));
      });
    }
  );

  return {
    phonetic: phoneticText,
    audioUrl,
    definitions,
    synonyms: Array.from(synonyms).slice(0, 12),
  };
}
