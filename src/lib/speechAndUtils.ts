import {
  MASTERY_THRESHOLD,
  type DailyStudyMergeInput,
  type DailyStudyRecord,
  type DictionaryResult,
  type StudyPrefs,
  type VocabCard,
} from '../types/vocab';
import {
  isMeaningAnswerMatch,
  joinMeanings,
  mergeMeanings,
  splitMeanings,
} from './meanings';

export type { DailyStudyMergeInput, DailyStudyRecord, StudyPrefs };
export { isMeaningAnswerMatch, joinMeanings, mergeMeanings, splitMeanings };

const DAY_MS = 24 * 60 * 60 * 1000;
export const SRS_STAGE_INTERVAL_DAYS = [1, 3, 7, 14, 30] as const;

export function categoryHue(name: string): number {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  return Math.abs(hash) % 360;
}

const HAS_PERSIAN_ARABIC_RE = /[\u0600-\u06FF]/;
const HAS_LATIN_RE = /[A-Za-z]/;

function isMixedScript(left: string, right: string): boolean {
  const leftFa = HAS_PERSIAN_ARABIC_RE.test(left);
  const leftEn = HAS_LATIN_RE.test(left);
  const rightFa = HAS_PERSIAN_ARABIC_RE.test(right);
  const rightEn = HAS_LATIN_RE.test(right);
  return (
    (leftEn && !leftFa && rightFa && !rightEn) ||
    (leftFa && !leftEn && rightEn && !rightFa)
  );
}

const SYN_TAG_RE = /^(?:syn|synonyms?|مترادف|هم‌معنی|هم معنی)\s*[:：]\s*(.*)$/i;
const ANT_TAG_RE = /^(?:ant|antonyms?|متضاد)\s*[:：]\s*(.*)$/i;
const CAT_TAG_RE = /^(?:cat|category|دسته|دسته‌بندی|دسته بندی)\s*[:：]\s*(.*)$/i;
const MEAN_TAG_RE = /^(?:mean|meanings?|معنی|معانی)\s*[:：]\s*(.*)$/i;

function matchTaggedSegment(
  seg: string
): { kind: 'syn' | 'ant' | 'cat' | 'mean'; value: string } | null {
  const syn = seg.match(SYN_TAG_RE);
  if (syn) return { kind: 'syn', value: syn[1].trim() };
  const ant = seg.match(ANT_TAG_RE);
  if (ant) return { kind: 'ant', value: ant[1].trim() };
  const cat = seg.match(CAT_TAG_RE);
  if (cat) return { kind: 'cat', value: cat[1].trim() };
  const mean = seg.match(MEAN_TAG_RE);
  if (mean) return { kind: 'mean', value: mean[1].trim() };
  return null;
}

/**
 * Extract (word, meaning) from a single line or first pipe column using strict priority:
 * 1. Spaced dash (" - ", " – ", " — ")
 * 2. Colon (":", "：") or equals ("=") (ignoring explicit tag prefixes)
 * 3. Unspaced en-dash / em-dash ("–", "—")
 * 4. Unspaced hyphen ("-") ONLY when mixed-script (e.g. happy-شاد) or no comma follows
 * 5. Last resort: first comma (",", "،") — keeping everything after as the multi-meaning block
 */
export function parseBulkLine(line: string): { word: string; meaning: string } | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  // Priority 1: Spaced dash
  for (const d of [' - ', ' – ', ' — ']) {
    const idx = trimmed.indexOf(d);
    if (idx > 0 && idx < trimmed.length - d.length) {
      const word = trimmed.slice(0, idx).trim();
      const meaning = trimmed.slice(idx + d.length).trim();
      if (word && meaning) return { word, meaning };
    }
  }

  // Priority 2: Colon or equals (skip if whole line is a tag prefix like syn: ...)
  if (!matchTaggedSegment(trimmed)) {
    for (const d of [':', '：', '=']) {
      const idx = trimmed.indexOf(d);
      if (idx > 0 && idx < trimmed.length - d.length) {
        const word = trimmed.slice(0, idx).trim();
        const meaning = trimmed.slice(idx + d.length).trim();
        if (word && meaning) return { word, meaning };
      }
    }
  }

  // Priority 3: Unspaced en-dash / em-dash
  for (const d of ['–', '—']) {
    const idx = trimmed.indexOf(d);
    if (idx > 0 && idx < trimmed.length - d.length) {
      const word = trimmed.slice(0, idx).trim();
      const meaning = trimmed.slice(idx + d.length).trim();
      if (word && meaning) return { word, meaning };
    }
  }

  // Priority 4: Unspaced hyphen ONLY when it won't break hyphenated words like "well-known, معروف"
  const hyphenIdx = trimmed.indexOf('-');
  if (hyphenIdx > 0 && hyphenIdx < trimmed.length - 1) {
    const word = trimmed.slice(0, hyphenIdx).trim();
    const meaning = trimmed.slice(hyphenIdx + 1).trim();
    const hasCommaAfter = /[,،;؛]/.test(meaning);
    if (word && meaning && (isMixedScript(word, meaning) || !hasCommaAfter)) {
      return { word, meaning };
    }
  }

  // Priority 5 (last resort): First comma or Persian virgool
  let commaIdx = -1;
  const engComma = trimmed.indexOf(',');
  const faComma = trimmed.indexOf('،');
  if (engComma > 0 && faComma > 0) commaIdx = Math.min(engComma, faComma);
  else commaIdx = engComma > 0 ? engComma : faComma;

  if (commaIdx > 0 && commaIdx < trimmed.length - 1) {
    const word = trimmed.slice(0, commaIdx).trim();
    const meaning = trimmed.slice(commaIdx + 1).trim();
    if (word && meaning) return { word, meaning };
  }

  return null;
}

export interface ParsedBulkEntry {
  word: string;
  meaning: string;
  meanings: string[];
  synonyms: string[];
  antonyms: string[];
  category: string | null;
  hasInlineCategory: boolean;
}

function splitWordList(raw: string, max: number): string[] {
  if (!raw.trim()) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,،;؛/]/)) {
    const clean = part.replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= max) break;
  }
  return out;
}

