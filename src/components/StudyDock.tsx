import {
  Suspense,
  lazy,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowUpDown,
  BarChart3,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Flame,
  HelpCircle,
  Keyboard,
  Layers,
  Lightbulb,
  Link2,
  ListChecks,
  Loader2,
  Pencil,
  PlayCircle,
  Plus,
  RotateCcw,
  Settings2,
  Shuffle,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react';
import { MASTERY_THRESHOLD, type Lang, type VocabCard } from '../types/vocab';
import { formatCategoryName, translations } from '../lib/i18n';
import {
  NEW_CARDS_PER_DAY_OPTIONS,
  categoryHue,
  isCardNew,
  isCardScheduledDue,
  sanitizePhonetic,
  type NewCardsPerDay,
  type UserStudyStats,
} from '../lib/speechAndUtils';
import { speakWord, stopAllAudio } from '../lib/audioController';
import {
  appendCollocationsToNotes,
  CollocationsError,
  fetchCollocations,
} from '../lib/collocations';
import type { CardMutableFields } from '../lib/offlineDb';
import { getYellowStageStyle } from './OrbitalStage';
import { SectionErrorBoundary } from './SectionErrorBoundary';
import { MeaningDisplay } from './MeaningPills';
import { isMeaningAnswerMatch, splitMeanings } from '../lib/meanings';

const ProgressChart = lazy(() =>
  import('./ProgressChart').then((m) => ({ default: m.ProgressChart }))
);

export type QueueMode = 'due' | 'hardest' | 'all';
export type StudyMode = 'flashcard' | 'reverse' | 'quiz';
export type QuizSubMode = 'typing' | 'choices';
export type SpeechAccent = 'US' | 'UK';
export type SpeechRate = 1 | 0.75;
type DeckPhase = 'closed' | 'tucking' | 'open' | 'closing';

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  );
}

const HARDEST_EMBERS = [
  { left: '8%', size: '3px', color: '#fefce8', dx: '-7px', dur: '1.75s', delay: '0s' },
  { left: '20%', size: '2.5px', color: '#fef08a', dx: '8px', dur: '2.1s', delay: '0.35s' },
  { left: '34%', size: '3.5px', color: '#fb923c', dx: '-5px', dur: '1.85s', delay: '0.8s' },
  { left: '47%', size: '2.5px', color: '#fefce8', dx: '9px', dur: '1.65s', delay: '0.15s' },
  { left: '61%', size: '3px', color: '#f97316', dx: '-8px', dur: '2.2s', delay: '0.55s' },
  { left: '74%', size: '2.5px', color: '#fef08a', dx: '6px', dur: '1.9s', delay: '1.05s' },
  { left: '85%', size: '3px', color: '#fb923c', dx: '-6px', dur: '1.7s', delay: '0.45s' },
  { left: '93%', size: '2px', color: '#fefce8', dx: '5px', dur: '2.05s', delay: '0.9s' },
] as const;

interface StudyDockProps {
  lang: Lang;
  voiceGender: 'female' | 'male';
  onChangeVoiceGender: (gender: 'female' | 'male') => void;
  hasCustomCategoryOrder?: boolean;
  cards: VocabCard[];
  categories: string[];
  activeCategory: string;
  onSelectCategory: (cat: string) => void;
  onAddCategory: (name: string) => Promise<void>;
  onRemoveCategory: (name: string) => Promise<void>;
  onOpenReorderCategories?: () => void;
  selectedCardId: string | null;
  onSelectCardId: (cardId: string | null) => void;
  onSrsReview: (card: VocabCard, outcome: 'pass' | 'again') => Promise<void>;
  onAlreadyKnow: (card: VocabCard) => Promise<void>;
  onEditCard?: (card: VocabCard) => void;
  onUpdateCard?: (cardId: string, patch: CardMutableFields) => Promise<void>;
  studyStats: UserStudyStats;
  newCardsPerDay: NewCardsPerDay;
  onChangeNewCardsPerDay: (value: NewCardsPerDay) => void;
  bonusNewQuota: number;
  onLearnMoreNew: (delta?: number) => void;
  dueQueueRequestTick: number;
  focusRequest: { cardId: string; tick: number } | null;
}

function splitExampleForCloze(
  example: string,
  word: string
): Array<{ text: string; match: boolean }> {
  const cleanWord = word.trim();
  if (!example || !cleanWord) {
    return [{ text: example, match: false }];
  }
  const escaped = cleanWord.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const startBoundary = /^[A-Za-z0-9]/.test(cleanWord) ? '\\b' : '';
  const endBoundary = /[A-Za-z0-9]$/.test(cleanWord) ? '\\b' : '';
  const regex = new RegExp(
    `(${startBoundary}${escaped}(?:s|es|ed|ing|ly)?${endBoundary})`,
    'gi'
  );
  const parts = example.split(regex);
  if (parts.length <= 1) {
    return [{ text: example, match: false }];
  }
  return parts
    .filter((p) => p.length > 0)
    .map((part, idx) => ({
      text: part,
      match: idx % 2 === 1,
    }));
}

function hashNumber(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function readStoredAccent(): SpeechAccent {
  if (typeof window === 'undefined') return 'US';
  return localStorage.getItem('cardio_audio_accent') === 'UK' ? 'UK' : 'US';
}

function readStoredRate(): SpeechRate {
  if (typeof window === 'undefined') return 1;
  return localStorage.getItem('cardio_audio_speed') === '0.75' ? 0.75 : 1;
}

function readStoredAutoSpeak(): boolean {
  if (typeof window === 'undefined') return false;
  return localStorage.getItem('cardio_auto_pronounce') === '1';
}

function VoiceGenderIcon({
  gender,
  className = 'h-3.5 w-3.5',
}: {
  gender: 'female' | 'male';
  className?: string;
}) {
  if (gender === 'female') {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className={className}
      >
        <circle cx="12" cy="9" r="5" />
        <path d="M12 14v7" />
        <path d="M9 18h6" />
      </svg>
    );
  }
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <circle cx="10" cy="14" r="5" />
      <path d="M13.8 10.2 19 5" />
      <path d="M15 5h4v4" />
    </svg>
  );
}

