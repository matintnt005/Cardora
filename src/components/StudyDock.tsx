import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Flame,
  HelpCircle,
  Keyboard,
  ListChecks,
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
  categoryHue,
  highlightWordInExample,
  isCardDueForReview,
  speakWord,
  type UserStudyStats,
} from '../lib/speechAndUtils';
import { getYellowStageStyle } from './OrbitalStage';

export type QueueMode = 'due' | 'hardest' | 'all';
export type StudyMode = 'flashcard' | 'reverse' | 'quiz';
export type QuizSubMode = 'typing' | 'choices';
export type DailyGoal = 10 | 20 | 30;
export type SpeechAccent = 'US' | 'UK';
export type SpeechRate = 1 | 0.75;

interface StudyDockProps {
  lang: Lang;
  cards: VocabCard[];
  categories: string[];
  activeCategory: string;
  onSelectCategory: (cat: string) => void;
  onAddCategory: (name: string) => Promise<void>;
  onRemoveCategory: (name: string) => Promise<void>;
  selectedCardId: string | null;
  onSelectCardId: (cardId: string | null) => void;
  onSrsReview: (card: VocabCard, outcome: 'pass' | 'again') => Promise<void>;
  studyStats: UserStudyStats;
  dueQueueRequestTick: number;
  focusRequest: { cardId: string; tick: number } | null;
}