export function parseBulkEntry(
  line: string,
  defaultCategory: string | null = null
): ParsedBulkEntry | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  const cleanDefaultCat = defaultCategory?.trim()
    ? defaultCategory.trim().slice(0, 60)
    : null;

  const hasPipe = trimmed.includes('|');
  const hasTab = !hasPipe && trimmed.includes('\t');

  if (hasPipe || hasTab) {
    const sep = hasPipe ? '|' : '\t';
    const rawSegs = trimmed.split(sep).map((s) => s.trim());
    if (rawSegs.length < 2) return null;

    // Detect if any segment after index 0 uses an explicit tag prefix (syn:, ant:, cat:, mean:)
    const hasTaggedSeg = rawSegs.slice(1).some((seg) => matchTaggedSegment(seg) !== null);

    let word = '';
    let meaningParts: string[] = [];
    let synList: string[] = [];
    let antList: string[] = [];
    let inlineCat: string | null = null;

    if (hasTaggedSeg) {
      const firstSeg = rawSegs[0];
      const secondIsTag = matchTaggedSegment(rawSegs[1]) !== null;
      let tagStartIdx = 1;

      const firstPair = parseBulkLine(firstSeg);
      if (firstPair && secondIsTag) {
        word = firstPair.word;
        meaningParts.push(firstPair.meaning);
        tagStartIdx = 1;
      } else if (secondIsTag) {
        word = firstSeg;
        tagStartIdx = 1;
      } else {
        word = firstSeg;
        if (rawSegs[1]) meaningParts.push(rawSegs[1]);
        tagStartIdx = 2;
      }

      for (let i = tagStartIdx; i < rawSegs.length; i += 1) {
        const seg = rawSegs[i];
        if (!seg) continue;
        const tagged = matchTaggedSegment(seg);
        if (tagged) {
          if (tagged.kind === 'syn') {
            synList = splitWordList([...synList, tagged.value].join(','), 24);
          } else if (tagged.kind === 'ant') {
            antList = splitWordList([...antList, tagged.value].join(','), 16);
          } else if (tagged.kind === 'cat' && tagged.value) {
            inlineCat = tagged.value.slice(0, 60);
          } else if (tagged.kind === 'mean' && tagged.value) {
            meaningParts.push(tagged.value);
          }
        }
      }
    } else {
      // Positional columns: word | meaning1, meaning2 | syn1, syn2 | ant1, ant2 | category
      // Also support mixed format if col 0 has "word - meaning" and col 1 looks like empty/extra
      const firstPair = rawSegs.length === 2 ? parseBulkLine(rawSegs[0]) : null;
      if (firstPair && !rawSegs[1]) {
        word = firstPair.word;
        meaningParts.push(firstPair.meaning);
      } else {
        word = rawSegs[0] || '';
        if (rawSegs[1]) meaningParts.push(rawSegs[1]);
      }
      if (rawSegs[2]) synList = splitWordList(rawSegs[2], 24);
      if (rawSegs[3]) antList = splitWordList(rawSegs[3], 16);
      if (rawSegs[4]) inlineCat = rawSegs[4].slice(0, 60);
    }

    word = word.replace(/\s+/g, ' ').trim();
    const meanings = splitMeanings(meaningParts.join('\n'));
    const meaning = joinMeanings(meanings);
    if (!word || word.length > 200 || meaning.length > 800) return null;

    const hasEnrichment = Boolean(
      synList.length > 0 || antList.length > 0 || inlineCat
    );
    if (!meaning && !hasEnrichment) return null;

    return {
      word,
      meaning,
      meanings,
      synonyms: synList,
      antonyms: antList,
      category: inlineCat || cleanDefaultCat,
      hasInlineCategory: Boolean(inlineCat),
    };
  }

  const simple = parseBulkLine(trimmed);
  if (!simple || simple.word.length > 200 || simple.meaning.length > 800) {
    return null;
  }

  const meanings = splitMeanings(simple.meaning);
  const normalizedMeaning = joinMeanings(meanings);
  if (!normalizedMeaning) return null;

  return {
    word: simple.word,
    meaning: normalizedMeaning,
    meanings,
    synonyms: [],
    antonyms: [],
    category: cleanDefaultCat,
    hasInlineCategory: false,
  };
}

let sharedAudio: HTMLAudioElement | null = null;
let activeUtterance: SpeechSynthesisUtterance | null = null;
let fallbackSpeechTimer: number | null = null;

export interface SpeakWordOptions {
  accent?: 'US' | 'UK';
  rate?: number;
  preferredAudioUrl?: string;
  usAudioUrl?: string;
  ukAudioUrl?: string;
}

function fallbackWebSpeech(
  clean: string,
  accent: 'US' | 'UK' = 'US',
  rate = 0.95
): void {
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
        utter.lang = accent === 'UK' ? 'en-GB' : 'en-US';
        utter.rate = Math.max(0.5, Math.min(1.5, rate));
        const voices = synth.getVoices?.() || [];
        const preferredPattern = accent === 'UK' ? /^en[-_]GB/i : /^en[-_]US/i;
        const enVoice =
          voices.find((v) => preferredPattern.test(v.lang)) ||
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

export function speakWord(word: string, options?: SpeakWordOptions): void {
  if (typeof window === 'undefined') return;
  const clean = word.trim();
  if (!clean) return;

  const accent: 'US' | 'UK' = options?.accent === 'UK' ? 'UK' : 'US';
  const rate =
    typeof options?.rate === 'number' && Number.isFinite(options.rate)
      ? Math.max(0.5, Math.min(1.5, options.rate))
      : 0.95;

  // Offline fast-path: go straight to Web Speech API
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    fallbackWebSpeech(clean, accent, rate);
    return;
  }

  // Pick the best accent-specific URL when provided
  const rawPreferred =
    accent === 'UK'
      ? options?.ukAudioUrl || options?.preferredAudioUrl
      : options?.usAudioUrl || options?.preferredAudioUrl;
  const preferredUrl = rawPreferred?.trim();
  const hasUkPreferred = Boolean(
    options?.ukAudioUrl?.trim() || (preferredUrl && /[-_]uk(\.|\b|-)/i.test(preferredUrl))
  );
  const hasUsPreferred = Boolean(
    options?.usAudioUrl?.trim() || (preferredUrl && !/[-_]uk(\.|\b|-)/i.test(preferredUrl))
  );
  if (accent === 'UK' && !hasUkPreferred && 'speechSynthesis' in window) {
    const voices = window.speechSynthesis.getVoices?.() || [];
    if (voices.some((v) => /^en[-_]GB/i.test(v.lang))) {
      fallbackWebSpeech(clean, 'UK', rate);
      return;
    }
  }

  const ttsEndpoint = `/api/tts?word=${encodeURIComponent(clean)}&accent=${accent}`;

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
      fallbackWebSpeech(clean, accent, rate);
    };

    audio.pause();
    audio.onended = null;
    audio.onerror = null;
    audio.onloadedmetadata = null;
    audio.onloadedmetadata = () => {
      try {
        audio.playbackRate = rate;
      } catch {
        // Ignore playbackRate errors on unsupported engines
      }
    };
    audio.onerror = triggerFallback;
    audio.defaultPlaybackRate = rate;
    audio.playbackRate = rate;
    const usePreferred = Boolean(
      preferredUrl && ((accent === 'UK' && hasUkPreferred) || (accent === 'US' && hasUsPreferred))
    );
    audio.src = usePreferred ? preferredUrl! : ttsEndpoint;

    // Call .play() synchronously inside the user tap/click handler so iOS Safari allows playback
    const playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        if (usePreferred) {
          // Retry server TTS before Web Speech fallback if external audio URL failed
          try {
            audio.onerror = triggerFallback;
            audio.defaultPlaybackRate = rate;
            audio.playbackRate = rate;
            audio.src = ttsEndpoint;
            const retry = audio.play();
            if (retry && typeof retry.catch === 'function') {
              retry.catch(() => triggerFallback());
            }
            return;
          } catch {
            // Fall through to triggerFallback
          }
        }
        triggerFallback();
      });
    }
  } catch {
    fallbackWebSpeech(clean, accent, rate);
  }
}

