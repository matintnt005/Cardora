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

export function speakWord(word: string): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  const clean = word.trim();
  if (!clean) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(clean);
    utter.lang = 'en-US';
    utter.rate = 0.92;
    window.speechSynthesis.speak(utter);
  } catch {
    // Ignore if speech synthesis is unavailable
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