export const StudyDock = memo(function StudyDock({
  lang,
  voiceGender,
  onChangeVoiceGender,
  hasCustomCategoryOrder = false,
  cards,
  categories,
  activeCategory,
  onSelectCategory,
  onAddCategory,
  onRemoveCategory,
  onOpenReorderCategories,
  selectedCardId,
  onSelectCardId,
  onSrsReview,
  onAlreadyKnow,
  onEditCard,
  onUpdateCard,
  studyStats,
  newCardsPerDay,
  onChangeNewCardsPerDay,
  bonusNewQuota,
  onLearnMoreNew,
  dueQueueRequestTick,
  focusRequest,
}: StudyDockProps) {
  const t = translations[lang];
  const isRtl = lang === 'fa';

  // Category UI (sequential Pasoor / Hokm card-deck choreography)
  const [deckPhase, setDeckPhase] = useState<DeckPhase>('closed');
  const [categoriesReemerging, setCategoriesReemerging] = useState(false);
  const [allBump, setAllBump] = useState(false);
  const [manageMode, setManageMode] = useState(false);
  const [addingCat, setAddingCat] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const newCatInputRef = useRef<HTMLInputElement | null>(null);
  const allBtnRef = useRef<HTMLButtonElement | null>(null);
  const triggerBtnRef = useRef<HTMLButtonElement | null>(null);
  const cardItemRefs = useRef<Map<string, HTMLElement>>(new Map());
  const deckTimersRef = useRef<number[]>([]);
  const deckRafsRef = useRef<number[]>([]);
  const hasDealtOnceRef = useRef<boolean>(false);
  const categoriesOpen = deckPhase === 'open';

  const setCardRef = useCallback((key: string) => {
    return (el: HTMLElement | null) => {
      if (el) {
        cardItemRefs.current.set(key, el);
      } else {
        cardItemRefs.current.delete(key);
      }
    };
  }, []);

  const clearDeckAnim = useCallback(() => {
    deckTimersRef.current.forEach((id) => window.clearTimeout(id));
    deckTimersRef.current = [];
    deckRafsRef.current.forEach((id) => window.cancelAnimationFrame(id));
    deckRafsRef.current = [];
  }, []);

  const scheduleDeckTimeout = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(fn, ms);
    deckTimersRef.current.push(id);
    return id;
  }, []);

  const scheduleDeckRaf = useCallback((fn: () => void) => {
    const id = window.requestAnimationFrame(fn);
    deckRafsRef.current.push(id);
    return id;
  }, []);

  useEffect(() => clearDeckAnim, [clearDeckAnim]);

  // Progress Chart toggle
  const [showProgress, setShowProgress] = useState(false);
  const deckAnchorRef = useRef<HTMLDivElement | null>(null);
  const flashcardStageRef = useRef<HTMLDivElement | null>(null);
  const [dayReview, setDayReview] = useState<{
    dateLabel: string;
    wordIds: string[];
  } | null>(null);

  const scrollToFlashcardStage = useCallback(() => {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const target = flashcardStageRef.current || deckAnchorRef.current;
        if (!target) return;
        const y = Math.max(0, target.getBoundingClientRect().top + window.scrollY - 96);
        window.scrollTo({ top: y, behavior: 'smooth' });
      });
    });
  }, []);

  const handleStudyCategoryFromProgress = useCallback(
    (cat: string) => {
      setDayReview(null);
      onSelectCategory(cat);
      setQueueMode('due');
      scrollToFlashcardStage();
    },
    [onSelectCategory, scrollToFlashcardStage]
  );

  const handleStartDayReview = useCallback(
    (dateLabel: string, wordIds: string[]) => {
      if (!wordIds.length) return;
      setDayReview({ dateLabel, wordIds });
      setQueueCursor(0);
      setFlipped(false);
      setTypedAnswer('');
      setHintStep(0);
      setTypingStatus('idle');
      setQuizChosenMeaning(null);
      scrollToFlashcardStage();
    },
    [scrollToFlashcardStage]
  );

  // Queue & Session State
  const [queueMode, setQueueMode] = useState<QueueMode>('due');
  const [sessionQueueIds, setSessionQueueIds] = useState<string[]>([]);
  const [queueCursor, setQueueCursor] = useState<number>(0);
  const [sessionNow, setSessionNow] = useState<number>(() => Date.now());
  const lastHandledFocusTickRef = useRef<number>(0);
  const pendingFocusCardIdRef = useRef<string | null>(null);
  const prevQueueKeyRef = useRef<string>(`${'due'}::${activeCategory}`);
  const sessionQueueIdsRef = useRef<string[]>(sessionQueueIds);
  sessionQueueIdsRef.current = sessionQueueIds;
  const requeuedDueIdsRef = useRef<Set<string>>(new Set());

  // Study Mode & Audio Preferences
  const [studyMode, setStudyMode] = useState<StudyMode>('flashcard');
  const [quizSubMode, setQuizSubMode] = useState<QuizSubMode>('typing');
  const [accent, setAccent] = useState<SpeechAccent>(readStoredAccent);
  const [speechRate, setSpeechRate] = useState<SpeechRate>(readStoredRate);
  const [autoPronounce, setAutoPronounce] = useState<boolean>(readStoredAutoSpeak);
  const [audioMenuOpen, setAudioMenuOpen] = useState(false);
  const audioMenuRef = useRef<HTMLDivElement | null>(null);

  // Interactive Card State
  const [flipped, setFlipped] = useState(false);
  const [clozeMasked, setClozeMasked] = useState(false);
  const [collocStatus, setCollocStatus] = useState<
    'idle' | 'loading' | 'added' | 'none' | 'offline' | 'error'
  >('idle');
  const collocTimerRef = useRef<number | null>(null);
  const [graduating, setGraduating] = useState(false);
  const [busyReview, setBusyReview] = useState(false);

  // Typing & Quiz State
  const [typedAnswer, setTypedAnswer] = useState('');
  const [hintStep, setHintStep] = useState(0);
  const [typingStatus, setTypingStatus] = useState<'idle' | 'correct' | 'incorrect'>('idle');
  const [quizChosenMeaning, setQuizChosenMeaning] = useState<string | null>(null);
  const typingInputRef = useRef<HTMLInputElement | null>(null);

  // Touch / Pointer Swipe State
  const [dragX, setDragX] = useState(0);
  const swipeRef = useRef<{
    pointerId: number | null;
    startX: number;
    startY: number;
    lockedHorizontal: boolean;
    didDrag: boolean;
  }>({
    pointerId: null,
    startX: 0,
    startY: 0,
    lockedHorizontal: false,
    didDrag: false,
  });

  // Persist audio preferences
  useEffect(() => {
    localStorage.setItem('cardio_audio_accent', accent);
  }, [accent]);

  useEffect(() => {
    localStorage.setItem('cardio_audio_speed', String(speechRate));
  }, [speechRate]);

  useEffect(() => {
    localStorage.setItem('cardio_auto_pronounce', autoPronounce ? '1' : '0');
  }, [autoPronounce]);

  // Close Audio Orb popover on outside pointer click or Escape
  useEffect(() => {
    if (!audioMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (audioMenuRef.current && !audioMenuRef.current.contains(e.target as Node)) {
        setAudioMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAudioMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [audioMenuOpen]);

  // Honor Hero "Start Today's Review" CTA
  useEffect(() => {
    if (dueQueueRequestTick === 0) return;
    setDayReview(null);
    requeuedDueIdsRef.current.clear();
    setSessionNow(Date.now());
    setQueueMode('due');
    setQueueCursor(0);
    setFlipped(false);
    setTypedAnswer('');
    setHintStep(0);
    setTypingStatus('idle');
    setQuizChosenMeaning(null);
    scrollToFlashcardStage();
  }, [dueQueueRequestTick, scrollToFlashcardStage]);

  // One-shot focus request from OrbitalStage or Library (never bounces out of Hardest Words)
  useEffect(() => {
    if (!focusRequest || focusRequest.tick <= lastHandledFocusTickRef.current) {
      return;
    }
    lastHandledFocusTickRef.current = focusRequest.tick;
    const targetId = focusRequest.cardId;
    const currentQueue = sessionQueueIdsRef.current;
    const existingIdx = currentQueue.indexOf(targetId);
    if (existingIdx >= 0) {
      pendingFocusCardIdRef.current = null;
      setQueueCursor(existingIdx);
      setFlipped(false);
    } else {
      pendingFocusCardIdRef.current = targetId;
      setQueueMode('all');
      setFlipped(false);
    }
  }, [focusRequest]);

  useEffect(() => {
    if (addingCat) {
      newCatInputRef.current?.focus();
    }
  }, [addingCat]);

  const activeAllCards = useMemo(
    () => cards.filter((c) => !c.mastered),
    [cards]
  );
  const scheduledDueAllCount = useMemo(
    () => activeAllCards.filter((c) => isCardScheduledDue(c, sessionNow)).length,
    [activeAllCards, sessionNow]
  );
  const backlogNewAllCount = useMemo(
    () => activeAllCards.filter((c) => isCardNew(c)).length,
    [activeAllCards]
  );
  const remainingNewQuota = Math.max(
    0,
    newCardsPerDay + bonusNewQuota - studyStats.newStudiedToday
  );
  const remainingNewAllTodayCount = Math.min(remainingNewQuota, backlogNewAllCount);
  const dueAllCount = scheduledDueAllCount + remainingNewAllTodayCount;
  const extraNewToday = Math.max(0, studyStats.newStudiedToday - newCardsPerDay);

  const hardestAllCount = useMemo(
    () => cards.filter((c) => (c.lapseCount || 0) > 0).length,
    [cards]
  );
  const uncatCount = useMemo(
    () => activeAllCards.filter((c) => !c.category).length,
    [activeAllCards]
  );

  const deckCardKeys = useMemo(() => {
    const keys: string[] = categories.map((c) => `cat:${c}`);
    if (uncatCount > 0) keys.push('__nocat__');
    keys.push('__add__');
    if (onOpenReorderCategories && categories.length >= 2) {
      keys.push('__reorder__');
    }
    keys.push('__manage__');
    keys.push('__collapse__');
    return keys;
  }, [categories, uncatCount, onOpenReorderCategories]);

  const deckCardKeysRef = useRef<string[]>(deckCardKeys);
  deckCardKeysRef.current = deckCardKeys;

  const openDeck = useCallback(() => {
    clearDeckAnim();
    setCategoriesReemerging(false);
    setAllBump(false);
    if (prefersReducedMotion()) {
      hasDealtOnceRef.current = true;
      setDeckPhase('open');
      return;
    }
    setDeckPhase('tucking');
  }, [clearDeckAnim]);

  const closeDeck = useCallback(() => {
    clearDeckAnim();
    setAddingCat(false);
    setNewCatName('');
    setManageMode(false);
    setAllBump(false);
    if (prefersReducedMotion()) {
      hasDealtOnceRef.current = false;
      setCategoriesReemerging(false);
      setDeckPhase('closed');
      return;
    }
    setDeckPhase('closing');
  }, [clearDeckAnim]);

  // Phase 1: Slide `Categories` horizontally straight underneath `All`
  useLayoutEffect(() => {
    if (deckPhase !== 'tucking') return;
    const trigEl = triggerBtnRef.current;
    const allEl = allBtnRef.current;
    if (!trigEl) {
      hasDealtOnceRef.current = false;
      setDeckPhase('open');
      return;
    }

    const allRect = allEl?.getBoundingClientRect();
    const trigRect = trigEl.getBoundingClientRect();
    const dx =
      allRect && trigRect
        ? allRect.left + allRect.width / 2 - (trigRect.left + trigRect.width / 2)
        : isRtl
        ? 105
        : -105;
    const rot = isRtl ? 4 : -4;

    trigEl.style.transition = 'none';
    trigEl.style.transform = 'translate3d(0, 0, 0) scale(1) rotate(0deg)';
    trigEl.style.opacity = '1';
    trigEl.style.filter = 'brightness(1)';
    trigEl.style.zIndex = '10';

    scheduleDeckRaf(() => {
      scheduleDeckRaf(() => {
        if (!triggerBtnRef.current) return;
        const el = triggerBtnRef.current;
        el.style.transition =
          'transform 245ms cubic-bezier(0.32, 0.04, 0.25, 1), opacity 130ms ease 110ms, filter 220ms ease';
        el.style.transform = `translate3d(${dx.toFixed(1)}px, 0, 0) scale(0.9) rotate(${rot}deg)`;
        el.style.opacity = '0';
        el.style.filter = 'brightness(0.55)';
      });
    });

    scheduleDeckTimeout(() => {
      setAllBump(true);
      scheduleDeckTimeout(() => setAllBump(false), 210);
    }, 130);

    scheduleDeckTimeout(() => {
      hasDealtOnceRef.current = false;
      setDeckPhase('open');
    }, 265);
  }, [deckPhase, isRtl, scheduleDeckRaf, scheduleDeckTimeout]);

  // Phase 2: Sequential Pasoor / Hokm deal out from directly underneath `All`
  useLayoutEffect(() => {
    if (deckPhase !== 'open') return;
    const keys = deckCardKeysRef.current;

    const resetAllCards = () => {
      for (const key of deckCardKeysRef.current) {
        const el = cardItemRefs.current.get(key);
        if (!el) continue;
        el.style.transition = '';
        el.style.transform = '';
        el.style.opacity = '';
        el.style.zIndex = '';
        el.style.boxShadow = '';
      }
    };

    if (prefersReducedMotion() || hasDealtOnceRef.current) {
      resetAllCards();
      hasDealtOnceRef.current = true;
      return;
    }

    const allRect = allBtnRef.current?.getBoundingClientRect();
    if (!allRect) {
      resetAllCards();
      hasDealtOnceRef.current = true;
      return;
    }

    const allCenterX = allRect.left + allRect.width / 2;
    const allCenterY = allRect.top + allRect.height / 2;
    const rot = isRtl ? 3.5 : -3.5;

    for (let idx = 0; idx < keys.length; idx++) {
      const el = cardItemRefs.current.get(keys[idx]);
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      const dx = allCenterX - (rect.left + rect.width / 2);
      const dy = allCenterY - (rect.top + rect.height / 2);
      el.style.transition = 'none';
      el.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(0.88) rotate(${rot}deg)`;
      el.style.opacity = '0';
      el.style.zIndex = String(Math.max(1, 28 - idx));
      el.style.boxShadow = '0 10px 26px rgba(0, 0, 0, 0.55)';
    }

    scheduleDeckRaf(() => {
      scheduleDeckRaf(() => {
        for (let idx = 0; idx < keys.length; idx++) {
          const el = cardItemRefs.current.get(keys[idx]);
          if (!el) continue;
          const delay = Math.min(idx, 12) * 48;
          el.style.transition = `transform 340ms cubic-bezier(0.22, 1, 0.36, 1) ${delay}ms, opacity 120ms ease ${delay}ms, box-shadow 340ms ease ${delay}ms`;
          el.style.transform = 'translate3d(0, 0, 0) scale(1) rotate(0deg)';
          el.style.opacity = '1';
          el.style.boxShadow = '0 0 0 rgba(0, 0, 0, 0)';
        }
      });
    });

    const totalMs = Math.min(Math.max(keys.length - 1, 0), 12) * 48 + 380;
    scheduleDeckTimeout(() => {
      resetAllCards();
      hasDealtOnceRef.current = true;
    }, totalMs);
  }, [deckPhase, isRtl, scheduleDeckRaf, scheduleDeckTimeout]);

  // Phase 3: Reverse gather back underneath `All` (last card first)
  useLayoutEffect(() => {
    if (deckPhase !== 'closing') return;
    const keys = deckCardKeysRef.current;
    const total = keys.length;
    const allRect = allBtnRef.current?.getBoundingClientRect();

    if (!allRect || total === 0) {
      hasDealtOnceRef.current = false;
      setCategoriesReemerging(true);
      setDeckPhase('closed');
      return;
    }

    const allCenterX = allRect.left + allRect.width / 2;
    const allCenterY = allRect.top + allRect.height / 2;
    const rot = isRtl ? 3.5 : -3.5;

    const offsets: Array<{ el: HTMLElement; dx: number; dy: number; idx: number }> = [];
    for (let idx = 0; idx < total; idx++) {
      const el = cardItemRefs.current.get(keys[idx]);
      if (!el) continue;
      el.style.transition = 'none';
      el.style.transform = 'translate3d(0, 0, 0) scale(1) rotate(0deg)';
      el.style.opacity = '1';
      el.style.zIndex = String(Math.max(1, 28 - idx));
      el.style.boxShadow = '0 10px 24px rgba(0, 0, 0, 0.5)';
      const rect = el.getBoundingClientRect();
      offsets.push({
        el,
        dx: allCenterX - (rect.left + rect.width / 2),
        dy: allCenterY - (rect.top + rect.height / 2),
        idx,
      });
    }

    scheduleDeckRaf(() => {
      scheduleDeckRaf(() => {
        for (const item of offsets) {
          const revIdx = total - 1 - item.idx;
          const delay = Math.min(revIdx, 14) * 32;
          item.el.style.transition = `transform 250ms cubic-bezier(0.4, 0, 0.2, 1) ${delay}ms, opacity 90ms ease ${delay + 160}ms`;
          item.el.style.transform = `translate3d(${item.dx.toFixed(1)}px, ${item.dy.toFixed(1)}px, 0) scale(0.86) rotate(${rot}deg)`;
          item.el.style.opacity = '0';
        }
      });
    });

    const totalMs = Math.min(Math.max(total - 1, 0), 14) * 32 + 275;
    scheduleDeckTimeout(() => {
      hasDealtOnceRef.current = false;
      setCategoriesReemerging(true);
      setDeckPhase('closed');
    }, totalMs);
  }, [deckPhase, isRtl, scheduleDeckRaf, scheduleDeckTimeout]);

  // Phase 4: Re-emerge `Categories` trigger from underneath `All`
  useLayoutEffect(() => {
    if (deckPhase !== 'closed' || !categoriesReemerging) return;
    const trigEl = triggerBtnRef.current;
    const allEl = allBtnRef.current;
    if (!trigEl || prefersReducedMotion()) {
      if (trigEl) {
        trigEl.style.transition = '';
        trigEl.style.transform = '';
        trigEl.style.opacity = '';
        trigEl.style.filter = '';
        trigEl.style.zIndex = '';
      }
      setCategoriesReemerging(false);
      return;
    }

    const allRect = allEl?.getBoundingClientRect();
    const trigRect = trigEl.getBoundingClientRect();
    const dx =
      allRect && trigRect
        ? allRect.left + allRect.width / 2 - (trigRect.left + trigRect.width / 2)
        : isRtl
        ? 105
        : -105;
    const rot = isRtl ? 4 : -4;

    trigEl.style.transition = 'none';
    trigEl.style.transform = `translate3d(${dx.toFixed(1)}px, 0, 0) scale(0.9) rotate(${rot}deg)`;
    trigEl.style.opacity = '0';
    trigEl.style.filter = 'brightness(0.75)';
    trigEl.style.zIndex = '10';

    scheduleDeckRaf(() => {
      scheduleDeckRaf(() => {
        if (!triggerBtnRef.current) return;
        const el = triggerBtnRef.current;
        el.style.transition =
          'transform 280ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms ease, filter 240ms ease';
        el.style.transform = 'translate3d(0, 0, 0) scale(1) rotate(0deg)';
        el.style.opacity = '1';
        el.style.filter = 'brightness(1)';
      });
    });

    scheduleDeckTimeout(() => {
      if (triggerBtnRef.current) {
        triggerBtnRef.current.style.transition = '';
        triggerBtnRef.current.style.transform = '';
        triggerBtnRef.current.style.opacity = '';
        triggerBtnRef.current.style.filter = '';
        triggerBtnRef.current.style.zIndex = '';
      }
      setCategoriesReemerging(false);
    }, 305);
  }, [deckPhase, categoriesReemerging, isRtl, scheduleDeckRaf, scheduleDeckTimeout]);

  // Cards matching the selected category + queueMode
  const categoryMatchedCards = useMemo(() => {
    return cards.filter((c) => {
      if (activeCategory === '__all__') return true;
      if (activeCategory === '__nocat__') return !c.category;
      return c.category === activeCategory;
    });
  }, [cards, activeCategory]);

  const poolCards = useMemo(() => {
    if (dayReview) {
      const byId = new Map(cards.map((c) => [c.id, c]));
      return dayReview.wordIds
        .map((id) => byId.get(id))
        .filter((c): c is VocabCard => Boolean(c));
    }
    if (queueMode === 'due') {
      const scheduled = categoryMatchedCards
        .filter(
          (c) =>
            isCardScheduledDue(c, sessionNow) ||
            (!c.mastered && requeuedDueIdsRef.current.has(c.id))
        )
        .sort((a, b) => {
          const aNext = a.nextReviewAt ?? 0;
          const bNext = b.nextReviewAt ?? 0;
          if (aNext !== bNext) return aNext - bNext;
          return (a.reviewCount || 0) - (b.reviewCount || 0);
        });
      const scheduledIds = new Set(scheduled.map((c) => c.id));
      const newSlice =
        remainingNewQuota > 0
          ? categoryMatchedCards
              .filter((c) => isCardNew(c) && !scheduledIds.has(c.id))
              .slice(0, remainingNewQuota)
          : [];
      return [...scheduled, ...newSlice];
    }
    if (queueMode === 'hardest') {
      return categoryMatchedCards
        .filter((c) => (c.lapseCount || 0) > 0)
        .sort(
          (a, b) =>
            (b.lapseCount || 0) - (a.lapseCount || 0) ||
            (a.reviewCount || 0) - (b.reviewCount || 0)
        );
    }
    return categoryMatchedCards.filter((c) => !c.mastered);
  }, [cards, categoryMatchedCards, dayReview, queueMode, sessionNow, remainingNewQuota]);

  // Single consolidated queue synchronization effect
  useEffect(() => {
    const poolIds = poolCards.map((c) => c.id);
    const nextQueueKey = dayReview
      ? `day:${dayReview.dateLabel}:${dayReview.wordIds.length}`
      : `${queueMode}::${activeCategory}`;
    const modeOrCategoryChanged = prevQueueKeyRef.current !== nextQueueKey;

    if (modeOrCategoryChanged) {
      prevQueueKeyRef.current = nextQueueKey;
      requeuedDueIdsRef.current.clear();
      setSessionNow(Date.now());
      setSessionQueueIds(poolIds);
      const pendingId = pendingFocusCardIdRef.current;
      if (pendingId) {
        const targetIdx = poolIds.indexOf(pendingId);
        setQueueCursor(targetIdx >= 0 ? targetIdx : 0);
        if (targetIdx >= 0) {
          pendingFocusCardIdRef.current = null;
        }
      } else {
        setQueueCursor(0);
      }
      setFlipped(false);
      setTypedAnswer('');
      setHintStep(0);
      setTypingStatus('idle');
      setQuizChosenMeaning(null);
      return;
    }

    const poolSet = new Set(poolIds);
    setSessionQueueIds((prev) => {
      const kept = prev.filter((id) => poolSet.has(id));
      const keptSet = new Set(kept);
      const added = poolIds.filter((id) => !keptSet.has(id));
      const next = [...kept, ...added];
      if (
        next.length === prev.length &&
        next.every((id, i) => id === prev[i])
      ) {
        return prev;
      }
      return next;
    });

    if (pendingFocusCardIdRef.current) {
      const targetIdx = poolIds.indexOf(pendingFocusCardIdRef.current);
      if (targetIdx >= 0) {
        pendingFocusCardIdRef.current = null;
        setQueueCursor(targetIdx);
        setFlipped(false);
      }
    }
  }, [poolCards, queueMode, activeCategory, dayReview]);

  // Resolve active ordered cards list
  const orderedCards = useMemo(() => {
    const byId = new Map(cards.map((c) => [c.id, c]));
    return sessionQueueIds
      .map((id) => byId.get(id))
      .filter((c): c is VocabCard => Boolean(c));
  }, [cards, sessionQueueIds]);

  const safeCursor =
    orderedCards.length > 0
      ? Math.max(0, Math.min(queueCursor, orderedCards.length - 1))
      : 0;
  const currentCard = orderedCards[safeCursor] || null;

  const isSessionGoalReached =
    !dayReview && queueMode === 'due' && orderedCards.length === 0 && activeAllCards.length > 0;

  // Keep parent OrbitalStage selection synced with current review card
  useEffect(() => {
    const targetId = currentCard?.id ?? null;
    if (targetId !== selectedCardId) {
      onSelectCardId(targetId);
    }
  }, [currentCard?.id, selectedCardId, onSelectCardId]);

  const resetCardInteractiveState = useCallback(() => {
    setFlipped(false);
    setTypedAnswer('');
    setHintStep(0);
    setTypingStatus('idle');
    setQuizChosenMeaning(null);
    setDragX(0);
  }, []);

  const speakCurrent = useCallback(
    (card: VocabCard | null = currentCard) => {
      if (!card) return;
      speakWord(card.word, { accent, rate: speechRate, voiceGender });
    },
    [currentCard, accent, speechRate, voiceGender]
  );

  // Stop any playing audio and reset card-local Cloze/Collocation status when switching cards or unmounting
  useEffect(() => {
    setClozeMasked(false);
    setCollocStatus('idle');
    if (collocTimerRef.current !== null) {
      window.clearTimeout(collocTimerRef.current);
      collocTimerRef.current = null;
    }
    return () => {
      stopAllAudio();
    };
  }, [currentCard?.id]);

  // Auto-pronounce when word is revealed or card changes (if enabled)
  const lastSpokenKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!autoPronounce || !currentCard || isSessionGoalReached) return;
    const shouldSpeakNow =
      (studyMode === 'flashcard' && !flipped) ||
      (studyMode === 'reverse' && flipped) ||
      (studyMode === 'quiz' &&
        ((quizSubMode === 'choices' && quizChosenMeaning === null) ||
          (quizSubMode === 'typing' && typingStatus !== 'idle')));
    if (!shouldSpeakNow) return;

    const key = `${currentCard.id}:${studyMode}:${quizSubMode}:${flipped}:${typingStatus}`;
    if (lastSpokenKeyRef.current === key) return;
    lastSpokenKeyRef.current = key;
    speakCurrent(currentCard);
  }, [
    autoPronounce,
    currentCard,
    studyMode,
    quizSubMode,
    flipped,
    typingStatus,
    quizChosenMeaning,
    isSessionGoalReached,
    speakCurrent,
  ]);

  const handlePrev = useCallback(() => {
    if (!orderedCards.length) return;
    setQueueCursor(
      (safeCursor - 1 + orderedCards.length) % orderedCards.length
    );
    resetCardInteractiveState();
  }, [orderedCards.length, safeCursor, resetCardInteractiveState]);

  const handleNext = useCallback(() => {
    if (!orderedCards.length) return;
    setQueueCursor((safeCursor + 1) % orderedCards.length);
    resetCardInteractiveState();
  }, [orderedCards.length, safeCursor, resetCardInteractiveState]);

  const handleShuffle = useCallback(() => {
    if (orderedCards.length < 2) return;
    const nextIds = orderedCards.map((c) => c.id);
    for (let i = nextIds.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [nextIds[i], nextIds[j]] = [nextIds[j], nextIds[i]];
    }
    setSessionQueueIds(nextIds);
    setQueueCursor(0);
    resetCardInteractiveState();
  }, [orderedCards, resetCardInteractiveState]);

  const handleAgain = useCallback(async () => {
    if (!currentCard || busyReview) return;
    setBusyReview(true);
    try {
      const targetId = currentCard.id;
      if (queueMode === 'due') {
        requeuedDueIdsRef.current.add(targetId);
      }
      await onSrsReview(currentCard, 'again');
      // Re-queue current card 3-5 positions later in this session
      setSessionQueueIds((prev) => {
        if (prev.length <= 1) return prev;
        const idx = prev.indexOf(targetId);
        if (idx < 0) return prev;
        const without = prev.filter((id) => id !== targetId);
        const offset = 3 + (hashNumber(targetId) % 3); // 3, 4, or 5
        const insertAt = Math.min(without.length, idx + offset);
        const next = [...without];
        next.splice(insertAt, 0, targetId);
        return next;
      });
      setQueueCursor((c) => {
        const len = orderedCards.length;
        if (len <= 1) return 0;
        return c >= len - 1 ? 0 : c;
      });
      resetCardInteractiveState();
    } finally {
      setBusyReview(false);
    }
  }, [currentCard, busyReview, onSrsReview, queueMode, orderedCards.length, resetCardInteractiveState]);

  const handleGotIt = useCallback(async () => {
    if (!currentCard || busyReview) return;
    const willMaster = (currentCard.reviewCount || 0) + 1 >= MASTERY_THRESHOLD;
    setBusyReview(true);
    if (willMaster) {
      setGraduating(true);
      await new Promise((r) => setTimeout(r, 560));
      setGraduating(false);
    }
    try {
      const cardId = currentCard.id;
      requeuedDueIdsRef.current.delete(cardId);
      await onSrsReview(currentCard, 'pass');
      if (queueMode === 'due' || willMaster) {
        // Card leaves Due / active queue smoothly
        setSessionQueueIds((prev) => prev.filter((id) => id !== cardId));
        setQueueCursor((c) =>
          orderedCards.length <= 1 ? 0 : Math.min(c, orderedCards.length - 2)
        );
      } else {
        setQueueCursor((c) =>
          orderedCards.length <= 1 ? 0 : (c + 1) % orderedCards.length
        );
      }
      resetCardInteractiveState();
    } finally {
      setBusyReview(false);
    }
  }, [
    currentCard,
    busyReview,
    onSrsReview,
    queueMode,
    orderedCards.length,
    resetCardInteractiveState,
  ]);

  const handleAlreadyKnowClick = useCallback(async () => {
    if (!currentCard || busyReview || currentCard.mastered) return;
    const cardId = currentCard.id;
    setBusyReview(true);
    setGraduating(true);
    await new Promise((r) => setTimeout(r, 420));
    setGraduating(false);
    try {
      requeuedDueIdsRef.current.delete(cardId);
      await onAlreadyKnow(currentCard);
      setSessionQueueIds((prev) => prev.filter((id) => id !== cardId));
      setQueueCursor((c) =>
        orderedCards.length <= 1 ? 0 : Math.min(c, orderedCards.length - 2)
      );
      resetCardInteractiveState();
    } finally {
      setBusyReview(false);
    }
  }, [currentCard, busyReview, onAlreadyKnow, orderedCards.length, resetCardInteractiveState]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) {
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
      ) {
        return;
      }
      if (!currentCard || isSessionGoalReached) return;
      if (e.code === 'Space' && (studyMode === 'flashcard' || studyMode === 'reverse')) {
        e.preventDefault();
        setFlipped((f) => !f);
      } else if (e.key === '1') {
        e.preventDefault();
        void handleAgain();
      } else if (e.key === '2' || (e.key === 'Enter' && studyMode !== 'quiz')) {
        e.preventDefault();
        void handleGotIt();
      } else if (e.key === 'ArrowRight') {
        if (isRtl) handlePrev();
        else handleNext();
      } else if (e.key === 'ArrowLeft') {
        if (isRtl) handleNext();
        else handlePrev();
      } else if (e.key.toLowerCase() === 'p') {
        speakCurrent(currentCard);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    currentCard,
    isSessionGoalReached,
    studyMode,
    isRtl,
    handlePrev,
    handleNext,
    handleAgain,
    handleGotIt,
    speakCurrent,
  ]);

  // Quiz 4-choice options generator (1 correct + up to 3 distractors from user's deck)
  const quizChoices = useMemo(() => {
    if (!currentCard) return [];
    const seen = new Set<string>([currentCard.meaning.trim().toLowerCase()]);
    const candidates = cards
      .filter((c) => c.id !== currentCard.id && c.meaning.trim())
      .sort((a, b) => {
        const aSameCat = a.category === currentCard.category ? 0 : 1;
        const bSameCat = b.category === currentCard.category ? 0 : 1;
        if (aSameCat !== bSameCat) return aSameCat - bSameCat;
        return (
          (hashNumber(`${currentCard.id}:${a.id}`) % 997) -
          (hashNumber(`${currentCard.id}:${b.id}`) % 997)
        );
      });

    const distractors: string[] = [];
    for (const c of candidates) {
      const key = c.meaning.trim().toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      distractors.push(c.meaning);
      if (distractors.length >= 3) break;
    }

    const combined = [currentCard.meaning, ...distractors];
    // Deterministic shuffle per card & reviewCount
    return combined
      .map((option) => ({
        option,
        rank: hashNumber(`${currentCard.id}:${currentCard.reviewCount}:${option}`),
      }))
      .sort((a, b) => a.rank - b.rank)
      .map((x) => x.option);
  }, [currentCard, cards]);

  const commitNewCategory = async () => {
    const trimmed = newCatName.trim();
    setAddingCat(false);
    setNewCatName('');
    if (trimmed && !categories.includes(trimmed)) {
      await onAddCategory(trimmed);
    }
  };

  const handleCheckTyping = () => {
    if (!currentCard || !typedAnswer.trim()) return;
    const isMatch =
      typedAnswer.trim().toLowerCase() === currentCard.word.trim().toLowerCase();
    const nextStatus: 'correct' | 'incorrect' = isMatch ? 'correct' : 'incorrect';
    setTypingStatus(nextStatus);
    if (autoPronounce) {
      // Mark key before calling speakCurrent so the auto-pronounce effect won't trigger a second playback
      lastSpokenKeyRef.current = `${currentCard.id}:${studyMode}:${quizSubMode}:${flipped}:${nextStatus}`;
      speakCurrent(currentCard);
    }
  };

  const handleTypingHint = () => {
    if (!currentCard) return;
    const targetWord = currentCard.word.trim();
    const nextStep = Math.min(targetWord.length, hintStep + Math.max(1, Math.ceil(targetWord.length / 4)));
    setHintStep(nextStep);
    setTypedAnswer(targetWord.slice(0, nextStep));
    typingInputRef.current?.focus();
  };

  // Horizontal swipe gesture handlers for mobile/tablet (touch-action: pan-y prevents scroll lock)
  const onCardPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!currentCard || (studyMode !== 'flashcard' && studyMode !== 'reverse')) return;
    if ((e.target as HTMLElement)?.closest('button')) return;
    swipeRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lockedHorizontal: false,
      didDrag: false,
    };
  };

  const onCardPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const st = swipeRef.current;
    if (st.pointerId !== e.pointerId) return;
    const dx = e.clientX - st.startX;
    const dy = e.clientY - st.startY;
    if (!st.lockedHorizontal) {
      if (Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy) * 1.25) {
        st.lockedHorizontal = true;
        st.didDrag = true;
      } else if (Math.abs(dy) > 18) {
        st.pointerId = null;
        return;
      }
    }
    if (st.lockedHorizontal) {
      setDragX(Math.max(-150, Math.min(150, dx)));
    }
  };

  const finishCardSwipe = (e: ReactPointerEvent<HTMLDivElement>) => {
    const st = swipeRef.current;
    if (st.pointerId !== e.pointerId) return;
    const dx = e.clientX - st.startX;
    const wasHorizontal = st.lockedHorizontal;
    st.pointerId = null;
    st.lockedHorizontal = false;
    setDragX(0);

    if (wasHorizontal) {
      if (dx >= 84) {
        void handleGotIt();
      } else if (dx <= -84) {
        void handleAgain();
      }
    }
  };

  const reviewCount = currentCard?.reviewCount || 0;
  const stageStyle = getYellowStageStyle(reviewCount);
  const totalCategoryBadgeCount = categories.length + (uncatCount > 0 ? 1 : 0);
  const activeFilterLabel =
    activeCategory === '__all__'
      ? null
      : activeCategory === '__nocat__'
      ? t.noCategory
      : formatCategoryName(activeCategory, lang);

  const handleFetchCollocationsForCard = async (card: VocabCard) => {
    if (!onUpdateCard || collocStatus === 'loading') return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setCollocStatus('offline');
      return;
    }
    const targetId = card.id;
    setCollocStatus('loading');
    try {
      const list = await fetchCollocations(card.word);
      if (currentCard?.id !== targetId) return;
      if (list.length === 0) {
        setCollocStatus('none');
      } else {
        const nextNotes = appendCollocationsToNotes(card.notes || '', list);
        await onUpdateCard(card.id, { notes: nextNotes });
        if (currentCard?.id !== targetId) return;
        setCollocStatus('added');
      }
    } catch (err) {
      if (currentCard?.id !== targetId) return;
      if (
        err instanceof CollocationsError &&
        err.message.toLowerCase().includes('network')
      ) {
        setCollocStatus('offline');
      } else {
        setCollocStatus('error');
      }
    }
    if (collocTimerRef.current !== null) {
      window.clearTimeout(collocTimerRef.current);
    }
    collocTimerRef.current = window.setTimeout(() => {
      setCollocStatus('idle');
      collocTimerRef.current = null;
    }, 2400);
  };

  const renderRichBackDetails = (card: VocabCard) => {
    const cleanWord = card.word.trim();
    const youglishUrl = `https://youglish.com/pronounce/${encodeURIComponent(
      cleanWord
    )}/english/${accent === 'UK' ? 'uk' : 'us'}`;
    const exampleChunks = card.example
      ? splitExampleForCloze(card.example, card.word)
      : [];

    return (
      <div className="mt-2.5 w-full space-y-2 text-center">
        {(card.phonetic || card.partOfSpeech) && (
          <div
            dir="ltr"
            className="flex flex-wrap items-center justify-center gap-2 text-xs text-[#625B54] dark:text-white/75"
          >
            {sanitizePhonetic(card.phonetic) && (
              <span className="font-phonetic text-[#B45309] dark:text-[#fde047]">
                {sanitizePhonetic(card.phonetic)}
              </span>
            )}
            {card.phonetic && card.partOfSpeech && (
              <span aria-hidden="true" className="text-[#1A1715]/30 dark:text-white/30">
                ·
              </span>
            )}
            {card.partOfSpeech && (
              <span className="text-[#625B54] dark:text-white/70">{card.partOfSpeech}</span>
            )}
          </div>
        )}

        {card.example && (
          <div className="mx-auto flex max-w-md items-start justify-center gap-1.5">
            <p
              dir="auto"
              className="text-xs leading-relaxed text-[#625B54] italic dark:text-white/85"
            >
              “
              {exampleChunks.map((chunk, i) =>
                chunk.match ? (
                  clozeMasked ? (
                    <button
                      key={i}
                      type="button"
                      onPointerDown={(e) => e.stopPropagation()}
                      onTouchStart={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        setClozeMasked(false);
                      }}
                      title={t.clozeBlankTitle}
                      aria-label={t.clozeShowAria}
                      className="mx-0.5 inline-flex items-center rounded border border-[#D97706]/50 bg-[#FEF3C7]/75 px-1.5 py-0 font-mono text-[11px] font-bold not-italic text-[#92400E] hover:bg-[#FDE68A] dark:border-[#fde047]/45 dark:bg-[#fde047]/15 dark:text-[#fef08a] dark:hover:bg-[#fde047]/25 cursor-pointer"
                    >
                      _____
                    </button>
                  ) : (
                    <span
                      key={i}
                      className="font-semibold not-italic text-[#92400E] underline decoration-[#D97706]/60 underline-offset-2 dark:text-[#fef08a] dark:decoration-[#facc15]/60"
                    >
                      {chunk.text}
                    </span>
                  )
                ) : (
                  <span key={i}>{chunk.text}</span>
                )
              )}
              ”
            </p>
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                setClozeMasked((prev) => !prev);
              }}
              aria-label={clozeMasked ? t.clozeShowAria : t.clozeHideAria}
              title={clozeMasked ? t.clozeShowAria : t.clozeHideAria}
              aria-pressed={clozeMasked}
              className={`tactile-btn-sm mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-colors cursor-pointer ${
                clozeMasked
                  ? 'border-[#B45309]/45 bg-[#FEF3C7]/85 text-[#92400E] dark:border-[#fde047]/45 dark:bg-[#fde047]/15 dark:text-[#fef08a]'
                  : 'border-[#1A1715]/10 bg-[#1A1715]/[0.04] text-[#625B54] hover:text-[#1A1715] dark:border-white/10 dark:bg-white/[0.05] dark:text-white/60 dark:hover:text-white'
              }`}
            >
              {clozeMasked ? (
                <Eye className="h-3 w-3" aria-hidden="true" />
              ) : (
                <EyeOff className="h-3 w-3" aria-hidden="true" />
              )}
            </button>
          </div>
        )}

        {card.synonyms && card.synonyms.length > 0 && (
          <p dir="ltr" className="text-[11px] text-[#92400E] dark:text-[#fde047]/90">
            <span className="text-[#8A8177] dark:text-white/55">{t.synonyms}: </span>
            {card.synonyms.slice(0, 6).join(', ')}
          </p>
        )}

        {card.antonyms && card.antonyms.length > 0 && (
          <p dir="ltr" className="text-[11px] text-[#0369A1] dark:text-sky-300/90">
            <span className="text-[#8A8177] dark:text-white/55">{t.antonymsLabel}: </span>
            {card.antonyms.slice(0, 4).join(', ')}
          </p>
        )}

        {card.mnemonic?.trim() && (
          <div
            dir="auto"
            className="liquid-glass mx-auto flex max-w-md items-start justify-center gap-1.5 rounded-lg border border-[#B45309]/30 bg-[#FEF3C7]/55 px-3 py-1.5 text-[11px] text-[#92400E] dark:border-[#fde047]/30 dark:bg-[#fde047]/10 dark:text-[#fef08a]"
          >
            <Lightbulb
              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#B45309] dark:text-[#fde047]"
              aria-hidden="true"
            />
            <span className="leading-relaxed">{card.mnemonic.trim()}</span>
          </div>
        )}

        {card.notes && (
          <p
            dir="auto"
            className="mx-auto max-w-md rounded-lg border border-[#1A1715]/10 bg-[#1A1715]/[0.04] px-3 py-1.5 text-[11px] text-[#625B54] dark:border-white/10 dark:bg-white/[0.04] dark:text-white/80"
          >
            {card.notes}
          </p>
        )}

        {/* Quiet secondary utilities: YouGlish + 1-Click Collocations */}
        <div className="flex flex-wrap items-center justify-center gap-1.5 pt-0.5">
          {cleanWord && (
            <a
              href={youglishUrl}
              target="_blank"
              rel="noopener noreferrer"
              onPointerDown={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              title={t.youglishTooltip}
              aria-label={t.youglishTooltip}
              className="tactile-btn-sm inline-flex items-center gap-1 rounded-full border border-[#1A1715]/10 bg-[#1A1715]/[0.03] px-2.5 py-1 text-[10px] font-medium text-[#625B54] hover:border-[#B45309]/35 hover:text-[#B45309] dark:border-white/10 dark:bg-white/[0.04] dark:text-white/65 dark:hover:border-[#fde047]/35 dark:hover:text-[#fde047]"
            >
              <PlayCircle className="h-3 w-3" aria-hidden="true" />
              <span>{t.youglishShort}</span>
            </a>
          )}
          {onUpdateCard && cleanWord && (
            <button
              type="button"
              disabled={collocStatus === 'loading'}
              onPointerDown={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                void handleFetchCollocationsForCard(card);
              }}
              className={`tactile-btn-sm inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-medium transition-colors disabled:opacity-60 cursor-pointer ${
                collocStatus === 'added'
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-800 dark:border-emerald-400/40 dark:bg-emerald-400/15 dark:text-emerald-200'
                  : collocStatus === 'offline' || collocStatus === 'error'
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-800 dark:border-amber-400/40 dark:bg-amber-400/15 dark:text-amber-200'
                  : 'border-[#1A1715]/10 bg-[#1A1715]/[0.03] text-[#625B54] hover:border-[#B45309]/35 hover:text-[#B45309] dark:border-white/10 dark:bg-white/[0.04] dark:text-white/65 dark:hover:border-[#fde047]/35 dark:hover:text-[#fde047]'
              }`}
            >
              {collocStatus === 'loading' ? (
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              ) : collocStatus === 'added' ? (
                <Check className="h-3 w-3" aria-hidden="true" />
              ) : (
                <Link2 className="h-3 w-3" aria-hidden="true" />
              )}
              <span>
                {collocStatus === 'loading'
                  ? t.collocationsLoading
                  : collocStatus === 'added'
                  ? t.collocationsAdded
                  : collocStatus === 'none'
                  ? t.collocationsNone
                  : collocStatus === 'offline'
                  ? t.collocationsOffline
                  : collocStatus === 'error'
                  ? t.collocationsError
                  : t.collocationsBtn}
              </span>
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <section
      id="study-section"
      className="relative scroll-mt-24 border-t border-[#1A1715]/10 bg-[#F7F4EE] py-10 sm:py-14 dark:border-white/[0.08] dark:bg-black"
    >
      <div className="mx-auto max-w-4xl px-4 sm:px-8">
        {/* Smart Daily Pacing Stats Strip */}
        <div className="mb-4 space-y-2.5 border-b border-[#1A1715]/10 pb-4 text-xs dark:border-white/[0.08]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[#625B54] dark:text-white/80">
              <span className="inline-flex items-center gap-1.5">
                <span className="text-[#8A8177] dark:text-white/55">{t.statDueToday}:</span>
                <span className="font-mono-nums font-semibold text-[#B45309] dark:text-[#fde047]">
                  {dueAllCount}
                </span>
              </span>
              <span aria-hidden="true" className="text-[#1A1715]/20 dark:text-white/25">
                ·
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="text-[#8A8177] dark:text-white/55">{t.statCompletedToday}:</span>
                <span className="font-mono-nums font-semibold text-[#1A1715] dark:text-white">
                  {studyStats.completedToday}
                </span>
              </span>
              <span aria-hidden="true" className="text-[#1A1715]/20 dark:text-white/25">
                ·
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Flame className="h-3.5 w-3.5 text-[#D97706] dark:text-amber-400" aria-hidden="true" />
                <span className="text-[#8A8177] dark:text-white/55">{t.statStreak}:</span>
                <span className="font-mono-nums font-semibold text-[#1A1715] dark:text-white">
                  {t.streakDays(studyStats.streak)}
                </span>
              </span>
              <span aria-hidden="true" className="text-[#1A1715]/20 dark:text-white/25">
                ·
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="text-[#8A8177] dark:text-white/55">{t.statHardest}:</span>
                <span className="font-mono-nums font-semibold text-[#C2410C] dark:text-amber-300">
                  {hardestAllCount}
                </span>
              </span>
            </div>

            {/* New / Day Pacing Selector + Progress Chart Toggle */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] text-[#625B54] whitespace-nowrap dark:text-white/60">
                  {t.newPerDayLabel}:
                </span>
                <div className="inline-flex rounded-lg border border-[#1A1715]/12 bg-[#1A1715]/[0.04] p-0.5 dark:border-white/15 dark:bg-white/[0.04]">
                  {NEW_CARDS_PER_DAY_OPTIONS.map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => onChangeNewCardsPerDay(opt)}
                      className={`tactile-btn-sm rounded-md px-2 py-1 text-[11px] font-mono-nums font-medium cursor-pointer ${
                        newCardsPerDay === opt
                          ? 'bg-[#D97706] font-bold text-[#FFFDF9] dark:bg-[#facc15] dark:text-black'
                          : 'text-[#625B54] hover:text-[#1A1715] dark:text-white/75 dark:hover:text-white'
                      }`}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                aria-expanded={showProgress}
                onClick={() => setShowProgress((v) => !v)}
                className={`tactile-btn-sm inline-flex min-h-[30px] items-center gap-1.5 rounded-xl border px-2.5 py-1 text-[11px] font-medium cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] dark:focus-visible:ring-[#facc15] ${
                  showProgress
                    ? 'border-[#B45309]/40 bg-[#FEF3C7] text-[#92400E] dark:border-[#fde047]/55 dark:bg-[#fde047]/15 dark:text-[#fef08a]'
                    : 'border-[#1A1715]/14 bg-[#FFFDF9] text-[#1A1715] hover:bg-[#F1ECE1] dark:border-white/15 dark:bg-white/[0.03] dark:text-white/80 dark:hover:bg-white/[0.08] dark:hover:text-white'
                }`}
              >
                <BarChart3 className="tactile-icon-shift h-3.5 w-3.5" aria-hidden="true" />
                <span>{t.progressToggleLabel}</span>
              </button>
            </div>
          </div>

          {/* Secondary Pacing Metadata: New Today (with Extra glow badge) + Backlog */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-2">
              {(studyStats.newStudiedToday > 0 || extraNewToday > 0) && (
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono-nums font-medium ${
                    extraNewToday > 0
                      ? 'border-emerald-600/30 bg-emerald-50 text-emerald-800 dark:border-emerald-400/45 dark:bg-emerald-500/12 dark:text-emerald-200 dark:shadow-[0_0_12px_rgba(52,211,153,0.22)]'
                      : 'border-[#B45309]/25 bg-[#FEF3C7] text-[#92400E] dark:border-[#fde047]/30 dark:bg-[#facc15]/10 dark:text-[#fef08a]'
                  }`}
                >
                  <span>{t.newTodayLabel(studyStats.newStudiedToday, newCardsPerDay)}</span>
                  {extraNewToday > 0 && (
                    <span className="font-bold text-[#92400E] dark:text-[#fef08a]">
                      ({t.extraNewBadge(extraNewToday)}!)
                    </span>
                  )}
                </span>
              )}
            </div>
            <span className="font-mono-nums text-[#8A8177] dark:text-white/55">
              {t.backlogSummary(scheduledDueAllCount, backlogNewAllCount)}
            </span>
          </div>
        </div>

        {/* Collapsible Weekly / Monthly Pure-SVG Progress Chart */}
        {showProgress && (
          <SectionErrorBoundary lang={lang}>
            <Suspense
              fallback={
                <div className="liquid-glass mb-5 h-[268px] rounded-2xl bg-[#FFFDF9] p-4 sm:p-5 dark:bg-[#080a11]/90">
                  <div className="skeleton-shimmer mb-4 h-5 w-36 rounded-lg" />
                  <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {[0, 1, 2, 3].map((i) => (
                      <div key={i} className="skeleton-shimmer h-14 rounded-xl" />
                    ))}
                  </div>
                  <div className="skeleton-shimmer h-36 w-full rounded-xl" />
                </div>
              }
            >
              <ProgressChart
                lang={lang}
                voiceGender={voiceGender}
                accent={accent}
                speechRate={speechRate}
                hasCustomCategoryOrder={hasCustomCategoryOrder}
                cards={cards}
                categories={categories}
                dailyHistory={studyStats.dailyHistory}
                newCardsPerDay={newCardsPerDay}
                onStudyCategory={handleStudyCategoryFromProgress}
                onStartDayReview={handleStartDayReview}
              />
            </Suspense>
          </SectionErrorBoundary>
        )}

        {/* Compact Smoked-Glass Queue Dock beside Audio Controls */}
        <div className="mb-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative w-full overflow-visible lg:w-auto lg:min-w-[445px] lg:max-w-[505px]">
            <div className="relative overflow-visible rounded-2xl border border-[#1A1715]/10 bg-[#F1ECE1]/90 p-1 backdrop-blur-md shadow-[inset_0_1px_0_rgba(255,255,255,0.75)] dark:border-white/[0.07] dark:bg-white/[0.025] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
              <div className="grid w-full grid-cols-[1.5fr_1.2fr_1.05fr] items-stretch gap-1.5 overflow-visible sm:grid-cols-[2.05fr_1.3fr_1.02fr] sm:gap-2">
                {/* Due Today */}
                <div className="relative min-w-0 overflow-visible">
                  <button
                    type="button"
                    onClick={() => {
                      setDayReview(null);
                      requeuedDueIdsRef.current.clear();
                      setSessionNow(Date.now());
                      setQueueMode('due');
                    }}
                    className={`tactile-btn relative inline-flex min-h-[40px] w-full items-center justify-center gap-0.5 rounded-xl border px-1 py-1.5 text-[10px] tracking-[-0.02em] whitespace-nowrap cursor-pointer sm:gap-1 sm:px-2 sm:text-[11px] sm:tracking-normal ${
                      queueMode === 'due'
                        ? 'border-[#D97706]/50 bg-gradient-to-r from-[#F59E0B] to-[#D97706] font-bold text-[#FFFDF9] shadow-[0_4px_14px_rgba(217,119,6,0.28)] dark:border-[#fef08a]/70 dark:from-[#facc15] dark:to-[#facc15] dark:text-black dark:shadow-[0_4px_16px_rgba(250,204,21,0.3)]'
                        : 'border-[#1A1715]/10 bg-[#FFFDF9]/85 font-medium text-[#1A1715]/85 hover:border-[#1A1715]/20 hover:bg-[#FFFDF9] hover:text-[#1A1715] dark:border-white/[0.11] dark:bg-white/[0.035] dark:text-white/85 dark:backdrop-blur-md dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] dark:hover:border-white/20 dark:hover:bg-white/[0.08] dark:hover:text-white'
                    }`}
                  >
                    <span>{t.queueDueToday}</span>
                    <span className="font-mono-nums opacity-80">({dueAllCount})</span>
                  </button>
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute top-2 bottom-2 -end-[3.5px] w-px rounded-full bg-gradient-to-b from-transparent via-[#1A1715]/15 to-transparent sm:-end-[4.5px] dark:via-white/15"
                  />
                </div>

                {/* Hardest Words (fiery yellow-to-orange with unclipped rising embers) */}
                <div className="relative min-w-0 overflow-visible">
                  <button
                    type="button"
                    onClick={() => setQueueMode('hardest')}
                    className={`tactile-btn relative inline-flex min-h-[40px] w-full items-center justify-center gap-0.5 overflow-visible rounded-xl border px-1 py-1.5 text-[10px] tracking-[-0.02em] whitespace-nowrap cursor-pointer sm:gap-1 sm:px-2 sm:text-[11px] sm:tracking-normal ${
                      queueMode === 'hardest'
                        ? 'border-[#EA580C]/70 bg-gradient-to-r from-[#F59E0B] via-[#EA580C] to-[#C2410C] font-bold text-[#FFFDF9] shadow-[0_6px_18px_rgba(234,88,12,0.38)] dark:border-[#fef08a]/80 dark:from-[#fef08a] dark:via-[#facc15] dark:via-60% dark:to-[#f97316] dark:text-black dark:shadow-[0_0_20px_rgba(250,204,21,0.55),0_0_36px_rgba(249,115,22,0.38)]'
                        : 'border-[#1A1715]/10 bg-[#FFFDF9]/85 font-medium text-[#1A1715]/85 hover:border-[#1A1715]/20 hover:bg-[#FFFDF9] hover:text-[#1A1715] dark:border-white/[0.11] dark:bg-white/[0.035] dark:text-white/85 dark:backdrop-blur-md dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] dark:hover:border-white/20 dark:hover:bg-white/[0.08] dark:hover:text-white'
                    }`}
                  >
                    {queueMode === 'hardest' && (
                      <>
                        <span
                          aria-hidden="true"
                          className="hardest-flame-edge absolute inset-x-1 -bottom-[2px] h-1.5 rounded-full bg-gradient-to-r from-transparent via-[#fb923c]/90 to-transparent blur-[2px]"
                        />
                        {HARDEST_EMBERS.map((em, i) => (
                          <span
                            key={i}
                            aria-hidden="true"
                            style={
                              {
                                left: em.left,
                                width: em.size,
                                height: em.size,
                                backgroundColor: em.color,
                                boxShadow: `0 0 6px ${em.color}`,
                                '--ember-dx': em.dx,
                                '--ember-dur': em.dur,
                                '--ember-delay': em.delay,
                              } as CSSProperties
                            }
                            className="hardest-ember"
                          />
                        ))}
                      </>
                    )}
                    <span className="relative z-10">{t.queueHardest}</span>
                    <span className="relative z-10 font-mono-nums opacity-80">
                      ({hardestAllCount})
                    </span>
                  </button>
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute top-2 bottom-2 -end-[3.5px] w-px rounded-full bg-gradient-to-b from-transparent via-[#1A1715]/15 to-transparent sm:-end-[4.5px] dark:via-white/15"
                  />
                </div>

                {/* Browse All */}
                <div className="relative min-w-0 overflow-visible">
                  <button
                    type="button"
                    onClick={() => setQueueMode('all')}
                    className={`tactile-btn relative inline-flex min-h-[40px] w-full items-center justify-center gap-0.5 rounded-xl border px-1 py-1.5 text-[10px] tracking-[-0.02em] whitespace-nowrap cursor-pointer sm:gap-1 sm:px-2 sm:text-[11px] sm:tracking-normal ${
                      queueMode === 'all'
                        ? 'border-[#1A1715] bg-[#1A1715] font-bold text-[#FFFDF9] shadow-[0_4px_14px_rgba(26,23,21,0.2)] dark:border-white/80 dark:bg-white dark:text-black dark:shadow-[0_4px_14px_rgba(255,255,255,0.18)]'
                        : 'border-[#1A1715]/10 bg-[#FFFDF9]/85 font-medium text-[#1A1715]/85 hover:border-[#1A1715]/20 hover:bg-[#FFFDF9] hover:text-[#1A1715] dark:border-white/[0.11] dark:bg-white/[0.035] dark:text-white/85 dark:backdrop-blur-md dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] dark:hover:border-white/20 dark:hover:bg-white/[0.08] dark:hover:text-white'
                    }`}
                  >
                    <span>{t.queueBrowseAll}</span>
                    <span className="font-mono-nums opacity-80">
                      ({activeAllCards.length})
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Single Expandable Frosted Audio Orb / Pill (Hybrid Model A + B) */}
          <div ref={audioMenuRef} className="relative flex items-center justify-end text-[11px]">
            <button
              type="button"
              aria-expanded={audioMenuOpen}
              aria-haspopup="dialog"
              aria-label={t.audioSettingsAria}
              onClick={() => setAudioMenuOpen((open) => !open)}
              className={`liquid-glass tactile-btn-sm inline-flex min-h-[38px] items-center gap-2 rounded-full border px-3 py-1.5 font-medium transition-colors cursor-pointer ${
                audioMenuOpen
                  ? 'border-[#B45309]/45 bg-[#FEF3C7]/85 text-[#92400E] shadow-[0_6px_18px_rgba(180,83,9,0.16)] dark:border-[#fde047]/50 dark:bg-[#fde047]/12 dark:text-[#fef08a] dark:shadow-[0_6px_22px_rgba(250,204,21,0.18)]'
                  : 'border-[#1A1715]/12 bg-[#FFFDF9]/90 text-[#1A1715]/85 hover:border-[#B45309]/35 hover:text-[#1A1715] dark:border-white/14 dark:bg-white/[0.045] dark:text-white/85 dark:hover:border-[#fde047]/35 dark:hover:bg-white/[0.08] dark:hover:text-white'
              }`}
            >
              <span className="relative inline-flex items-center">
                <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                {autoPronounce && (
                  <span
                    aria-hidden="true"
                    className="absolute -top-0.5 -end-1 h-2 w-2 rounded-full bg-[#D97706] ring-2 ring-[#FFFDF9] shadow-[0_0_6px_rgba(217,119,6,0.75)] dark:bg-[#facc15] dark:ring-[#0b0d14] dark:shadow-[0_0_8px_rgba(250,204,21,0.9)]"
                  />
                )}
              </span>
              <span className="font-mono-nums text-[11px] font-semibold tracking-tight whitespace-nowrap">
                {accent} · {speechRate === 1 ? '1x' : '0.75x'}
              </span>
              <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[#1A1715]/[0.06] text-[#B45309] dark:bg-white/[0.08] dark:text-[#fde047]">
                <VoiceGenderIcon gender={voiceGender} className="h-3 w-3" />
              </span>
            </button>

            <AnimatePresence>
              {audioMenuOpen && (
                <motion.div
                  role="dialog"
                  aria-label={t.audioSettingsAria}
                  initial={{ opacity: 0, scale: 0.94, y: -6 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.95, y: -6 }}
                  transition={{ type: 'spring', stiffness: 460, damping: 32, mass: 0.7 }}
                  className="liquid-glass absolute top-full end-0 z-40 mt-2 w-[228px] max-w-[calc(100vw-2rem)] origin-top-end space-y-2.5 rounded-2xl border border-[#1A1715]/14 bg-[#FFFDF9]/98 p-3 shadow-[0_18px_48px_rgba(26,23,21,0.2)] backdrop-blur-xl dark:border-white/16 dark:bg-[#090c14]/95 dark:shadow-[0_20px_54px_rgba(0,0,0,0.8)]"
                >
                  {/* Top: Male / Female Voice Icons Directly Above US / UK */}
                  <div className="space-y-1.5">
                    <div className="grid grid-cols-2 gap-1.5">
                      {(['male', 'female'] as const).map((vg) => {
                        const active = voiceGender === vg;
                        const label = vg === 'male' ? t.voiceGenderMale : t.voiceGenderFemale;
                        return (
                          <button
                            key={vg}
                            type="button"
                            aria-label={label}
                            aria-pressed={active}
                            title={label}
                            onClick={() => onChangeVoiceGender(vg)}
                            className={`tactile-btn-sm inline-flex h-9 items-center justify-center rounded-xl border transition-all cursor-pointer ${
                              active
                                ? 'border-[#B45309]/45 bg-[#FEF3C7] text-[#92400E] shadow-sm dark:border-[#fde047]/60 dark:bg-[#fde047]/15 dark:text-[#fef08a] dark:shadow-[0_0_12px_rgba(250,204,21,0.2)]'
                                : 'border-[#1A1715]/10 bg-[#F1ECE1]/55 text-[#625B54] hover:border-[#1A1715]/20 hover:text-[#1A1715] dark:border-white/10 dark:bg-white/[0.03] dark:text-white/55 dark:hover:border-white/20 dark:hover:text-white'
                            }`}
                          >
                            <VoiceGenderIcon gender={vg} className="h-4 w-4" />
                          </button>
                        );
                      })}
                    </div>

                    <div className="grid grid-cols-2 gap-1 rounded-xl border border-[#1A1715]/12 bg-[#F1ECE1]/70 p-0.5 dark:border-white/14 dark:bg-white/[0.03]">
                      {(['US', 'UK'] as SpeechAccent[]).map((ac) => (
                        <button
                          key={ac}
                          type="button"
                          aria-pressed={accent === ac}
                          onClick={() => setAccent(ac)}
                          className={`tactile-btn-sm h-8 rounded-lg text-[11px] font-semibold cursor-pointer ${
                            accent === ac
                              ? 'bg-[#1A1715] text-[#FFFDF9] dark:bg-white dark:text-black'
                              : 'text-[#625B54] hover:text-[#1A1715] dark:text-white/75 dark:hover:text-white'
                          }`}
                        >
                          {ac === 'US' ? t.accentUS : t.accentUK}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Middle: Speed */}
                  <div className="space-y-1 border-t border-[#1A1715]/8 pt-2.5 dark:border-white/10">
                    <span className="block px-0.5 text-[10px] font-medium text-[#8A8177] dark:text-white/50">
                      {t.audioSpeedLabel}
                    </span>
                    <div className="grid grid-cols-2 gap-1 rounded-xl border border-[#1A1715]/12 bg-[#F1ECE1]/70 p-0.5 dark:border-white/14 dark:bg-white/[0.03]">
                      {([1, 0.75] as SpeechRate[]).map((sp) => (
                        <button
                          key={sp}
                          type="button"
                          aria-pressed={speechRate === sp}
                          onClick={() => setSpeechRate(sp)}
                          className={`tactile-btn-sm h-8 rounded-lg font-mono-nums text-[11px] font-medium cursor-pointer ${
                            speechRate === sp
                              ? 'bg-[#1A1715] text-[#FFFDF9] dark:bg-white dark:text-black'
                              : 'text-[#625B54] hover:text-[#1A1715] dark:text-white/75 dark:hover:text-white'
                          }`}
                        >
                          {sp === 1 ? t.speedNormal : t.speedSlow}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Bottom: Auto-speak Toggle */}
                  <button
                    type="button"
                    aria-pressed={autoPronounce}
                    onClick={() => setAutoPronounce((v) => !v)}
                    className={`tactile-btn-sm flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-[11px] font-medium transition-colors cursor-pointer ${
                      autoPronounce
                        ? 'border-[#B45309]/40 bg-[#FEF3C7]/90 text-[#92400E] dark:border-[#fde047]/55 dark:bg-[#fde047]/15 dark:text-[#fef08a]'
                        : 'border-[#1A1715]/12 bg-[#F1ECE1]/50 text-[#625B54] hover:text-[#1A1715] dark:border-white/12 dark:bg-white/[0.03] dark:text-white/75 dark:hover:text-white'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{t.autoPronounce}</span>
                    </span>
                    <span
                      aria-hidden="true"
                      className={`inline-flex h-4 w-7 items-center rounded-full p-0.5 transition-colors ${
                        autoPronounce
                          ? 'bg-[#D97706] justify-end dark:bg-[#facc15]'
                          : 'bg-[#1A1715]/20 justify-start dark:bg-white/20'
                      }`}
                    >
                      <span className="h-3 w-3 rounded-full bg-[#FFFDF9] shadow-sm dark:bg-[#090c14]" />
                    </span>
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Sequential Playing-Card (Pasoor / Hokm) Categories Deck */}
        <div className="mb-6 overflow-visible">
          <div className="relative flex flex-wrap items-center gap-2 overflow-visible">
            {/* Anchor Card: `All` (always stays at z-30) */}
            <button
              ref={allBtnRef}
              type="button"
              onClick={() => {
                if (deckPhase === 'tucking') {
                  clearDeckAnim();
                  setAllBump(false);
                  setCategoriesReemerging(false);
                  setDeckPhase('closed');
                  return;
                }
                if (deckPhase === 'open') {
                  if (activeCategory !== '__all__') {
                    onSelectCategory('__all__');
                  } else {
                    closeDeck();
                  }
                  return;
                }
                onSelectCategory('__all__');
              }}
              className={`relative z-30 inline-flex min-h-[36px] shrink-0 items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                allBump ? 'deck-all-bump' : ''
              } ${
                activeCategory === '__all__'
                  ? 'bg-[#1A1715] font-semibold text-[#FFFDF9] shadow-[0_6px_18px_rgba(26,23,21,0.16)] dark:bg-white dark:text-[#070812] dark:shadow-[0_6px_20px_rgba(255,255,255,0.16)]'
                  : 'border border-[#1A1715]/14 bg-[#FFFDF9] text-[#1A1715] hover:bg-[#F1ECE1] dark:border-white/15 dark:bg-[#0e111a] dark:text-white/85 dark:hover:bg-white/[0.09]'
              }`}
            >
              <span>{t.all}</span>
              <span className="font-mono-nums opacity-70">{activeAllCards.length}</span>
              {activeFilterLabel && deckPhase === 'closed' && (
                <span
                  aria-hidden="true"
                  className="h-2 w-2 rounded-full bg-[#F59E0B] shadow-[0_0_6px_#F59E0B] dark:bg-[#facc15] dark:shadow-[0_0_8px_#facc15]"
                />
              )}
            </button>

            {/* Closed / Tucking: `Categories` Trigger sits on the exact same axis */}
            {(deckPhase === 'closed' || deckPhase === 'tucking') && (
              <>
                <button
                  ref={triggerBtnRef}
                  type="button"
                  aria-expanded={false}
                  disabled={deckPhase === 'tucking'}
                  onClick={openDeck}
                  className={`relative z-20 inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg border border-[#1A1715]/14 bg-[#FFFDF9] px-3 py-1.5 text-xs font-medium text-[#1A1715] hover:border-[#B45309]/45 hover:bg-[#F1ECE1] whitespace-nowrap cursor-pointer dark:border-white/15 dark:bg-white/[0.04] dark:text-white/85 dark:hover:border-[#fde047]/45 dark:hover:bg-white/[0.08] dark:hover:text-white ${
                    deckPhase === 'tucking' ? 'pointer-events-none' : ''
                  } ${
                    activeFilterLabel && deckPhase === 'closed'
                      ? 'border-[#B45309]/40 ring-1 ring-[#B45309]/15 dark:border-[#fde047]/35 dark:ring-[#fde047]/20'
                      : ''
                  }`}
                >
                  <Layers className="h-3.5 w-3.5 text-[#B45309] dark:text-[#fde047]/85" aria-hidden="true" />
                  <span>{t.categoriesToggleLabel}</span>
                  {totalCategoryBadgeCount > 0 && (
                    <span className="rounded-md bg-[#1A1715]/[0.07] px-1.5 py-0.5 font-mono-nums text-[10px] text-[#1A1715] dark:bg-white/10 dark:text-white/90">
                      {t.categoriesCountBadge(totalCategoryBadgeCount)}
                    </span>
                  )}
                  {isRtl ? (
                    <ChevronLeft className="h-3.5 w-3.5 opacity-70" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 opacity-70" aria-hidden="true" />
                  )}
                </button>

                {activeFilterLabel && (
                  <span
                    className={`rounded-full border border-[#B45309]/30 bg-[#FEF3C7] px-2.5 py-1 text-[11px] font-medium text-[#92400E] transition-opacity duration-150 dark:border-[#fde047]/35 dark:bg-[#facc15]/10 dark:text-[#fef08a] ${
                      deckPhase === 'tucking' ? 'opacity-0' : 'opacity-100'
                    }`}
                  >
                    {t.activeFilterHint(activeFilterLabel)}
                  </span>
                )}
              </>
            )}

            {/* Open / Closing: Sequentially Dealt Category Hand */}
            {(deckPhase === 'open' || deckPhase === 'closing') && (
              <>
                {categories.map((cat) => {
                  const key = `cat:${cat}`;
                  const hue = categoryHue(cat);
                  const count = activeAllCards.filter((c) => c.category === cat).length;
                  const isSelected = activeCategory === cat;
                  const interactive = deckPhase === 'open';
                  return (
                    <span
                      key={cat}
                      ref={setCardRef(key)}
                      aria-hidden={!interactive}
                      className={`relative inline-flex items-center ${
                        interactive ? '' : 'pointer-events-none'
                      }`}
                    >
                      <button
                        type="button"
                        tabIndex={interactive ? 0 : -1}
                        onClick={() => onSelectCategory(cat)}
                        style={
                          !isSelected
                            ? ({ '--cat-h': String(hue) } as CSSProperties)
                            : undefined
                        }
                        className={`inline-flex min-h-[36px] items-center gap-2 rounded-lg border px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                          isSelected
                            ? 'border-transparent bg-gradient-to-r from-[#F59E0B] to-[#D97706] font-semibold text-[#FFFDF9] dark:from-[#fde047] dark:to-[#f59e0b] dark:text-black'
                            : 'cat-chip-hue hover:brightness-95 dark:hover:brightness-115'
                        }`}
                      >
                        <span>{formatCategoryName(cat, lang)}</span>
                        <span className="font-mono-nums opacity-80">{count}</span>
                      </button>
                      {manageMode && (
                        <button
                          type="button"
                          tabIndex={interactive ? 0 : -1}
                          onClick={(e) => {
                            e.stopPropagation();
                            void onRemoveCategory(cat);
                          }}
                          aria-label={t.removeCatAria}
                          className="absolute -top-2 end-[-6px] flex h-5 w-5 items-center justify-center rounded-full border border-[#dc2626] bg-[#fef2f2] text-[#b91c1c] hover:bg-[#dc2626] hover:text-white transition-colors cursor-pointer dark:border-[#f87171] dark:bg-[#1c1018] dark:text-[#fca5a5] dark:hover:bg-[#f87171] dark:hover:text-black"
                        >
                          <X className="h-3 w-3" aria-hidden="true" />
                        </button>
                      )}
                    </span>
                  );
                })}

                {uncatCount > 0 && (
                  <button
                    ref={setCardRef('__nocat__')}
                    type="button"
                    tabIndex={deckPhase === 'open' ? 0 : -1}
                    aria-hidden={deckPhase !== 'open'}
                    onClick={() => onSelectCategory('__nocat__')}
                    className={`inline-flex min-h-[36px] items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-medium whitespace-nowrap cursor-pointer ${
                      deckPhase === 'open' ? '' : 'pointer-events-none'
                    } ${
                      activeCategory === '__nocat__'
                        ? 'bg-[#1A1715] font-semibold text-[#FFFDF9] dark:bg-white dark:text-[#070812]'
                        : 'border border-[#1A1715]/14 bg-[#FFFDF9] text-[#1A1715] hover:bg-[#F1ECE1] dark:border-white/15 dark:bg-white/[0.04] dark:text-white/80 dark:hover:bg-white/[0.09]'
                    }`}
                  >
                    <span>{t.noCategory}</span>
                    <span className="font-mono-nums opacity-70">{uncatCount}</span>
                  </button>
                )}

                <span
                  ref={setCardRef('__add__')}
                  aria-hidden={deckPhase !== 'open'}
                  className={`relative inline-flex items-center ${
                    deckPhase === 'open' ? '' : 'pointer-events-none'
                  }`}
                >
                  {addingCat ? (
                    <span className="inline-flex items-center gap-1.5">
                      <input
                        ref={newCatInputRef}
                        type="text"
                        tabIndex={deckPhase === 'open' ? 0 : -1}
                        value={newCatName}
                        onChange={(e) => setNewCatName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void commitNewCategory();
                          if (e.key === 'Escape') {
                            setAddingCat(false);
                            setNewCatName('');
                          }
                        }}
                        placeholder={t.newCategoryPlaceholder}
                        className="w-36 rounded-lg border border-[#D97706] bg-[#FFFDF9] px-3 py-1.5 text-xs text-[#1A1715] placeholder:text-[#8A8177] focus:outline-none dark:border-[#facc15] dark:bg-black/50 dark:text-white dark:placeholder:text-white/50"
                      />
                      <button
                        type="button"
                        tabIndex={deckPhase === 'open' ? 0 : -1}
                        onClick={() => void commitNewCategory()}
                        aria-label={t.save}
                        className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#D97706] text-[#FFFDF9] hover:brightness-105 cursor-pointer dark:bg-[#facc15] dark:text-black"
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      tabIndex={deckPhase === 'open' ? 0 : -1}
                      onClick={() => setAddingCat(true)}
                      aria-label={t.newCategoryPlaceholder}
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-dashed border-[#1A1715]/25 bg-transparent px-3 py-1.5 text-xs text-[#625B54] hover:border-[#B45309]/50 hover:text-[#1A1715] transition-colors cursor-pointer dark:border-white/25 dark:bg-white/[0.02] dark:text-white/75 dark:hover:border-white/45 dark:hover:text-white"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </span>

                {onOpenReorderCategories && categories.length >= 2 && (
                  <button
                    ref={setCardRef('__reorder__')}
                    type="button"
                    tabIndex={deckPhase === 'open' ? 0 : -1}
                    aria-hidden={deckPhase !== 'open'}
                    onClick={onOpenReorderCategories}
                    aria-label={t.reorderCategoriesAria}
                    title={t.reorderCategoriesAria}
                    className={`tactile-btn-sm inline-flex min-h-[36px] w-9 items-center justify-center rounded-lg border border-[#1A1715]/14 bg-[#FFFDF9] text-[#625B54] hover:border-[#B45309]/40 hover:text-[#B45309] transition-colors cursor-pointer dark:border-white/15 dark:bg-white/[0.03] dark:text-white/65 dark:hover:border-[#fde047]/40 dark:hover:text-[#fef08a] ${
                      deckPhase === 'open' ? '' : 'pointer-events-none'
                    }`}
                  >
                    <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}

                <button
                  ref={setCardRef('__manage__')}
                  type="button"
                  tabIndex={deckPhase === 'open' ? 0 : -1}
                  aria-hidden={deckPhase !== 'open'}
                  onClick={() => setManageMode((m) => !m)}
                  aria-label={t.manageCategoriesAria}
                  aria-pressed={manageMode}
                  className={`inline-flex min-h-[36px] w-9 items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                    deckPhase === 'open' ? '' : 'pointer-events-none'
                  } ${
                    manageMode
                      ? 'border-[#dc2626]/40 bg-[#fef2f2] text-[#b91c1c] dark:border-[#f87171]/50 dark:bg-[#f87171]/15 dark:text-[#fca5a5]'
                      : 'border-[#1A1715]/14 bg-[#FFFDF9] text-[#625B54] hover:text-[#1A1715] dark:border-white/15 dark:bg-white/[0.03] dark:text-white/65 dark:hover:text-white'
                  }`}
                >
                  <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>

                {/* Compact Collapse Card at the end of the dealt hand */}
                <button
                  ref={setCardRef('__collapse__')}
                  type="button"
                  tabIndex={deckPhase === 'open' ? 0 : -1}
                  aria-hidden={deckPhase !== 'open'}
                  onClick={closeDeck}
                  aria-label={t.collapseCategoriesAria}
                  title={t.collapseCategoriesAria}
                  className={`inline-flex min-h-[36px] items-center justify-center gap-1 rounded-lg border border-[#B45309]/35 bg-[#FEF3C7] px-2.5 py-1.5 text-xs font-medium text-[#92400E] hover:bg-[#FDE68A]/70 transition-colors cursor-pointer dark:border-[#fde047]/35 dark:bg-[#facc15]/10 dark:text-[#fef08a] dark:hover:border-[#fde047]/60 dark:hover:bg-[#facc15]/20 ${
                    deckPhase === 'open' ? '' : 'pointer-events-none'
                  }`}
                >
                  {isRtl ? (
                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </>
            )}
          </div>
        </div>

        {/* Study Mode Tabs: 50% Joined Pair (Flashcard | Reverse) + 50% Separated Soft-Gold Typing / Quiz */}
        <div ref={deckAnchorRef} className="mx-auto mb-5 flex max-w-xl scroll-mt-24 flex-col gap-2">
          <div className="grid w-full grid-cols-2 items-stretch gap-3 sm:gap-4">
            {/* First 50% half: joined pair, zero gap */}
            <div className="grid grid-cols-2 gap-0 overflow-hidden rounded-xl border border-[#1A1715]/12 bg-[#F1ECE1]/80 p-0.5 sm:p-1 dark:border-white/15 dark:bg-white/[0.03]">
              <button
                type="button"
                onClick={() => {
                  setStudyMode('flashcard');
                  resetCardInteractiveState();
                }}
                className={`tactile-btn flex min-h-[42px] flex-col items-center justify-center rounded-lg px-1 py-1 leading-tight cursor-pointer ${
                  studyMode === 'flashcard'
                    ? 'bg-[#1A1715] font-semibold text-[#FFFDF9] dark:bg-white dark:text-black'
                    : 'text-[#625B54] hover:bg-[#1A1715]/[0.05] hover:text-[#1A1715] dark:text-white/80 dark:hover:bg-white/[0.06] dark:hover:text-white'
                }`}
              >
                <span className="text-[11px] sm:text-xs">{t.modeFlashcardShort}</span>
                <span
                  dir="ltr"
                  className={`text-[9px] sm:text-[10px] ${
                    studyMode === 'flashcard' ? 'text-[#FFFDF9]/70 dark:text-black/65' : 'text-[#8A8177] dark:text-white/45'
                  }`}
                >
                  {t.modeFlashcardDir}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setStudyMode('reverse');
                  resetCardInteractiveState();
                }}
                className={`tactile-btn flex min-h-[42px] flex-col items-center justify-center rounded-lg px-1 py-1 leading-tight cursor-pointer ${
                  studyMode === 'reverse'
                    ? 'bg-[#1A1715] font-semibold text-[#FFFDF9] dark:bg-white dark:text-black'
                    : 'text-[#625B54] hover:bg-[#1A1715]/[0.05] hover:text-[#1A1715] dark:text-white/80 dark:hover:bg-white/[0.06] dark:hover:text-white'
                }`}
              >
                <span className="text-[11px] sm:text-xs">{t.modeReverseShort}</span>
                <span
                  dir="ltr"
                  className={`text-[9px] sm:text-[10px] ${
                    studyMode === 'reverse' ? 'text-[#FFFDF9]/70 dark:text-black/65' : 'text-[#8A8177] dark:text-white/45'
                  }`}
                >
                  {t.modeReverseDir}
                </span>
              </button>
            </div>

            {/* Second 50% half: standalone softer-gold Typing / Quiz */}
            <button
              type="button"
              onClick={() => {
                setStudyMode('quiz');
                resetCardInteractiveState();
              }}
              className={`tactile-btn flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs sm:text-sm cursor-pointer whitespace-nowrap ${
                studyMode === 'quiz'
                  ? 'border-[#D97706]/60 bg-gradient-to-r from-[#F59E0B] via-[#D97706] to-[#B45309] font-bold text-[#FFFDF9] shadow-[0_6px_18px_rgba(180,83,9,0.24)] dark:border-[#fef08a]/70 dark:from-[#fef08a]/90 dark:via-[#fde047]/88 dark:to-[#f59e0b]/82 dark:text-black dark:shadow-[0_0_18px_rgba(250,204,21,0.28)]'
                  : 'border-[#B45309]/30 bg-[#FEF3C7] font-semibold text-[#92400E] hover:bg-[#FDE68A]/70 dark:border-[#fde047]/35 dark:bg-[#facc15]/[0.12] dark:text-[#fef08a] dark:hover:border-[#fde047]/55 dark:hover:bg-[#facc15]/[0.20]'
              }`}
            >
              <Keyboard
                data-active={studyMode === 'quiz' ? 'true' : 'false'}
                className="tactile-icon-shift h-3.5 w-3.5 shrink-0"
                aria-hidden="true"
              />
              <span>{t.modeQuiz}</span>
            </button>
          </div>

          {studyMode === 'quiz' && (
            <div className="flex w-full justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setQuizSubMode('typing');
                  resetCardInteractiveState();
                }}
                className={`tactile-btn-sm inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer ${
                  quizSubMode === 'typing'
                    ? 'border-[#B45309]/50 bg-[#FEF3C7] text-[#92400E] dark:border-[#fde047] dark:bg-[#fde047]/15 dark:text-[#fef08a]'
                    : 'border-[#1A1715]/14 bg-[#FFFDF9] text-[#625B54] hover:text-[#1A1715] dark:border-white/15 dark:bg-white/[0.03] dark:text-white/75 dark:hover:text-white'
                }`}
              >
                <Keyboard className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t.subModeTyping}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setQuizSubMode('choices');
                  resetCardInteractiveState();
                }}
                className={`tactile-btn-sm inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer ${
                  quizSubMode === 'choices'
                    ? 'border-[#B45309]/50 bg-[#FEF3C7] text-[#92400E] dark:border-[#fde047] dark:bg-[#fde047]/15 dark:text-[#fef08a]'
                    : 'border-[#1A1715]/14 bg-[#FFFDF9] text-[#625B54] hover:text-[#1A1715] dark:border-white/15 dark:bg-white/[0.03] dark:text-white/75 dark:hover:text-white'
                }`}
              >
                <ListChecks className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t.subModeChoices}</span>
              </button>
            </div>
          )}
        </div>

        {/* Main Active Study Surface */}
        <div
          id="flashcard-stage"
          ref={flashcardStageRef}
          className="mx-auto max-w-xl scroll-mt-24"
        >
          {dayReview && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#B45309]/30 bg-[#FEF3C7]/75 px-3.5 py-2 text-xs dark:border-[#fde047]/30 dark:bg-[#facc15]/10">
              <span className="font-medium text-[#92400E] dark:text-[#fef08a]">
                {t.trailDayReviewBadge(dayReview.dateLabel, orderedCards.length)}
              </span>
              <button
                type="button"
                onClick={() => setDayReview(null)}
                className="tactile-btn-sm inline-flex items-center gap-1 rounded-full border border-[#B45309]/30 bg-[#FFFDF9] px-2.5 py-1 text-[11px] font-semibold text-[#92400E] hover:bg-[#FEF3C7] dark:border-[#fde047]/35 dark:bg-black/60 dark:text-[#fef08a] dark:hover:bg-white/10 cursor-pointer"
              >
                <X className="h-3 w-3" aria-hidden="true" />
                <span>{t.trailExitDayReview}</span>
              </button>
            </div>
          )}
          {isSessionGoalReached ? (
            <div className="liquid-glass rounded-3xl border border-[#B45309]/30 bg-[#FFFDF9] p-8 text-center dark:border-[#fde047]/35 dark:bg-white/[0.03]">
              <Sparkles
                className="mx-auto mb-3 h-7 w-7 text-[#D97706] dark:text-[#fde047]"
                aria-hidden="true"
              />
              <h3 className="text-lg font-semibold text-[#1A1715] dark:text-white">
                {t.dueCompleteTitle}
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-[#625B54] dark:text-white/75">
                {t.dueCompleteSub}
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-3">
                {backlogNewAllCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      requeuedDueIdsRef.current.clear();
                      onLearnMoreNew(10);
                      setSessionNow(Date.now());
                    }}
                    className="tactile-btn min-h-[44px] rounded-full bg-gradient-to-r from-[#F59E0B] via-[#D97706] to-[#B45309] px-6 py-2.5 text-xs font-bold text-[#FFFDF9] hover:brightness-105 cursor-pointer dark:from-[#fef08a] dark:via-[#facc15] dark:to-[#f59e0b] dark:text-black"
                  >
                    {t.learnMoreNewBtn(Math.min(10, backlogNewAllCount))}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setQueueMode('all')}
                  className="tactile-btn min-h-[44px] rounded-full border border-[#1A1715]/15 bg-[#F1ECE1] px-5 py-2.5 text-xs font-medium text-[#1A1715] hover:bg-[#E7E0D1] cursor-pointer dark:border-white/20 dark:bg-white/[0.05] dark:text-white dark:hover:bg-white/[0.1]"
                >
                  {t.queueBrowseAll}
                </button>
              </div>
            </div>
          ) : !currentCard ? (
            <div className="liquid-glass rounded-3xl border border-[#1A1715]/12 bg-[#FFFDF9] p-8 text-center dark:border-white/12 dark:bg-white/[0.02]">
              <p className="text-sm font-medium text-[#1A1715] dark:text-white/85">
                {queueMode === 'due' && activeAllCards.length > 0
                  ? t.allCaughtUp
                  : cards.length > 0
                  ? t.hintEmptyCategory
                  : t.hintNoCards}
              </p>
              {queueMode !== 'all' && activeAllCards.length > 0 && (
                <button
                  type="button"
                  onClick={() => setQueueMode('all')}
                  className="mt-4 min-h-[42px] rounded-full border border-[#B45309]/40 bg-[#FEF3C7] px-5 py-2 text-xs font-semibold text-[#92400E] hover:bg-[#FDE68A]/70 cursor-pointer dark:border-[#fde047]/45 dark:bg-[#fde047]/15 dark:text-[#fef08a] dark:hover:bg-[#fde047]/25"
                >
                  {t.queueBrowseAll}
                </button>
              )}
            </div>
          ) : studyMode === 'quiz' ? (
            /* MODE 3: Active Typing OR 4-Choice Quick Quiz */
            <div className="orbit-card-surface-active relative rounded-2xl p-5 sm:p-6">
              <div className="mb-4 flex items-center justify-between gap-2 text-xs text-[#625B54] dark:text-white/70">
                <span className="inline-flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    style={{
                      backgroundColor: stageStyle.mid,
                      boxShadow: `0 0 10px ${stageStyle.glow}`,
                    }}
                    className="h-2.5 w-2.5 rounded-full"
                  />
                  <span>
                    {currentCard.category
                      ? formatCategoryName(currentCard.category, lang)
                      : t.wordLabel}
                    {currentCard.partOfSpeech
                      ? ` · ${currentCard.partOfSpeech}`
                      : ''}
                  </span>
                </span>
                <div className="flex items-center gap-2">
                  {onEditCard && (
                    <button
                      type="button"
                      onPointerDown={(e) => e.stopPropagation()}
                      onTouchStart={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        onEditCard(currentCard);
                      }}
                      aria-label={t.editWordAria}
                      title={t.editWordAria}
                      className="tactile-btn-sm inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-transparent bg-[#1A1715]/[0.03] text-[#1A1715]/35 hover:border-[#B45309]/30 hover:bg-[#FEF3C7]/70 hover:text-[#B45309] dark:border-transparent dark:bg-white/[0.03] dark:text-white/35 dark:hover:border-[#facc15]/35 dark:hover:bg-white/[0.08] dark:hover:text-[#facc15] cursor-pointer"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                  <span className="font-mono-nums font-semibold text-[#B45309] dark:text-[#fde047]">
                    {reviewCount}/{MASTERY_THRESHOLD}
                  </span>
                </div>
              </div>

              {quizSubMode === 'typing' ? (
                <div className="space-y-4">
                  <div className="text-center">
                    <span className="text-[11px] text-[#8A8177] dark:text-white/55">{t.meaningLabel}</span>
                    <div className="mt-2">
                      <MeaningDisplay
                        meaning={currentCard.meaning}
                        variant="card"
                        className="text-xl font-semibold leading-relaxed text-[#1A1715] sm:text-2xl dark:text-[#fefce8]"
                      />
                    </div>
                  </div>

                  <div className="flex flex-col gap-2 sm:flex-row">
                    <input
                      ref={typingInputRef}
                      type="text"
                      dir="ltr"
                      value={typedAnswer}
                      onChange={(e) => {
                        setTypedAnswer(e.target.value);
                        if (typingStatus !== 'idle') setTypingStatus('idle');
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleCheckTyping();
                        }
                      }}
                      placeholder={t.typeWordPlaceholder}
                      className="min-h-[46px] flex-1 rounded-xl border border-[#1A1715]/16 bg-[#F1ECE1]/60 px-4 py-2.5 text-base text-[#1A1715] placeholder:text-[#8A8177] focus:border-[#B45309] focus:outline-none dark:border-white/20 dark:bg-black/55 dark:text-white dark:placeholder:text-white/45 dark:focus:border-[#facc15]"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={handleTypingHint}
                        className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl border border-[#1A1715]/16 bg-[#F1ECE1] px-3.5 text-xs font-medium text-[#1A1715] hover:bg-[#E7E0D1] cursor-pointer dark:border-white/20 dark:bg-white/[0.06] dark:text-white dark:hover:bg-white/[0.12]"
                      >
                        <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{t.hintBtn}</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleCheckTyping}
                        disabled={!typedAnswer.trim()}
                        className="min-h-[46px] rounded-xl bg-[#1A1715] px-4 text-xs font-bold text-[#FFFDF9] hover:bg-[#2F2924] disabled:opacity-45 cursor-pointer dark:bg-white dark:text-black dark:hover:bg-white/90"
                      >
                        {t.checkBtn}
                      </button>
                    </div>
                  </div>

                  {typingStatus !== 'idle' && (
                    <div
                      className={`rounded-xl border p-3.5 text-center ${
                        typingStatus === 'correct'
                          ? 'border-emerald-600/35 bg-emerald-50 text-emerald-900 dark:border-emerald-400/45 dark:bg-emerald-500/12 dark:text-emerald-200'
                          : 'border-rose-600/35 bg-rose-50 text-rose-900 dark:border-rose-400/45 dark:bg-rose-500/12 dark:text-rose-200'
                      }`}
                    >
                      <div className="flex items-center justify-center gap-2 text-sm font-semibold">
                        <span>
                          {typingStatus === 'correct'
                            ? t.correctFeedback
                            : t.incorrectFeedback(currentCard.word)}
                        </span>
                        <button
                          type="button"
                          onClick={() => speakCurrent(currentCard)}
                          aria-label={t.pronounceAria}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#1A1715]/15 bg-[#FFFDF9] text-[#1A1715] hover:bg-[#F1ECE1] cursor-pointer dark:border-white/20 dark:bg-black/35 dark:text-white dark:hover:bg-black/60"
                        >
                          <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                      {splitMeanings(currentCard.meaning).length > 1 && (
                        <div className="mt-2.5 flex flex-col items-center gap-1">
                          <span className="text-[10px] font-medium uppercase tracking-wider text-[#625B54] dark:text-white/60">
                            {t.meaningLabel}
                          </span>
                          <MeaningDisplay meaning={currentCard.meaning} variant="compact" />
                        </div>
                      )}
                      {renderRichBackDetails(currentCard)}
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="text-center">
                    <div className="flex items-center justify-center gap-2">
                      <span
                        dir="ltr"
                        className="text-2xl font-semibold tracking-tight text-[#1A1715] sm:text-3xl dark:text-white"
                      >
                        {currentCard.word}
                      </span>
                      <button
                        type="button"
                        onClick={() => speakCurrent(currentCard)}
                        aria-label={t.pronounceAria}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#1A1715]/14 bg-[#1A1715]/[0.05] text-[#1A1715] hover:bg-[#1A1715]/[0.1] cursor-pointer dark:border-white/15 dark:bg-white/[0.08] dark:text-white dark:hover:bg-white/[0.16]"
                      >
                        <Volume2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                    {sanitizePhonetic(currentCard.phonetic) && (
                      <p dir="ltr" className="font-phonetic mt-1 text-xs text-[#B45309] dark:text-[#fde047]">
                        {sanitizePhonetic(currentCard.phonetic)}
                      </p>
                    )}
                    <p className="mt-2 text-xs text-[#625B54] dark:text-white/65">{t.chooseMeaningPrompt}</p>
                  </div>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {quizChoices.map((option) => {
                      const isCorrect = isMeaningAnswerMatch(option, currentCard.meaning);
                      const isChosen = quizChosenMeaning === option;
                      const answered = quizChosenMeaning !== null;
                      return (
                        <button
                          key={option}
                          type="button"
                          dir="auto"
                          disabled={answered}
                          onClick={() => setQuizChosenMeaning(option)}
                          className={`min-h-[48px] rounded-xl border px-3.5 py-2.5 text-sm font-medium transition-all cursor-pointer ${
                            answered
                              ? isCorrect
                                ? 'border-emerald-600/50 bg-emerald-50 text-emerald-900 font-semibold dark:border-emerald-400 dark:bg-emerald-500/20 dark:text-emerald-100'
                                : isChosen
                                ? 'border-rose-600/50 bg-rose-50 text-rose-900 dark:border-rose-400 dark:bg-rose-500/20 dark:text-rose-100'
                                : 'border-[#1A1715]/8 bg-[#F1ECE1]/50 text-[#8A8177] dark:border-white/10 dark:bg-white/[0.02] dark:text-white/45'
                              : 'border-[#1A1715]/14 bg-[#F1ECE1]/60 text-[#1A1715] hover:border-[#B45309]/55 hover:bg-[#FEF3C7]/60 dark:border-white/15 dark:bg-white/[0.05] dark:text-white dark:hover:border-[#fde047]/60 dark:hover:bg-white/[0.1]'
                          }`}
                        >
                          {option}
                        </button>
                      );
                    })}
                  </div>

                  {quizChosenMeaning !== null && renderRichBackDetails(currentCard)}
                </div>
              )}
            </div>
          ) : (
            /* MODE 1 & MODE 2: 3D Flip Flashcard / Reverse Card with Horizontal Swipe */
            <div className="perspective-1400 relative min-h-[268px] sm:min-h-[288px]">
              <div
                role="button"
                tabIndex={0}
                style={{
                  touchAction: 'pan-y',
                  transform:
                    dragX !== 0
                      ? `translateX(${dragX}px) rotate(${(dragX * 0.03).toFixed(2)}deg)`
                      : undefined,
                }}
                onPointerDown={onCardPointerDown}
                onPointerMove={onCardPointerMove}
                onPointerUp={finishCardSwipe}
                onPointerCancel={finishCardSwipe}
                onClick={() => {
                  if (swipeRef.current.didDrag) {
                    swipeRef.current.didDrag = false;
                    return;
                  }
                  setFlipped((f) => !f);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    e.stopPropagation();
                    setFlipped((f) => !f);
                  }
                }}
                className={`preserve-3d relative h-[268px] sm:h-[288px] w-full ${
                  dragX === 0 ? 'transition-transform duration-500' : ''
                } ${flipped && dragX === 0 ? 'rotate-y-180' : ''} ${
                  graduating ? 'animate-graduate' : ''
                } cursor-pointer rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] dark:focus-visible:ring-[#facc15]`}
              >
                {/* Swipe gesture directional hint overlay */}
                {dragX > 28 && (
                  <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center rounded-2xl border-2 border-emerald-500/75 bg-emerald-500/18 text-base font-bold text-emerald-900 backdrop-blur-[1px] dark:border-emerald-400/75 dark:bg-emerald-500/20 dark:text-emerald-100">
                    {t.swipeGotItHint}
                  </div>
                )}
                {dragX < -28 && (
                  <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center rounded-2xl border-2 border-amber-500/75 bg-amber-500/18 text-base font-bold text-amber-900 backdrop-blur-[1px] dark:border-amber-400/75 dark:bg-amber-500/20 dark:text-amber-100">
                    {t.swipeAgainHint}
                  </div>
                )}

                {/* Front Face */}
                <div
                  aria-hidden={flipped}
                  style={{ transform: 'translateZ(2px)' }}
                  className={`backface-hidden orbit-card-surface-active absolute inset-0 flex flex-col items-center justify-center rounded-2xl p-6 text-center transition-[opacity,visibility] duration-75 ${
                    flipped
                      ? 'pointer-events-none invisible opacity-0 delay-[180ms]'
                      : 'pointer-events-auto visible opacity-100 delay-[180ms]'
                  }`}
                >
                  <div className="absolute inset-x-5 top-4 flex items-center justify-between text-[11px] text-[#625B54] dark:text-white/65">
                    <span className="inline-flex items-center gap-2">
                      <span
                        aria-hidden="true"
                        style={{
                          backgroundColor: stageStyle.mid,
                          boxShadow: `0 0 10px ${stageStyle.glow}`,
                        }}
                        className="h-2 w-2 rounded-full"
                      />
                      <span>
                        {currentCard.category
                          ? formatCategoryName(currentCard.category, lang)
                          : t.wordLabel}
                        {currentCard.partOfSpeech
                          ? ` · ${currentCard.partOfSpeech}`
                          : ''}
                      </span>
                    </span>
                    <div className="flex items-center gap-1.5">
                      {onEditCard && (
                        <button
                          type="button"
                          tabIndex={flipped ? -1 : 0}
                          onPointerDown={(e) => e.stopPropagation()}
                          onTouchStart={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            onEditCard(currentCard);
                          }}
                          aria-label={t.editWordAria}
                          title={t.editWordAria}
                          className="tactile-btn-sm inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-transparent bg-[#1A1715]/[0.03] text-[#1A1715]/35 hover:border-[#B45309]/30 hover:bg-[#FEF3C7]/70 hover:text-[#B45309] dark:border-transparent dark:bg-white/[0.03] dark:text-white/35 dark:hover:border-[#facc15]/35 dark:hover:bg-white/[0.08] dark:hover:text-[#facc15] cursor-pointer"
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                      {studyMode === 'flashcard' && (
                        <button
                          type="button"
                          tabIndex={flipped ? -1 : 0}
                          onPointerDown={(e) => e.stopPropagation()}
                          onTouchStart={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            speakCurrent(currentCard);
                          }}
                          aria-label={t.pronounceAria}
                          className="tactile-btn-sm inline-flex h-10 min-w-[40px] items-center justify-center rounded-full border border-[#1A1715]/14 bg-[#1A1715]/[0.05] px-2.5 text-[#1A1715] hover:bg-[#1A1715]/[0.1] cursor-pointer dark:border-white/20 dark:bg-white/[0.08] dark:text-white dark:hover:bg-white/[0.16]"
                        >
                          <Volume2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>

                  {studyMode === 'flashcard' ? (
                    <>
                      <span
                        dir="ltr"
                        className="max-w-full break-words px-4 text-3xl font-semibold tracking-tight text-[#1A1715] sm:text-4xl dark:text-white"
                      >
                        {currentCard.word}
                      </span>
                      {sanitizePhonetic(currentCard.phonetic) && (
                        <span
                          dir="ltr"
                          className="font-phonetic mt-1.5 text-xs text-[#B45309] dark:text-[#fde047]/90"
                        >
                          {sanitizePhonetic(currentCard.phonetic)}
                        </span>
                      )}
                    </>
                  ) : (
                    <>
                      <span className="mb-1 text-[11px] text-[#8A8177] dark:text-white/55">
                        {t.meaningLabel}
                      </span>
                      <MeaningDisplay
                        meaning={currentCard.meaning}
                        variant="card"
                        className="max-w-full break-words px-4 text-2xl font-semibold leading-relaxed text-[#1A1715] sm:text-3xl dark:text-[#fefce8]"
                      />
                    </>
                  )}

                  {/* Mastery progress bar */}
                  <div className="absolute inset-x-6 bottom-4 flex items-center gap-3">
                    <div className="h-1 flex-1 overflow-hidden rounded-full bg-[#1A1715]/12 dark:bg-white/15">
                      <div
                        className="h-full transition-all duration-300"
                        style={{
                          width: `${Math.min(100, (reviewCount / MASTERY_THRESHOLD) * 100)}%`,
                          background: `linear-gradient(90deg, #F59E0B, ${stageStyle.mid})`,
                        }}
                      />
                    </div>
                    <span className="font-mono-nums text-xs font-semibold text-[#B45309] dark:text-[#fde047]">
                      {reviewCount}/{MASTERY_THRESHOLD}
                    </span>
                  </div>
                </div>

                {/* Back Face */}
                <div
                  aria-hidden={!flipped}
                  style={{ transform: 'rotateY(180deg) translateZ(2px)' }}
                  className={`backface-hidden absolute inset-0 flex flex-col justify-center overflow-y-auto rounded-2xl border border-[#B45309]/40 bg-[radial-gradient(120%_90%_at_80%_20%,rgba(217,119,6,0.12),transparent_58%),linear-gradient(150deg,#FFFDF9,#F4EEE2)] p-6 pt-12 text-center shadow-[0_18px_42px_rgba(26,23,21,0.12)] transition-[opacity,visibility] duration-75 dark:border-[#f59e0b]/45 dark:bg-[radial-gradient(120%_90%_at_80%_20%,rgba(245,158,11,0.22),transparent_58%),linear-gradient(150deg,#14110b,#060608)] dark:shadow-[0_18px_48px_rgba(0,0,0,0.75)] ${
                    flipped
                      ? 'pointer-events-auto visible opacity-100 delay-[180ms]'
                      : 'pointer-events-none invisible opacity-0 delay-[180ms]'
                  }`}
                >
                  {onEditCard && (
                    <button
                      type="button"
                      tabIndex={flipped ? 0 : -1}
                      onPointerDown={(e) => e.stopPropagation()}
                      onTouchStart={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        onEditCard(currentCard);
                      }}
                      aria-label={t.editWordAria}
                      title={t.editWordAria}
                      className="tactile-btn-sm absolute top-3.5 end-4 z-10 inline-flex h-8 w-8 items-center justify-center rounded-full border border-transparent bg-[#1A1715]/[0.03] text-[#1A1715]/35 hover:border-[#B45309]/30 hover:bg-[#FEF3C7]/70 hover:text-[#B45309] dark:border-transparent dark:bg-white/[0.03] dark:text-white/35 dark:hover:border-[#facc15]/35 dark:hover:bg-white/[0.08] dark:hover:text-[#facc15] cursor-pointer"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                  {studyMode === 'flashcard' ? (
                    <>
                      <span className="mb-1 text-[11px] text-[#8A8177] dark:text-white/55">
                        {t.meaningLabel}
                      </span>
                      <MeaningDisplay
                        meaning={currentCard.meaning}
                        variant="card"
                        className="max-w-full break-words px-3 text-xl font-semibold leading-relaxed text-[#1A1715] sm:text-2xl dark:text-[#fefce8]"
                      />
                      {renderRichBackDetails(currentCard)}
                    </>
                  ) : (
                    <>
                      <div className="flex items-center justify-center gap-2">
                        <span
                          dir="ltr"
                          className="max-w-full break-words text-2xl font-semibold tracking-tight text-[#1A1715] sm:text-3xl dark:text-white"
                        >
                          {currentCard.word}
                        </span>
                        <button
                          type="button"
                          tabIndex={flipped ? 0 : -1}
                          onPointerDown={(e) => e.stopPropagation()}
                          onTouchStart={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            speakCurrent(currentCard);
                          }}
                          aria-label={t.pronounceAria}
                          className="tactile-btn-sm inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#1A1715]/14 bg-[#1A1715]/[0.05] text-[#1A1715] hover:bg-[#1A1715]/[0.1] cursor-pointer dark:border-white/20 dark:bg-white/[0.08] dark:text-white dark:hover:bg-white/[0.16]"
                        >
                          <Volume2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                      {renderRichBackDetails(currentCard)}
                    </>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Hint line */}
          {!isSessionGoalReached && currentCard && (
            <p className="mt-3 text-center text-xs text-[#8A8177] dark:text-white/55">
              {studyMode === 'quiz' ? t.reviewShortcutsHint : t.swipeMobileHint}
            </p>
          )}

          {/* SRS Action Buttons + Navigation */}
          {!isSessionGoalReached && currentCard && (
            <div className="mt-4 space-y-3">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={busyReview}
                  onClick={() => void handleAgain()}
                  className="tactile-btn inline-flex min-h-[48px] items-center justify-center gap-2 rounded-full border border-[#B45309]/35 bg-[#FEF3C7] px-4 py-3 text-sm font-semibold text-[#92400E] hover:bg-[#FDE68A]/80 disabled:opacity-45 cursor-pointer dark:border-amber-400/45 dark:bg-amber-500/12 dark:text-amber-200 dark:hover:bg-amber-500/22"
                >
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  <span>{t.againBtn}</span>
                </button>

                <button
                  type="button"
                  disabled={busyReview}
                  onClick={() => void handleGotIt()}
                  className="tactile-btn inline-flex min-h-[48px] items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#F59E0B] via-[#D97706] to-[#B45309] px-4 py-3 text-sm font-bold text-[#FFFDF9] hover:brightness-105 disabled:opacity-45 cursor-pointer dark:from-[#fef08a] dark:via-[#facc15] dark:to-[#f59e0b] dark:text-black"
                >
                  <Check
                    key={`got-${currentCard.id}-${reviewCount}`}
                    className="tactile-icon-pop h-4 w-4 stroke-[2.5]"
                    aria-hidden="true"
                  />
                  <span>{t.gotItLabel(reviewCount, MASTERY_THRESHOLD)}</span>
                </button>
              </div>

              {!currentCard.mastered && (
                <div className="flex justify-center">
                  <button
                    type="button"
                    disabled={busyReview}
                    onClick={() => void handleAlreadyKnowClick()}
                    className="tactile-btn-sm inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-[#0369A1]/25 bg-[#E0F2FE] px-4 py-1 text-xs font-medium text-[#0369A1] hover:bg-[#BAE6FD]/80 disabled:opacity-45 cursor-pointer dark:border-sky-400/25 dark:bg-sky-500/[0.06] dark:text-sky-200/90 dark:hover:border-sky-300/45 dark:hover:bg-sky-500/[0.14] dark:hover:text-white"
                  >
                    <CheckCheck
                      key={`know-${currentCard.id}`}
                      className="tactile-icon-pop h-3.5 w-3.5"
                      aria-hidden="true"
                    />
                    <span>{t.alreadyKnowBtn}</span>
                  </button>
                </div>
              )}

              <div className="grid grid-cols-3 gap-2.5">
                <button
                  type="button"
                  onClick={handlePrev}
                  className="liquid-glass tactile-btn inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-full bg-[#FFFDF9] py-2.5 text-sm font-medium text-[#1A1715] hover:bg-[#F1ECE1] cursor-pointer dark:bg-white/[0.04] dark:text-white/90 dark:hover:bg-white/[0.09]"
                >
                  {isRtl ? (
                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>{t.prevBtn}</span>
                </button>
                <button
                  type="button"
                  onClick={handleShuffle}
                  className="liquid-glass tactile-btn inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-full bg-[#FFFDF9] py-2.5 text-sm font-medium text-[#1A1715] hover:bg-[#F1ECE1] cursor-pointer dark:bg-white/[0.04] dark:text-white/90 dark:hover:bg-white/[0.09]"
                >
                  <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t.shuffleBtn}</span>
                </button>
                <button
                  type="button"
                  onClick={handleNext}
                  className="liquid-glass tactile-btn inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-full bg-[#FFFDF9] py-2.5 text-sm font-medium text-[#1A1715] hover:bg-[#F1ECE1] cursor-pointer dark:bg-white/[0.04] dark:text-white/90 dark:hover:bg-white/[0.09]"
                >
                  <span>{t.nextBtn}</span>
                  {isRtl ? (
                    <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>

              {/* Compact Progress Counter */}
              <div className="flex flex-col items-center gap-2 pt-1">
                {orderedCards.length <= 24 ? (
                  <div className="flex flex-wrap justify-center gap-1.5">
                    {orderedCards.map((c, idx) => (
                      <span
                        key={c.id}
                        className={`h-1.5 rounded-full transition-all ${
                          idx === safeCursor
                            ? 'w-5 bg-[#D97706] dark:bg-[#facc15]'
                            : 'w-1.5 bg-[#1A1715]/18 dark:bg-white/20'
                        }`}
                      />
                    ))}
                  </div>
                ) : (
                  <span className="font-mono-nums text-xs text-[#625B54] dark:text-white/65">
                    {safeCursor + 1} / {orderedCards.length}
                  </span>
                )}
                <span className="hidden text-[11px] text-[#8A8177] sm:inline dark:text-white/45">
                  {t.reviewShortcutsHint}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
});