export function highlightWordInExample(
  example: string,
  word: string
): Array<{ text: string; match: boolean }> {
  const cleanWord = word.trim();
  if (!cleanWord || !example) {
    return [{ text: example, match: false }];
  }
  const escaped = cleanWord.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const hasWordBoundary = /^[a-z0-9]/i.test(cleanWord) && /[a-z0-9]$/i.test(cleanWord);
  const regex = new RegExp(
    hasWordBoundary ? `(\\b${escaped}\\b)` : `(${escaped})`,
    'gi'
  );
  const parts = example.split(regex);
  if (parts.length <= 1) {
    return [{ text: example, match: false }];
  }
  return parts
    .filter((p) => p.length > 0)
    .map((part) => ({
      text: part,
      match: part.toLowerCase() === cleanWord.toLowerCase(),
    }));
}

export type NewCardsPerDay = 5 | 10 | 15 | 20 | 30;
export const NEW_CARDS_PER_DAY_OPTIONS: readonly NewCardsPerDay[] = [5, 10, 15, 20, 30];
export const DEFAULT_NEW_CARDS_PER_DAY: NewCardsPerDay = 15;

export interface UserStudyStats {
  date: string;
  completedToday: number;
  newStudiedToday: number;
  scheduledReviewedToday: number;
  masteredToday: number;
  streak: number;
  lastActiveDate: string | null;
  dailyHistory: Record<string, DailyStudyRecord>;
}

export function toLocalDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function loadNewCardsPerDay(): NewCardsPerDay {
  if (typeof window === 'undefined') return DEFAULT_NEW_CARDS_PER_DAY;
  const raw = Number(localStorage.getItem('cardio_new_per_day'));
  if (raw === 5 || raw === 10 || raw === 15 || raw === 20 || raw === 30) {
    return raw;
  }
  return DEFAULT_NEW_CARDS_PER_DAY;
}

export function saveNewCardsPerDay(value: NewCardsPerDay): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem('cardio_new_per_day', String(value));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadBonusNewQuota(uid: string | null): number {
  if (!uid || typeof window === 'undefined') return 0;
  const today = toLocalDateKey();
  try {
    const raw = localStorage.getItem(`cardio_bonus_new_${uid}`);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as { date?: unknown; extraQuota?: unknown };
    if (parsed.date !== today) return 0;
    return typeof parsed.extraQuota === 'number' && Number.isFinite(parsed.extraQuota)
      ? Math.max(0, Math.floor(parsed.extraQuota))
      : 0;
  } catch {
    return 0;
  }
}

export function addBonusNewQuota(uid: string | null, delta: number): number {
  const today = toLocalDateKey();
  const next = loadBonusNewQuota(uid) + Math.max(0, Math.floor(delta));
  if (uid && typeof window !== 'undefined') {
    try {
      localStorage.setItem(
        `cardio_bonus_new_${uid}`,
        JSON.stringify({ date: today, extraQuota: next })
      );
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}

export function loadHeroCtaDismissedToday(uid: string | null): boolean {
  if (!uid || typeof window === 'undefined') return false;
  try {
    return localStorage.getItem(`cardio_hero_cta_dismissed_${uid}`) === toLocalDateKey();
  } catch {
    return false;
  }
}

export function dismissHeroCtaToday(uid: string | null): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    localStorage.setItem(`cardio_hero_cta_dismissed_${uid}`, toLocalDateKey());
  } catch {
    // Ignore storage quota errors
  }
}

const MAX_DAILY_WORD_IDS = 500;

export function mergeWordIds(a?: string[], b?: string[], max = MAX_DAILY_WORD_IDS): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const pushList = (list?: string[]) => {
    if (!Array.isArray(list)) return;
    for (const raw of list) {
      if (typeof raw !== 'string') continue;
      const id = raw.trim();
      if (!id || id.length > 160 || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
      if (out.length >= max) return;
    }
  };
  pushList(a);
  if (out.length < max) pushList(b);
  return out;
}

function sanitizeDailyRecord(raw: unknown, fallbackGoal: number): DailyStudyRecord {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Partial<DailyStudyRecord>;
  const reviewed = typeof rec.reviewed === 'number' && Number.isFinite(rec.reviewed) ? Math.max(0, Math.floor(rec.reviewed)) : 0;
  const scheduled = typeof rec.scheduled === 'number' && Number.isFinite(rec.scheduled) ? Math.max(0, Math.floor(rec.scheduled)) : 0;
  const newWords = typeof rec.newWords === 'number' && Number.isFinite(rec.newWords) ? Math.max(0, Math.floor(rec.newWords)) : 0;
  const goalAtTime =
    typeof rec.goalAtTime === 'number' && Number.isFinite(rec.goalAtTime) && rec.goalAtTime > 0
      ? Math.floor(rec.goalAtTime)
      : fallbackGoal;
  const extraNew =
    typeof rec.extraNew === 'number' && Number.isFinite(rec.extraNew)
      ? Math.max(0, Math.floor(rec.extraNew))
      : Math.max(0, newWords - goalAtTime);
  const mastered = typeof rec.mastered === 'number' && Number.isFinite(rec.mastered) ? Math.max(0, Math.floor(rec.mastered)) : 0;
  const wordIds = mergeWordIds(rec.wordIds);
  const updatedAt =
    typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt) && rec.updatedAt >= 0
      ? Math.floor(rec.updatedAt)
      : 0;
  return { reviewed, scheduled, newWords, extraNew, goalAtTime, mastered, wordIds, updatedAt };
}