function hashNumber(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function readStoredGoal(): DailyGoal {
  if (typeof window === 'undefined') return 20;
  const raw = Number(localStorage.getItem('cardio_daily_goal'));
  return raw === 10 || raw === 30 ? raw : 20;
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

export const StudyDock = memo(function StudyDock({
  lang,
  cards,
  categories,
  activeCategory,
  onSelectCategory,
  onAddCategory,
  onRemoveCategory,
  selectedCardId,
  onSelectCardId,
  onSrsReview,
  studyStats,
  dueQueueRequestTick,
  focusRequest,
}: StudyDockProps) {
  const t = translations[lang];
  const isRtl = lang === 'fa';

  // Category UI
  const [manageMode, setManageMode] = useState(false);
  const [addingCat, setAddingCat] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const newCatInputRef = useRef<HTMLInputElement | null>(null);

  // Queue & Session State
  const [queueMode, setQueueMode] = useState<QueueMode>('due');
  const [dailyGoal, setDailyGoal] = useState<DailyGoal>(readStoredGoal);
  const [sessionLimit, setSessionLimit] = useState<number>(readStoredGoal);
  const [sessionCompletedCount, setSessionCompletedCount] = useState<number>(0);
  const [sessionQueueIds, setSessionQueueIds] = useState<string[]>([]);
  const [queueCursor, setQueueCursor] = useState<number>(0);
  const [sessionNow, setSessionNow] = useState<number>(() => Date.now());
  const lastHandledFocusTickRef = useRef<number>(0);
  const pendingFocusCardIdRef = useRef<string | null>(null);
  const prevQueueKeyRef = useRef<string>(`${'due'}::${activeCategory}`);
  const sessionQueueIdsRef = useRef<string[]>(sessionQueueIds);
  sessionQueueIdsRef.current = sessionQueueIds;

  // Study Mode & Audio Preferences
  const [studyMode, setStudyMode] = useState<StudyMode>('flashcard');
  const [quizSubMode, setQuizSubMode] = useState<QuizSubMode>('typing');
  const [accent, setAccent] = useState<SpeechAccent>(readStoredAccent);
  const [speechRate, setSpeechRate] = useState<SpeechRate>(readStoredRate);
  const [autoPronounce, setAutoPronounce] = useState<boolean>(readStoredAutoSpeak);

  // Interactive Card State
  const [flipped, setFlipped] = useState(false);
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

  // Persist audio & daily goal preferences
  useEffect(() => {
    localStorage.setItem('cardio_daily_goal', String(dailyGoal));
  }, [dailyGoal]);

  useEffect(() => {
    localStorage.setItem('cardio_audio_accent', accent);
  }, [accent]);

  useEffect(() => {
    localStorage.setItem('cardio_audio_speed', String(speechRate));
  }, [speechRate]);

  useEffect(() => {
    localStorage.setItem('cardio_auto_pronounce', autoPronounce ? '1' : '0');
  }, [autoPronounce]);

  // Honor Hero "Start Today's Review" CTA
  useEffect(() => {
    if (dueQueueRequestTick === 0) return;
    setSessionNow(Date.now());
    setQueueMode('due');
    setSessionCompletedCount(0);
    setSessionLimit(dailyGoal);
    setQueueCursor(0);
    setFlipped(false);
    setTypedAnswer('');
    setHintStep(0);
    setTypingStatus('idle');
    setQuizChosenMeaning(null);
  }, [dueQueueRequestTick, dailyGoal]);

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
  const dueAllCount = useMemo(
    () => activeAllCards.filter((c) => isCardDueForReview(c, sessionNow)).length,
    [activeAllCards, sessionNow]
  );
  const hardestAllCount = useMemo(
    () => cards.filter((c) => (c.lapseCount || 0) > 0).length,
    [cards]
  );
  const uncatCount = useMemo(
    () => activeAllCards.filter((c) => !c.category).length,
    [activeAllCards]
  );

  // Cards matching the selected category + queueMode
  const categoryMatchedCards = useMemo(() => {
    return cards.filter((c) => {
      if (activeCategory === '__all__') return true;
      if (activeCategory === '__nocat__') return !c.category;
      return c.category === activeCategory;
    });
  }, [cards, activeCategory]);

  const poolCards = useMemo(() => {
    if (queueMode === 'due') {
      return categoryMatchedCards
        .filter((c) => !c.mastered && isCardDueForReview(c, sessionNow))
        .sort((a, b) => {
          const aNext = a.nextReviewAt ?? 0;
          const bNext = b.nextReviewAt ?? 0;
          if (aNext !== bNext) return aNext - bNext;
          return (a.reviewCount || 0) - (b.reviewCount || 0);
        });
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
  }, [categoryMatchedCards, queueMode, sessionNow]);

  // Single consolidated queue synchronization effect
  useEffect(() => {
    const poolIds = poolCards.map((c) => c.id);
    const nextQueueKey = `${queueMode}::${activeCategory}`;
    const modeOrCategoryChanged = prevQueueKeyRef.current !== nextQueueKey;

    if (modeOrCategoryChanged) {
      prevQueueKeyRef.current = nextQueueKey;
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
  }, [poolCards, queueMode, activeCategory]);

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
    queueMode === 'due' &&
    sessionCompletedCount >= sessionLimit &&
    orderedCards.length > 0;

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
      speakWord(card.word, { accent, rate: speechRate });
    },
    [currentCard, accent, speechRate]
  );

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
      await onSrsReview(currentCard, 'again');
      // Re-queue current card 3-5 positions later in this session
      const targetId = currentCard.id;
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
  }, [currentCard, busyReview, onSrsReview, orderedCards.length, resetCardInteractiveState]);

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
      await onSrsReview(currentCard, 'pass');
      setSessionCompletedCount((c) => c + 1);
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
    setTypingStatus(isMatch ? 'correct' : 'incorrect');
    if (autoPronounce) {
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
  const effectiveGoalTarget = Math.max(1, sessionLimit);

  const renderRichBackDetails = (card: VocabCard) => (
    <div className="mt-2.5 w-full space-y-2 text-center">
      {(card.phonetic || card.partOfSpeech) && (
        <div
          dir="ltr"
          className="flex flex-wrap items-center justify-center gap-2 text-xs text-white/75"
        >
          {card.phonetic && (
            <span className="font-mono-nums text-[#fde047]">{card.phonetic}</span>
          )}
          {card.phonetic && card.partOfSpeech && (
            <span aria-hidden="true" className="text-white/30">
              ·
            </span>
          )}
          {card.partOfSpeech && (
            <span className="text-white/70">{card.partOfSpeech}</span>
          )}
        </div>
      )}

      {card.example && (
        <p
          dir="auto"
          className="mx-auto max-w-md text-xs leading-relaxed text-white/85 italic"
        >
          “
          {highlightWordInExample(card.example, card.word).map((chunk, i) =>
            chunk.match ? (
              <span
                key={i}
                className="font-semibold not-italic text-[#fef08a] underline decoration-[#facc15]/60 underline-offset-2"
              >
                {chunk.text}
              </span>
            ) : (
              <span key={i}>{chunk.text}</span>
            )
          )}
          ”
        </p>
      )}

      {card.synonyms && card.synonyms.length > 0 && (
        <p dir="ltr" className="text-[11px] text-[#fde047]/90">
          <span className="text-white/55">{t.synonyms}: </span>
          {card.synonyms.slice(0, 6).join(', ')}
        </p>
      )}

      {card.antonyms && card.antonyms.length > 0 && (
        <p dir="ltr" className="text-[11px] text-sky-300/90">
          <span className="text-white/55">{t.antonymsLabel}: </span>
          {card.antonyms.slice(0, 4).join(', ')}
        </p>
      )}

      {card.notes && (
        <p
          dir="auto"
          className="mx-auto max-w-md rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-[11px] text-white/80"
        >
          {card.notes}
        </p>
      )}
    </div>
  );

  return (
    <section
      id="study-section"
      className="relative scroll-mt-24 border-t border-white/[0.08] bg-black py-10 sm:py-14"
    >
      <div className="mx-auto max-w-4xl px-4 sm:px-8">
        {/* Compact Unboxed Study Stats Strip */}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-4 text-xs">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-white/80">
            <span className="inline-flex items-center gap-1.5">
              <span className="text-white/55">{t.statDueToday}:</span>
              <span className="font-mono-nums font-semibold text-[#fde047]">
                {dueAllCount}
              </span>
            </span>
            <span aria-hidden="true" className="text-white/25">
              ·
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="text-white/55">{t.statCompletedToday}:</span>
              <span className="font-mono-nums font-semibold text-white">
                {studyStats.completedToday}
              </span>
            </span>
            <span aria-hidden="true" className="text-white/25">
              ·
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Flame className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
              <span className="text-white/55">{t.statStreak}:</span>
              <span className="font-mono-nums font-semibold text-white">
                {t.streakDays(studyStats.streak)}
              </span>
            </span>
            <span aria-hidden="true" className="text-white/25">
              ·
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="text-white/55">{t.statHardest}:</span>
              <span className="font-mono-nums font-semibold text-rose-300">
                {hardestAllCount}
              </span>
            </span>
          </div>

          {/* Session Goal Selector (10 / 20 / 30) */}
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-white/60">{t.dailyGoalLabel}:</span>
            <div className="inline-flex rounded-lg border border-white/15 bg-white/[0.04] p-0.5">
              {([10, 20, 30] as DailyGoal[]).map((goal) => (
                <button
                  key={goal}
                  type="button"
                  onClick={() => {
                    setDailyGoal(goal);
                    setSessionLimit(goal);
                  }}
                  className={`rounded-md px-2 py-1 text-[11px] font-mono-nums font-medium transition-colors cursor-pointer ${
                    dailyGoal === goal
                      ? 'bg-[#facc15] font-bold text-black'
                      : 'text-white/75 hover:text-white'
                  }`}
                >
                  {goal}
                </button>
              ))}
            </div>
            {queueMode === 'due' && (
              <span className="font-mono-nums text-[11px] font-semibold text-[#fde047]">
                {t.sessionProgressLabel(
                  Math.min(sessionCompletedCount, effectiveGoalTarget),
                  effectiveGoalTarget
                )}
              </span>
            )}
          </div>
        </div>

        {/* Queue Filter Bar + Pronunciation Control Bar */}
        <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          {/* Queue Tabs */}
          <div className="inline-flex flex-wrap gap-1.5 rounded-xl border border-white/15 bg-white/[0.03] p-1">
            <button
              type="button"
              onClick={() => {
                setQueueMode('due');
                setSessionCompletedCount(0);
                setSessionLimit(dailyGoal);
              }}
              className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                queueMode === 'due'
                  ? 'bg-[#facc15] font-bold text-black'
                  : 'text-white/80 hover:bg-white/[0.07] hover:text-white'
              }`}
            >
              {t.queueDueToday}{' '}
              <span className="font-mono-nums opacity-75">({dueAllCount})</span>
            </button>
            <button
              type="button"
              onClick={() => setQueueMode('hardest')}
              className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                queueMode === 'hardest'
                  ? 'bg-rose-400 font-bold text-black'
                  : 'text-white/80 hover:bg-white/[0.07] hover:text-white'
              }`}
            >
              {t.queueHardest}{' '}
              <span className="font-mono-nums opacity-75">({hardestAllCount})</span>
            </button>
            <button
              type="button"
              onClick={() => setQueueMode('all')}
              className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                queueMode === 'all'
                  ? 'bg-white font-bold text-black'
                  : 'text-white/80 hover:bg-white/[0.07] hover:text-white'
              }`}
            >
              {t.queueBrowseAll}{' '}
              <span className="font-mono-nums opacity-75">
                ({activeAllCards.length})
              </span>
            </button>
          </div>

          {/* Audio Accent, Speed & Auto-Speak Controls */}
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <div className="inline-flex rounded-lg border border-white/15 bg-white/[0.03] p-0.5">
              {(['US', 'UK'] as SpeechAccent[]).map((ac) => (
                <button
                  key={ac}
                  type="button"
                  onClick={() => setAccent(ac)}
                  className={`rounded-md px-2.5 py-1 font-semibold transition-colors cursor-pointer ${
                    accent === ac
                      ? 'bg-white text-black'
                      : 'text-white/75 hover:text-white'
                  }`}
                >
                  {ac === 'US' ? t.accentUS : t.accentUK}
                </button>
              ))}
            </div>

            <div className="inline-flex rounded-lg border border-white/15 bg-white/[0.03] p-0.5">
              {([1, 0.75] as SpeechRate[]).map((sp) => (
                <button
                  key={sp}
                  type="button"
                  onClick={() => setSpeechRate(sp)}
                  className={`rounded-md px-2 py-1 font-mono-nums font-medium transition-colors cursor-pointer ${
                    speechRate === sp
                      ? 'bg-white text-black'
                      : 'text-white/75 hover:text-white'
                  }`}
                >
                  {sp === 1 ? t.speedNormal : t.speedSlow}
                </button>
              ))}
            </div>

            <button
              type="button"
              aria-pressed={autoPronounce}
              onClick={() => setAutoPronounce((v) => !v)}
              className={`inline-flex min-h-[30px] items-center gap-1.5 rounded-lg border px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                autoPronounce
                  ? 'border-[#fde047]/60 bg-[#fde047]/15 text-[#fef08a]'
                  : 'border-white/15 bg-white/[0.03] text-white/75 hover:text-white'
              }`}
            >
              <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t.autoPronounce}</span>
            </button>
          </div>
        </div>

        {/* Category Filter Bar */}
        <div className="mb-6">
          <div className="mb-2.5 flex items-center justify-between text-xs text-white/65">
            <span className="font-medium text-white/85">{t.categoriesLabel}</span>
            <button
              type="button"
              onClick={() => setManageMode((m) => !m)}
              aria-label={t.manageCategoriesAria}
              aria-pressed={manageMode}
              className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 transition-colors cursor-pointer ${
                manageMode
                  ? 'bg-[#f87171]/15 text-[#fca5a5]'
                  : 'text-white/65 hover:text-white'
              }`}
            >
              <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onSelectCategory('__all__')}
              className={`inline-flex min-h-[36px] items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-all whitespace-nowrap cursor-pointer ${
                activeCategory === '__all__'
                  ? 'bg-white font-semibold text-[#070812]'
                  : 'border border-white/15 bg-white/[0.04] text-white/80 hover:bg-white/[0.09]'
              }`}
            >
              <span>{t.all}</span>
              <span className="font-mono-nums opacity-70">{activeAllCards.length}</span>
            </button>

            {categories.map((cat) => {
              const hue = categoryHue(cat);
              const count = activeAllCards.filter((c) => c.category === cat).length;
              const isSelected = activeCategory === cat;
              return (
                <span key={cat} className="relative inline-flex items-center">
                  <button
                    type="button"
                    onClick={() => onSelectCategory(cat)}
                    style={
                      !isSelected
                        ? {
                            borderColor: `hsla(${hue}, 65%, 65%, 0.35)`,
                            backgroundColor: `hsla(${hue}, 55%, 52%, 0.12)`,
                            color: `hsl(${hue}, 78%, 84%)`,
                          }
                        : undefined
                    }
                    className={`inline-flex min-h-[36px] items-center gap-2 rounded-lg border px-3.5 py-1.5 text-xs font-medium transition-all whitespace-nowrap cursor-pointer ${
                      isSelected
                        ? 'border-transparent bg-gradient-to-r from-[#fde047] to-[#f59e0b] font-semibold text-black'
                        : 'hover:brightness-115'
                    }`}
                  >
                    <span>{formatCategoryName(cat, lang)}</span>
                    <span className="font-mono-nums opacity-80">{count}</span>
                  </button>
                  {manageMode && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void onRemoveCategory(cat);
                      }}
                      aria-label={t.removeCatAria}
                      className="absolute -top-2 end-[-6px] flex h-5 w-5 items-center justify-center rounded-full border border-[#f87171] bg-[#1c1018] text-[#fca5a5] hover:bg-[#f87171] hover:text-black transition-colors cursor-pointer"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  )}
                </span>
              );
            })}

            {uncatCount > 0 && (
              <button
                type="button"
                onClick={() => onSelectCategory('__nocat__')}
                className={`inline-flex min-h-[36px] items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-all whitespace-nowrap cursor-pointer ${
                  activeCategory === '__nocat__'
                    ? 'bg-white font-semibold text-[#070812]'
                    : 'border border-white/15 bg-white/[0.04] text-white/80 hover:bg-white/[0.09]'
                }`}
              >
                <span>{t.noCategory}</span>
                <span className="font-mono-nums opacity-70">{uncatCount}</span>
              </button>
            )}

            {addingCat ? (
              <span className="inline-flex items-center gap-1.5">
                <input
                  ref={newCatInputRef}
                  type="text"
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
                  className="w-36 rounded-lg border border-[#facc15] bg-black/50 px-3 py-1.5 text-xs text-white placeholder:text-white/50 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void commitNewCategory()}
                  aria-label={t.save}
                  className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#facc15] text-black hover:brightness-105 cursor-pointer"
                >
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setAddingCat(true)}
                aria-label={t.newCategoryPlaceholder}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-dashed border-white/25 bg-white/[0.02] px-3 py-1.5 text-xs text-white/75 hover:border-white/45 hover:text-white transition-colors cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {/* 3 Active Recall Study Mode Tabs */}
        <div className="mx-auto mb-5 flex max-w-xl flex-wrap items-center justify-between gap-2">
          <div className="grid w-full grid-cols-3 gap-1.5 rounded-xl border border-white/15 bg-white/[0.03] p-1">
            {(
              [
                { id: 'flashcard', label: t.modeFlashcard },
                { id: 'reverse', label: t.modeReverse },
                { id: 'quiz', label: t.modeQuiz },
              ] as Array<{ id: StudyMode; label: string }>
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  setStudyMode(m.id);
                  resetCardInteractiveState();
                }}
                className={`min-h-[38px] rounded-lg px-2 py-1.5 text-[11px] sm:text-xs font-medium transition-colors cursor-pointer ${
                  studyMode === m.id
                    ? 'bg-white font-semibold text-black'
                    : 'text-white/80 hover:bg-white/[0.06] hover:text-white'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          {studyMode === 'quiz' && (
            <div className="flex w-full justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setQuizSubMode('typing');
                  resetCardInteractiveState();
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  quizSubMode === 'typing'
                    ? 'border-[#fde047] bg-[#fde047]/15 text-[#fef08a]'
                    : 'border-white/15 bg-white/[0.03] text-white/75 hover:text-white'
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
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  quizSubMode === 'choices'
                    ? 'border-[#fde047] bg-[#fde047]/15 text-[#fef08a]'
                    : 'border-white/15 bg-white/[0.03] text-white/75 hover:text-white'
                }`}
              >
                <ListChecks className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t.subModeChoices}</span>
              </button>
            </div>
          )}
        </div>

        {/* Main Active Study Surface */}
        <div className="mx-auto max-w-xl">
          {isSessionGoalReached ? (
            <div className="liquid-glass rounded-3xl border border-[#fde047]/35 bg-white/[0.03] p-8 text-center">
              <Sparkles
                className="mx-auto mb-3 h-7 w-7 text-[#fde047]"
                aria-hidden="true"
              />
              <h3 className="text-lg font-semibold text-white">
                {t.dueCompleteTitle}
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-white/75">
                {t.dueCompleteSub}
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setSessionLimit((l) => l + dailyGoal)}
                  className="min-h-[44px] rounded-full bg-gradient-to-r from-[#fef08a] via-[#facc15] to-[#f59e0b] px-6 py-2.5 text-xs font-bold text-black hover:brightness-105 cursor-pointer"
                >
                  {t.continueStudying}
                </button>
                <button
                  type="button"
                  onClick={() => setQueueMode('all')}
                  className="min-h-[44px] rounded-full border border-white/20 bg-white/[0.05] px-5 py-2.5 text-xs font-medium text-white hover:bg-white/[0.1] cursor-pointer"
                >
                  {t.queueBrowseAll}
                </button>
              </div>
            </div>
          ) : !currentCard ? (
            <div className="liquid-glass rounded-3xl border border-white/12 bg-white/[0.02] p-8 text-center">
              <p className="text-sm font-medium text-white/85">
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
                  className="mt-4 min-h-[42px] rounded-full border border-[#fde047]/45 bg-[#fde047]/15 px-5 py-2 text-xs font-semibold text-[#fef08a] hover:bg-[#fde047]/25 cursor-pointer"
                >
                  {t.queueBrowseAll}
                </button>
              )}
            </div>
          ) : studyMode === 'quiz' ? (
            /* MODE 3: Active Typing OR 4-Choice Quick Quiz */
            <div
              style={{ borderColor: stageStyle.ring }}
              className="orbit-card-surface-active relative rounded-2xl p-5 sm:p-6"
            >
              <div className="mb-4 flex items-center justify-between gap-2 text-xs text-white/70">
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
                <span className="font-mono-nums text-[#fde047]">
                  {reviewCount}/{MASTERY_THRESHOLD}
                </span>
              </div>

              {quizSubMode === 'typing' ? (
                <div className="space-y-4">
                  <div className="text-center">
                    <span className="text-[11px] text-white/55">{t.meaningLabel}</span>
                    <p
                      dir="auto"
                      className="mt-1.5 text-xl font-semibold leading-relaxed text-[#fefce8] sm:text-2xl"
                    >
                      {currentCard.meaning}
                    </p>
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
                      className="min-h-[46px] flex-1 rounded-xl border border-white/20 bg-black/55 px-4 py-2.5 text-base text-white placeholder:text-white/45 focus:border-[#facc15] focus:outline-none"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={handleTypingHint}
                        className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl border border-white/20 bg-white/[0.06] px-3.5 text-xs font-medium text-white hover:bg-white/[0.12] cursor-pointer"
                      >
                        <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{t.hintBtn}</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleCheckTyping}
                        disabled={!typedAnswer.trim()}
                        className="min-h-[46px] rounded-xl bg-white px-4 text-xs font-bold text-black hover:bg-white/90 disabled:opacity-45 cursor-pointer"
                      >
                        {t.checkBtn}
                      </button>
                    </div>
                  </div>

                  {typingStatus !== 'idle' && (
                    <div
                      className={`rounded-xl border p-3.5 text-center ${
                        typingStatus === 'correct'
                          ? 'border-emerald-400/45 bg-emerald-500/12 text-emerald-200'
                          : 'border-rose-400/45 bg-rose-500/12 text-rose-200'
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
                          className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/20 bg-black/35 text-white hover:bg-black/60 cursor-pointer"
                        >
                          <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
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
                        className="text-2xl font-semibold tracking-tight text-white sm:text-3xl"
                      >
                        {currentCard.word}
                      </span>
                      <button
                        type="button"
                        onClick={() => speakCurrent(currentCard)}
                        aria-label={t.pronounceAria}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-white/[0.08] text-white hover:bg-white/[0.16] cursor-pointer"
                      >
                        <Volume2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                    {currentCard.phonetic && (
                      <p dir="ltr" className="mt-1 font-mono-nums text-xs text-[#fde047]">
                        {currentCard.phonetic}
                      </p>
                    )}
                    <p className="mt-2 text-xs text-white/65">{t.chooseMeaningPrompt}</p>
                  </div>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {quizChoices.map((option) => {
                      const isCorrect = option === currentCard.meaning;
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
                                ? 'border-emerald-400 bg-emerald-500/20 text-emerald-100 font-semibold'
                                : isChosen
                                ? 'border-rose-400 bg-rose-500/20 text-rose-100'
                                : 'border-white/10 bg-white/[0.02] text-white/45'
                              : 'border-white/15 bg-white/[0.05] text-white hover:border-[#fde047]/60 hover:bg-white/[0.1]'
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
                } cursor-pointer rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#facc15]`}
              >
                {/* Swipe gesture directional hint overlay */}
                {dragX > 28 && (
                  <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center rounded-2xl border-2 border-emerald-400/75 bg-emerald-500/20 text-base font-bold text-emerald-100 backdrop-blur-[1px]">
                    {t.swipeGotItHint}
                  </div>
                )}
                {dragX < -28 && (
                  <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center rounded-2xl border-2 border-amber-400/75 bg-amber-500/20 text-base font-bold text-amber-100 backdrop-blur-[1px]">
                    {t.swipeAgainHint}
                  </div>
                )}

                {/* Front Face */}
                <div
                  aria-hidden={flipped}
                  style={{
                    transform: 'translateZ(2px)',
                    borderColor: stageStyle.ring,
                  }}
                  className={`backface-hidden orbit-card-surface-active absolute inset-0 flex flex-col items-center justify-center rounded-2xl p-6 text-center transition-[opacity,visibility] duration-75 ${
                    flipped
                      ? 'pointer-events-none invisible opacity-0 delay-[180ms]'
                      : 'pointer-events-auto visible opacity-100 delay-[180ms]'
                  }`}
                >
                  <div className="absolute inset-x-5 top-4 flex items-center justify-between text-[11px] text-white/65">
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
                        className="inline-flex h-10 min-w-[40px] items-center justify-center rounded-full border border-white/20 bg-white/[0.08] px-2.5 text-white hover:bg-white/[0.16] active:scale-95 transition-all cursor-pointer"
                      >
                        <Volume2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    )}
                  </div>

                  {studyMode === 'flashcard' ? (
                    <>
                      <span
                        dir="ltr"
                        className="max-w-full break-words px-4 text-3xl font-semibold tracking-tight text-white sm:text-4xl"
                      >
                        {currentCard.word}
                      </span>
                      {currentCard.phonetic && (
                        <span
                          dir="ltr"
                          className="mt-1.5 font-mono-nums text-xs text-[#fde047]/90"
                        >
                          {currentCard.phonetic}
                        </span>
                      )}
                    </>
                  ) : (
                    <>
                      <span className="mb-1 text-[11px] text-white/55">
                        {t.meaningLabel}
                      </span>
                      <span
                        dir="auto"
                        className="max-w-full break-words px-4 text-2xl font-semibold leading-relaxed text-[#fefce8] sm:text-3xl"
                      >
                        {currentCard.meaning}
                      </span>
                    </>
                  )}

                  {/* Mastery progress bar */}
                  <div className="absolute inset-x-6 bottom-4 flex items-center gap-3">
                    <div className="h-1 flex-1 overflow-hidden rounded-full bg-white/15">
                      <div
                        className="h-full transition-all duration-300"
                        style={{
                          width: `${Math.min(100, (reviewCount / MASTERY_THRESHOLD) * 100)}%`,
                          background: `linear-gradient(90deg, #fef08a, ${stageStyle.mid})`,
                        }}
                      />
                    </div>
                    <span className="font-mono-nums text-xs font-semibold text-[#fde047]">
                      {reviewCount}/{MASTERY_THRESHOLD}
                    </span>
                  </div>
                </div>

                {/* Back Face */}
                <div
                  aria-hidden={!flipped}
                  style={{ transform: 'rotateY(180deg) translateZ(2px)' }}
                  className={`backface-hidden absolute inset-0 flex flex-col justify-center overflow-y-auto rounded-2xl border border-[#f59e0b]/45 bg-[radial-gradient(120%_90%_at_80%_20%,rgba(245,158,11,0.22),transparent_58%),linear-gradient(150deg,#14110b,#060608)] p-6 text-center shadow-[0_18px_48px_rgba(0,0,0,0.75)] transition-[opacity,visibility] duration-75 ${
                    flipped
                      ? 'pointer-events-auto visible opacity-100 delay-[180ms]'
                      : 'pointer-events-none invisible opacity-0 delay-[180ms]'
                  }`}
                >
                  {studyMode === 'flashcard' ? (
                    <>
                      <span className="mb-1 text-[11px] text-white/55">
                        {t.meaningLabel}
                      </span>
                      <span
                        dir="auto"
                        className="max-w-full break-words px-3 text-xl font-semibold leading-relaxed text-[#fefce8] sm:text-2xl"
                      >
                        {currentCard.meaning}
                      </span>
                      {renderRichBackDetails(currentCard)}
                    </>
                  ) : (
                    <>
                      <div className="flex items-center justify-center gap-2">
                        <span
                          dir="ltr"
                          className="max-w-full break-words text-2xl font-semibold tracking-tight text-white sm:text-3xl"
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
                          className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/20 bg-white/[0.08] text-white hover:bg-white/[0.16] cursor-pointer"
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
            <p className="mt-3 text-center text-xs text-white/55">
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
                  className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-full border border-amber-400/45 bg-amber-500/12 px-4 py-3 text-sm font-semibold text-amber-200 hover:bg-amber-500/22 active:scale-[0.99] disabled:opacity-45 transition-all cursor-pointer"
                >
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  <span>{t.againBtn}</span>
                </button>

                <button
                  type="button"
                  disabled={busyReview}
                  onClick={() => void handleGotIt()}
                  className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#fef08a] via-[#facc15] to-[#f59e0b] px-4 py-3 text-sm font-bold text-black hover:brightness-105 active:scale-[0.99] disabled:opacity-45 transition-all cursor-pointer"
                >
                  <Check className="h-4 w-4 stroke-[2.5]" aria-hidden="true" />
                  <span>{t.gotItLabel(reviewCount, MASTERY_THRESHOLD)}</span>
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <button
                  type="button"
                  onClick={handlePrev}
                  className="liquid-glass inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-full bg-white/[0.04] py-2.5 text-sm font-medium text-white/90 hover:bg-white/[0.09] active:scale-[0.98] transition-all cursor-pointer"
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
                  className="liquid-glass inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-full bg-white/[0.04] py-2.5 text-sm font-medium text-white/90 hover:bg-white/[0.09] active:scale-[0.98] transition-all cursor-pointer"
                >
                  <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t.shuffleBtn}</span>
                </button>
                <button
                  type="button"
                  onClick={handleNext}
                  className="liquid-glass inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-full bg-white/[0.04] py-2.5 text-sm font-medium text-white/90 hover:bg-white/[0.09] active:scale-[0.98] transition-all cursor-pointer"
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
                            ? 'w-5 bg-[#facc15]'
                            : 'w-1.5 bg-white/20'
                        }`}
                      />
                    ))}
                  </div>
                ) : (
                  <span className="font-mono-nums text-xs text-white/65">
                    {safeCursor + 1} / {orderedCards.length}
                  </span>
                )}
                <span className="hidden text-[11px] text-white/45 sm:inline">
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