export function computeStreakFromHistory(
  dailyHistory: Record<string, DailyStudyRecord>,
  todayKey: string = toLocalDateKey()
): { streak: number; lastActiveDate: string | null } {
  const activeDates = Object.entries(dailyHistory)
    .filter(([key, rec]) => /^\d{4}-\d{2}-\d{2}$/.test(key) && rec && rec.reviewed > 0)
    .map(([key]) => key)
    .sort();
  if (activeDates.length === 0) {
    return { streak: 0, lastActiveDate: null };
  }
  const lastActiveDate = activeDates[activeDates.length - 1];
  const activeSet = new Set(activeDates);

  const [ty, tm, td] = todayKey.split('-').map(Number);
  const cursor = new Date(ty, (tm || 1) - 1, td || 1);
  if (!activeSet.has(todayKey)) {
    cursor.setDate(cursor.getDate() - 1);
    if (!activeSet.has(toLocalDateKey(cursor))) {
      return { streak: 0, lastActiveDate };
    }
  }

  let streak = 0;
  while (activeSet.has(toLocalDateKey(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
    if (streak > 3650) break;
  }
  return { streak, lastActiveDate };
}

export function buildStudyStatsFromHistory(
  dailyHistory: Record<string, DailyStudyRecord> | undefined,
  todayKey: string = toLocalDateKey()
): UserStudyStats {
  const safeHistory = pruneDailyHistory(dailyHistory || {}, todayKey);
  const todayRec = safeHistory[todayKey];
  const { streak, lastActiveDate } = computeStreakFromHistory(safeHistory, todayKey);
  return {
    date: todayKey,
    completedToday: todayRec?.reviewed ?? 0,
    newStudiedToday: todayRec?.newWords ?? 0,
    scheduledReviewedToday: todayRec?.scheduled ?? 0,
    masteredToday: todayRec?.mastered ?? 0,
    streak,
    lastActiveDate,
    dailyHistory: safeHistory,
  };
}

export function mergeDailyHistories(
  localHistory: Record<string, DailyStudyRecord> | undefined,
  serverHistory: Record<string, DailyStudyRecord> | undefined,
  fallbackGoal: number = DEFAULT_NEW_CARDS_PER_DAY
): {
  merged: Record<string, DailyStudyRecord>;
  changedDays: DailyStudyMergeInput[];
  hasLocalNewer: boolean;
} {
  const todayKey = toLocalDateKey();
  const local = pruneDailyHistory(localHistory || {}, todayKey);
  const server = pruneDailyHistory(serverHistory || {}, todayKey);
  const allKeys = new Set([...Object.keys(local), ...Object.keys(server)]);
  const merged: Record<string, DailyStudyRecord> = {};
  const changedDays: DailyStudyMergeInput[] = [];

  for (const key of allKeys) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) continue;
    const lr = local[key] ? sanitizeDailyRecord(local[key], fallbackGoal) : undefined;
    const sr = server[key] ? sanitizeDailyRecord(server[key], fallbackGoal) : undefined;

    if (lr && !sr) {
      merged[key] = lr;
      if (lr.reviewed > 0 || lr.mastered > 0 || (lr.wordIds && lr.wordIds.length > 0)) {
        changedDays.push({
          dateKey: key,
          reviewed: lr.reviewed,
          scheduled: lr.scheduled,
          newWords: lr.newWords,
          extraNew: lr.extraNew,
          goalAtTime: lr.goalAtTime,
          mastered: lr.mastered,
          wordIds: lr.wordIds || [],
          updatedAt: lr.updatedAt || Date.now(),
        });
      }
      continue;
    }

    if (sr && !lr) {
      merged[key] = sr;
      continue;
    }

    if (!lr || !sr) continue;
    const reviewed = Math.max(lr.reviewed, sr.reviewed);
    const scheduled = Math.max(lr.scheduled, sr.scheduled);
    const newWords = Math.max(lr.newWords, sr.newWords);
    const mastered = Math.max(lr.mastered, sr.mastered);
    const wordIds = mergeWordIds(sr.wordIds, lr.wordIds);
    const lrTs = lr.updatedAt || 0;
    const srTs = sr.updatedAt || 0;
    const goalAtTime = lrTs >= srTs ? lr.goalAtTime : sr.goalAtTime;
    const extraNew = Math.max(0, newWords - goalAtTime);
    const updatedAt = Math.max(lrTs, srTs);

    merged[key] = {
      reviewed,
      scheduled,
      newWords,
      extraNew,
      goalAtTime,
      mastered,
      wordIds,
      updatedAt,
    };

    const serverWordIdCount = sr.wordIds?.length ?? 0;
    const localHasMore =
      lr.reviewed > sr.reviewed ||
      lr.scheduled > sr.scheduled ||
      lr.newWords > sr.newWords ||
      lr.mastered > sr.mastered ||
      wordIds.length > serverWordIdCount;
    if (localHasMore) {
      changedDays.push({
        dateKey: key,
        reviewed,
        scheduled,
        newWords,
        extraNew,
        goalAtTime,
        mastered,
        wordIds,
        updatedAt: updatedAt || Date.now(),
      });
    }
  }

  return {
    merged,
    changedDays: changedDays.slice(0, 120),
    hasLocalNewer: changedDays.length > 0,
  };
}

export function saveStudyStatsToLocal(uid: string | null, stats: UserStudyStats): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    localStorage.setItem(`cardio_study_stats_${uid}`, JSON.stringify(stats));
  } catch {
    // Ignore storage quota errors
  }
}

export function readLocalStudyPrefsForMigration(uid: string | null): StudyPrefs {
  if (typeof window === 'undefined') return {};
  const prefs: StudyPrefs = {};
  try {
    const rawNew = localStorage.getItem('cardio_new_per_day');
    if (rawNew !== null) {
      const n = Number(rawNew);
      if (n === 5 || n === 10 || n === 15 || n === 20 || n === 30) {
        prefs.newCardsPerDay = n;
      }
    }
  } catch {
    // Ignore
  }
  if (!uid) return prefs;
  try {
    const rawBonus = localStorage.getItem(`cardio_bonus_new_${uid}`);
    if (rawBonus) {
      const parsed = JSON.parse(rawBonus) as { date?: unknown; extraQuota?: unknown };
      if (typeof parsed.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.date)) {
        prefs.bonusNewDate = parsed.date;
        prefs.bonusNewQuota =
          typeof parsed.extraQuota === 'number' && Number.isFinite(parsed.extraQuota)
            ? Math.max(0, Math.floor(parsed.extraQuota))
            : 0;
      }
    }
  } catch {
    // Ignore
  }
  try {
    const rawHero = localStorage.getItem(`cardio_hero_cta_dismissed_${uid}`);
    if (rawHero && /^\d{4}-\d{2}-\d{2}$/.test(rawHero)) {
      prefs.heroDismissedDate = rawHero;
    }
  } catch {
    // Ignore
  }
  return prefs;
}

export function applyStudyPrefsToLocalStorage(uid: string | null, prefs?: StudyPrefs): void {
  if (typeof window === 'undefined' || !prefs) return;
  try {
    if (
      prefs.newCardsPerDay === 5 ||
      prefs.newCardsPerDay === 10 ||
      prefs.newCardsPerDay === 15 ||
      prefs.newCardsPerDay === 20 ||
      prefs.newCardsPerDay === 30
    ) {
      localStorage.setItem('cardio_new_per_day', String(prefs.newCardsPerDay));
    }
    if (uid && typeof prefs.bonusNewDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(prefs.bonusNewDate)) {
      localStorage.setItem(
        `cardio_bonus_new_${uid}`,
        JSON.stringify({
          date: prefs.bonusNewDate,
          extraQuota:
            typeof prefs.bonusNewQuota === 'number' && Number.isFinite(prefs.bonusNewQuota)
              ? Math.max(0, Math.floor(prefs.bonusNewQuota))
              : 0,
        })
      );
    }
    if (uid && typeof prefs.heroDismissedDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(prefs.heroDismissedDate)) {
      localStorage.setItem(`cardio_hero_cta_dismissed_${uid}`, prefs.heroDismissedDate);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function buildMergedStudyPrefsPatch(
  localPrefs: StudyPrefs,
  serverPrefs?: StudyPrefs
): { merged: StudyPrefs; patchToUpload?: StudyPrefs } {
  const server = serverPrefs || {};
  const merged: StudyPrefs = { ...server };
  const patch: StudyPrefs = {};

  if (server.newCardsPerDay !== undefined) {
    merged.newCardsPerDay = server.newCardsPerDay;
  } else if (localPrefs.newCardsPerDay !== undefined) {
    merged.newCardsPerDay = localPrefs.newCardsPerDay;
    patch.newCardsPerDay = localPrefs.newCardsPerDay;
  }

  if (localPrefs.bonusNewDate) {
    const lq = Math.max(0, Math.floor(localPrefs.bonusNewQuota || 0));
    const sq = Math.max(0, Math.floor(server.bonusNewQuota || 0));
    if (!server.bonusNewDate || localPrefs.bonusNewDate > server.bonusNewDate) {
      merged.bonusNewDate = localPrefs.bonusNewDate;
      merged.bonusNewQuota = lq;
      patch.bonusNewDate = localPrefs.bonusNewDate;
      patch.bonusNewQuota = lq;
    } else if (localPrefs.bonusNewDate === server.bonusNewDate && lq > sq) {
      merged.bonusNewDate = localPrefs.bonusNewDate;
      merged.bonusNewQuota = lq;
      patch.bonusNewDate = localPrefs.bonusNewDate;
      patch.bonusNewQuota = lq;
    }
  }

  if (localPrefs.heroDismissedDate) {
    if (!server.heroDismissedDate || localPrefs.heroDismissedDate > server.heroDismissedDate) {
      merged.heroDismissedDate = localPrefs.heroDismissedDate;
      patch.heroDismissedDate = localPrefs.heroDismissedDate;
    }
  }

  return {
    merged,
    patchToUpload: Object.keys(patch).length > 0 ? patch : undefined,
  };
}

function pruneDailyHistory(
  history: Record<string, DailyStudyRecord>,
  todayKey: string,
  maxDays = 120
): Record<string, DailyStudyRecord> {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - maxDays);
  const cutoffKey = toLocalDateKey(cutoff);
  const result: Record<string, DailyStudyRecord> = {};
  for (const [key, val] of Object.entries(history)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) continue;
    if (key >= cutoffKey || key === todayKey) {
      result[key] = val;
    }
  }
  return result;
}

export function loadStudyStats(uid: string | null): UserStudyStats {
  const now = new Date();
  const today = toLocalDateKey(now);
  const yesterdayDate = new Date(now);
  yesterdayDate.setDate(yesterdayDate.getDate() - 1);
  const yesterday = toLocalDateKey(yesterdayDate);

  const empty: UserStudyStats = {
    date: today,
    completedToday: 0,
    newStudiedToday: 0,
    scheduledReviewedToday: 0,
    masteredToday: 0,
    streak: 0,
    lastActiveDate: null,
    dailyHistory: {},
  };
  if (!uid || typeof window === 'undefined') return empty;

  try {
    const raw = localStorage.getItem(`cardio_study_stats_${uid}`);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<UserStudyStats>;
    const fallbackGoal = loadNewCardsPerDay();
    const lastActive =
      typeof parsed.lastActiveDate === 'string' ? parsed.lastActiveDate : null;
    const storedStreak =
      typeof parsed.streak === 'number' && Number.isFinite(parsed.streak)
        ? Math.max(0, Math.floor(parsed.streak))
        : 0;

    const parsedHistory: Record<string, DailyStudyRecord> = {};
    if (parsed.dailyHistory && typeof parsed.dailyHistory === 'object') {
      for (const [k, v] of Object.entries(parsed.dailyHistory)) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(k)) {
          parsedHistory[k] = sanitizeDailyRecord(v, fallbackGoal);
        }
      }
    }

    const legacyCompleted =
      typeof parsed.completedToday === 'number' && Number.isFinite(parsed.completedToday)
        ? Math.max(0, Math.floor(parsed.completedToday))
        : 0;
    const legacyNew =
      typeof parsed.newStudiedToday === 'number' && Number.isFinite(parsed.newStudiedToday)
        ? Math.max(0, Math.floor(parsed.newStudiedToday))
        : 0;
    const legacyScheduled =
      typeof parsed.scheduledReviewedToday === 'number' &&
      Number.isFinite(parsed.scheduledReviewedToday)
        ? Math.max(0, Math.floor(parsed.scheduledReviewedToday))
        : Math.max(0, legacyCompleted - legacyNew);
    const legacyMastered =
      typeof parsed.masteredToday === 'number' && Number.isFinite(parsed.masteredToday)
        ? Math.max(0, Math.floor(parsed.masteredToday))
        : 0;

    // Migrate legacy stats objects lacking dailyHistory without losing progress
    if (!parsed.dailyHistory && typeof parsed.date === 'string' && legacyCompleted > 0) {
      parsedHistory[parsed.date] = {
        reviewed: legacyCompleted,
        scheduled: legacyScheduled,
        newWords: legacyNew,
        extraNew: Math.max(0, legacyNew - fallbackGoal),
        goalAtTime: fallbackGoal,
        mastered: legacyMastered,
      };
    }

    const prunedHistory = pruneDailyHistory(parsedHistory, today);

    if (parsed.date === today) {
      const todayRec = prunedHistory[today];
      const newStudiedToday = Math.max(legacyNew, todayRec?.newWords ?? 0);
      const scheduledReviewedToday = Math.max(legacyScheduled, todayRec?.scheduled ?? 0);
      const completedToday = Math.max(legacyCompleted, todayRec?.reviewed ?? 0);
      const masteredToday = Math.max(legacyMastered, todayRec?.mastered ?? 0);

      if (completedToday > 0 && !prunedHistory[today]) {
        prunedHistory[today] = {
          reviewed: completedToday,
          scheduled: scheduledReviewedToday,
          newWords: newStudiedToday,
          extraNew: Math.max(0, newStudiedToday - fallbackGoal),
          goalAtTime: fallbackGoal,
          mastered: masteredToday,
        };
      }

      return {
        date: today,
        completedToday,
        newStudiedToday,
        scheduledReviewedToday,
        masteredToday,
        streak: storedStreak,
        lastActiveDate: lastActive,
        dailyHistory: prunedHistory,
      };
    }

    const streakAlive = lastActive === today || lastActive === yesterday;
    return {
      date: today,
      completedToday: 0,
      newStudiedToday: 0,
      scheduledReviewedToday: 0,
      masteredToday: 0,
      streak: streakAlive ? storedStreak : 0,
      lastActiveDate: lastActive,
      dailyHistory: prunedHistory,
    };
  } catch {
    return empty;
  }
}

export interface StudyActivityEvent {
  isNew: boolean;
  outcome: 'pass' | 'again' | 'known';
  becameMastered: boolean;
  newCardsPerDay: number;
  cardId?: string;
}

export function recordStudyActivity(
  uid: string | null,
  event: StudyActivityEvent
): UserStudyStats {
  const current = loadStudyStats(uid);
  const today = current.date;
  const goalAtTime = Math.max(1, Math.floor(event.newCardsPerDay || DEFAULT_NEW_CARDS_PER_DAY));
  const prevToday = current.dailyHistory[today] || {
    reviewed: current.completedToday,
    scheduled: current.scheduledReviewedToday,
    newWords: current.newStudiedToday,
    extraNew: Math.max(0, current.newStudiedToday - goalAtTime),
    goalAtTime,
    mastered: current.masteredToday,
    wordIds: [],
  };

  const nextNewWords = event.isNew ? current.newStudiedToday + 1 : current.newStudiedToday;
  const nextScheduled = event.isNew
    ? current.scheduledReviewedToday
    : current.scheduledReviewedToday + 1;
  const nextCompleted = current.completedToday + 1;
  const nextMastered = event.becameMastered
    ? current.masteredToday + 1
    : current.masteredToday;
  const nextExtraNew = Math.max(0, nextNewWords - goalAtTime);
  const nextWordIds = event.cardId
    ? mergeWordIds(prevToday.wordIds, [event.cardId])
    : mergeWordIds(prevToday.wordIds);

  const nowMs = Date.now();
  const nextHistory = pruneDailyHistory(
    {
      ...current.dailyHistory,
      [today]: {
        reviewed: Math.max(prevToday.reviewed + 1, nextCompleted),
        scheduled: event.isNew ? prevToday.scheduled : Math.max(prevToday.scheduled + 1, nextScheduled),
        newWords: event.isNew ? Math.max(prevToday.newWords + 1, nextNewWords) : nextNewWords,
        extraNew: nextExtraNew,
        goalAtTime,
        mastered: event.becameMastered ? Math.max(prevToday.mastered + 1, nextMastered) : nextMastered,
        wordIds: nextWordIds,
        updatedAt: nowMs,
      },
    },
    today
  );

  const computed = computeStreakFromHistory(nextHistory, today);

  const next: UserStudyStats = {
    date: today,
    completedToday: nextCompleted,
    newStudiedToday: nextNewWords,
    scheduledReviewedToday: nextScheduled,
    masteredToday: nextMastered,
    streak: Math.max(computed.streak, current.lastActiveDate === today ? current.streak : current.streak + 1),
    lastActiveDate: computed.lastActiveDate || today,
    dailyHistory: nextHistory,
  };

  saveStudyStatsToLocal(uid, next);
  return next;
}

export function recordCompletedReview(uid: string | null): UserStudyStats {
  return recordStudyActivity(uid, {
    isNew: false,
    outcome: 'pass',
    becameMastered: false,
    newCardsPerDay: loadNewCardsPerDay(),
  });
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 4500): Promise<T | null> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer =
    controller && typeof setTimeout === 'function'
      ? setTimeout(() => controller.abort(), timeoutMs)
      : null;

  try {
    const res = await fetch(url, controller ? { signal: controller.signal } : undefined);
    if (res.status === 429) {
      throw new Error('RATE_LIMITED');
    }
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch (err) {
    if (err instanceof Error && err.message === 'RATE_LIMITED') {
      throw err;
    }
    return null;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

interface DictApiPhonetic {
  text?: string;
  audio?: string;
}

interface DictApiDefinition {
  definition?: string;
  example?: string;
  synonyms?: string[];
  antonyms?: string[];
}

interface DictApiMeaning {
  partOfSpeech?: string;
  synonyms?: string[];
  antonyms?: string[];
  definitions?: DictApiDefinition[];
}

interface DictApiEntry {
  phonetic?: string;
  phonetics?: DictApiPhonetic[];
  meanings?: DictApiMeaning[];
}

interface DatamuseWord {
  word?: string;
  score?: number;
}

function appendUniqueWord(
  target: string[],
  seenLower: Set<string>,
  raw: unknown,
  excludedLower: string,
  limit: number
): void {
  if (target.length >= limit || typeof raw !== 'string') return;
  const clean = raw.replace(/\s+/g, ' ').trim();
  if (!clean) return;
  const lower = clean.toLowerCase();
  if (lower === excludedLower || seenLower.has(lower)) return;
  seenLower.add(lower);
  target.push(clean);
}

const lookupInFlight = new Map<string, Promise<DictionaryResult>>();

export async function lookupEnglishWord(word: string): Promise<DictionaryResult> {
  const query = word.replace(/\s+/g, ' ').trim();
  if (!query) {
    throw new Error('NOT_FOUND');
  }

  const lowerQuery = query.toLowerCase();
  const existing = lookupInFlight.get(lowerQuery);
  if (existing) {
    return existing;
  }

  const promise = performLookupEnglishWord(query, lowerQuery).finally(() => {
    lookupInFlight.delete(lowerQuery);
  });
  lookupInFlight.set(lowerQuery, promise);
  return promise;
}

async function performLookupEnglishWord(
  query: string,
  lowerQuery: string
): Promise<DictionaryResult> {
  const encoded = encodeURIComponent(query);
  const isPhrase = query.includes(' ');

  const [dictSettled, synSettled, antSettled] = await Promise.allSettled([
    fetchJsonWithTimeout<DictApiEntry[]>(
      `https://api.dictionaryapi.dev/api/v2/entries/en/${encoded}`,
      4500
    ),
    fetchJsonWithTimeout<DatamuseWord[]>(
      `https://api.datamuse.com/words?rel_syn=${encoded}&max=14`,
      4500
    ),
    fetchJsonWithTimeout<DatamuseWord[]>(
      `https://api.datamuse.com/words?rel_ant=${encoded}&max=8`,
      4500
    ),
  ]);

  const dictRateLimited =
    dictSettled.status === 'rejected' &&
    dictSettled.reason instanceof Error &&
    dictSettled.reason.message === 'RATE_LIMITED';
  const synRateLimited =
    synSettled.status === 'rejected' &&
    synSettled.reason instanceof Error &&
    synSettled.reason.message === 'RATE_LIMITED';
  const antRateLimited =
    antSettled.status === 'rejected' &&
    antSettled.reason instanceof Error &&
    antSettled.reason.message === 'RATE_LIMITED';

  if (dictRateLimited || synRateLimited || antRateLimited) {
    throw new Error('RATE_LIMITED');
  }

  const dictData = dictSettled.status === 'fulfilled' ? dictSettled.value : null;
  const synData = synSettled.status === 'fulfilled' ? synSettled.value : null;
  const antData = antSettled.status === 'fulfilled' ? antSettled.value : null;

  const definitions: DictionaryResult['definitions'] = [];
  const seenDefs = new Set<string>();
  const examples: string[] = [];
  const seenExamples = new Set<string>();
  const synonyms: string[] = [];
  const seenSyns = new Set<string>();
  const antonyms: string[] = [];
  const seenAnts = new Set<string>();

  let phoneticText: string | undefined;
  let audioUrl: string | undefined;
  let usAudioUrl: string | undefined;
  let ukAudioUrl: string | undefined;

  if (Array.isArray(dictData) && dictData.length > 0) {
    for (const entry of dictData) {
      if (!phoneticText && typeof entry?.phonetic === 'string' && entry.phonetic.trim()) {
        const cleaned = sanitizePhonetic(entry.phonetic);
        if (cleaned) phoneticText = cleaned;
      }
      const phonetics = Array.isArray(entry?.phonetics) ? entry.phonetics : [];
      for (const p of phonetics) {
        if (!phoneticText && typeof p?.text === 'string' && p.text.trim()) {
          const cleaned = sanitizePhonetic(p.text);
          if (cleaned) phoneticText = cleaned;
        }
        if (typeof p?.audio === 'string' && p.audio.trim()) {
          const raw = p.audio.trim();
          const normalizedUrl = raw.startsWith('//') ? `https:${raw}` : raw;
          if (!audioUrl) audioUrl = normalizedUrl;
          if (!usAudioUrl && /[-_]us(\.|\b|-)/i.test(normalizedUrl)) {
            usAudioUrl = normalizedUrl;
          }
          if (!ukAudioUrl && /[-_]uk(\.|\b|-)/i.test(normalizedUrl)) {
            ukAudioUrl = normalizedUrl;
          }
        }
      }
    }

    for (const entry of dictData) {
      for (const meaning of entry?.meanings || []) {
        const pos = meaning?.partOfSpeech || 'word';
        for (const s of meaning?.synonyms || []) {
          appendUniqueWord(synonyms, seenSyns, s, lowerQuery, 12);
        }
        for (const a of meaning?.antonyms || []) {
          appendUniqueWord(antonyms, seenAnts, a, lowerQuery, 6);
        }

        const defs = Array.isArray(meaning?.definitions) ? meaning.definitions : [];
        defs.forEach((def, index) => {
          const exampleClean =
            typeof def?.example === 'string'
              ? def.example.replace(/\s+/g, ' ').trim()
              : '';
          if (exampleClean && examples.length < 4) {
            const exKey = exampleClean.toLowerCase();
            if (!seenExamples.has(exKey)) {
              seenExamples.add(exKey);
              examples.push(exampleClean);
            }
          }

          for (const s of def?.synonyms || []) {
            appendUniqueWord(synonyms, seenSyns, s, lowerQuery, 12);
          }
          for (const a of def?.antonyms || []) {
            appendUniqueWord(antonyms, seenAnts, a, lowerQuery, 6);
          }

          if (index < 2 && def?.definition && definitions.length < 8) {
            const defClean = def.definition.replace(/\s+/g, ' ').trim();
            const key = `${pos}:${defClean.toLowerCase()}`;
            if (defClean && !seenDefs.has(key)) {
              seenDefs.add(key);
              definitions.push({
                partOfSpeech: pos,
                definition: defClean,
                ...(exampleClean ? { example: exampleClean } : {}),
              });
            }
          }
        });
      }
    }
  }

  if (Array.isArray(synData)) {
    for (const item of synData) {
      appendUniqueWord(synonyms, seenSyns, item?.word, lowerQuery, 12);
    }
  }

  if (Array.isArray(antData)) {
    for (const item of antData) {
      appendUniqueWord(antonyms, seenAnts, item?.word, lowerQuery, 6);
    }
  }

  // Enrich multi-word phrases or sparse synonym results with Datamuse "means like"
  if (isPhrase || synonyms.length < 5) {
    const mlData = await fetchJsonWithTimeout<DatamuseWord[]>(
      `https://api.datamuse.com/words?ml=${encoded}&max=10`,
      4000
    );
    if (Array.isArray(mlData)) {
      for (const item of mlData) {
        appendUniqueWord(synonyms, seenSyns, item?.word, lowerQuery, 12);
      }
    }
  }

  if (!definitions.length && !synonyms.length && !antonyms.length && !examples.length) {
    throw new Error('NOT_FOUND');
  }

  return {
    phonetic: phoneticText,
    audioUrl: usAudioUrl || audioUrl || ukAudioUrl,
    usAudioUrl,
    ukAudioUrl,
    definitions,
    examples,
    synonyms,
    antonyms,
  };
}

export function getIntervalDaysForStage(stage: number): number {
  const clamped = Math.max(1, Math.min(SRS_STAGE_INTERVAL_DAYS.length, Math.floor(stage)));
  return SRS_STAGE_INTERVAL_DAYS[clamped - 1];
}

export function calculateSrsReviewUpdate(
  card: Pick<VocabCard, 'reviewCount' | 'mastered' | 'lapseCount'>,
  outcome: 'pass' | 'again' = 'pass',
  now = Date.now()
): {
  reviewCount: number;
  mastered: boolean;
  intervalDays: number;
  lapseCount: number;
  lastReviewedAt: number;
  nextReviewAt: number;
  updatedAt: number;
} {
  const currentCount = Math.max(0, Math.floor(card.reviewCount || 0));
  const currentLapses = Math.max(0, Math.floor(card.lapseCount || 0));

  if (outcome === 'again') {
    const nextCount = Math.max(0, Math.min(MASTERY_THRESHOLD - 1, currentCount - 1));
    return {
      reviewCount: nextCount,
      mastered: false,
      intervalDays: 0,
      lapseCount: currentLapses + 1,
      lastReviewedAt: now,
      nextReviewAt: now,
      updatedAt: now,
    };
  }

  const nextCount = Math.min(MASTERY_THRESHOLD, currentCount + 1);
  const intervalDays = getIntervalDaysForStage(nextCount);
  const mastered = nextCount >= MASTERY_THRESHOLD;
  return {
    reviewCount: nextCount,
    mastered,
    intervalDays,
    lapseCount: currentLapses,
    lastReviewedAt: now,
    nextReviewAt: now + intervalDays * DAY_MS,
    updatedAt: now,
  };
}

export function isCardNew(
  card: Pick<VocabCard, 'mastered' | 'nextReviewAt'>
): boolean {
  return !card.mastered && card.nextReviewAt == null;
}

export function isCardScheduledDue(
  card: Pick<VocabCard, 'mastered' | 'nextReviewAt'>,
  now = Date.now()
): boolean {
  if (card.mastered) {
    return false;
  }
  return card.nextReviewAt != null && card.nextReviewAt <= now;
}

export function isCardDueForReview(
  card: Pick<VocabCard, 'mastered' | 'nextReviewAt'>,
  now = Date.now()
): boolean {
  if (card.mastered) {
    return false;
  }
  if (card.nextReviewAt == null) {
    return true;
  }
  return card.nextReviewAt <= now;
}

export function sanitizePhonetic(raw: string | null | undefined): string {
  if (!raw || typeof raw !== 'string') return '';
  let s = raw
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number(n);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => {
      const code = parseInt(h, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '');
  if (typeof s.normalize === 'function') {
    s = s.normalize('NFC');
  }
  s = s.replace(/\s+/g, ' ').trim();
  if (!s || s.includes('\uFFFD')) return '';
  return s;
}

export function isCorruptedPhonetic(raw: string | null | undefined): boolean {
  if (!raw || typeof raw !== 'string') return false;
  return raw.includes('\uFFFD');
}

export function isCardMissingDetails(
  card: Pick<VocabCard, 'phonetic' | 'partOfSpeech' | 'example' | 'synonyms' | 'antonyms'>
): boolean {
  const hasPhonetic = Boolean(sanitizePhonetic(card.phonetic));
  const hasPos = Boolean(card.partOfSpeech && card.partOfSpeech.trim());
  const hasExample = Boolean(card.example && card.example.trim());
  const hasSynonyms = Array.isArray(card.synonyms) && card.synonyms.length > 0;
  const hasAntonyms = Array.isArray(card.antonyms) && card.antonyms.length > 0;
  return !hasPhonetic || !hasPos || !hasExample || !hasSynonyms || !hasAntonyms;
}

export const needsEnrichment = isCardMissingDetails;

function escapeCsvCell(value: unknown): string {
  const raw =
    value == null
      ? ''
      : Array.isArray(value)
      ? value.join('; ')
      : String(value);
  const formulaSafe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(formulaSafe)) {
    return `"${formulaSafe.replace(/"/g, '""')}"`;
  }
  return formulaSafe;
}

export function buildCardsJsonExport(cards: VocabCard[]): string {
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      totalCards: cards.length,
      cards,
    },
    null,
    2
  );
}

export function buildCardsCsvExport(cards: VocabCard[]): string {
  const headers = [
    'id',
    'word',
    'meaning',
    'category',
    'reviewCount',
    'mastered',
    'partOfSpeech',
    'phonetic',
    'example',
    'synonyms',
    'antonyms',
    'notes',
    'intervalDays',
    'lapseCount',
    'lastReviewedAt',
    'nextReviewAt',
    'createdAt',
    'updatedAt',
  ];

  const rows = cards.map((c) =>
    [
      c.id,
      c.word,
      c.meaning,
      c.category ?? '',
      c.reviewCount,
      c.mastered,
      c.partOfSpeech ?? '',
      c.phonetic ?? '',
      c.example ?? '',
      Array.isArray(c.synonyms) ? c.synonyms : [],
      Array.isArray(c.antonyms) ? c.antonyms : [],
      c.notes ?? '',
      c.intervalDays ?? 0,
      c.lapseCount ?? 0,
      c.lastReviewedAt ?? '',
      c.nextReviewAt ?? '',
      c.createdAt ?? '',
      c.updatedAt ?? '',
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  // Prefix UTF-8 BOM so Excel preserves Persian / Unicode characters reliably
  return `\uFEFF${headers.join(',')}\r\n${rows.join('\r\n')}`;
}

function triggerFileDownload(content: string, mimeType: string, filename: string): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportCardsAsJson(cards: VocabCard[], filenamePrefix = 'cardora'): void {
  const dateStamp = new Date().toISOString().slice(0, 10);
  triggerFileDownload(
    buildCardsJsonExport(cards),
    'application/json;charset=utf-8',
    `${filenamePrefix}-${dateStamp}.json`
  );
}

export function exportCardsAsCsv(cards: VocabCard[], filenamePrefix = 'cardora'): void {
  const dateStamp = new Date().toISOString().slice(0, 10);
  triggerFileDownload(
    buildCardsCsvExport(cards),
    'text/csv;charset=utf-8',
    `${filenamePrefix}-${dateStamp}.csv`
  );
}
