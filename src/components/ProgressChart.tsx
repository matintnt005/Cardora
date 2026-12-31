import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Download,
  Flame,
  FolderKanban,
  Headphones,
  History,
  Layers,
  Lightbulb,
  Pause,
  Play,
  PlayCircle,
  SkipForward,
  Sparkles,
  Square,
  Target,
  Trophy,
  Volume2,
  X,
} from 'lucide-react';
import type { DailyStudyRecord, Lang, VocabCard } from '../types/vocab';
import { formatCategoryName, translations } from '../lib/i18n';
import {
  sanitizePhonetic,
  toLocalDateKey,
} from '../lib/speechAndUtils';
import { speakWord, stopAllAudio } from '../lib/audioController';
import {
  AI_STUDY_PACK_TEMPLATES,
  type AiPackTemplateId,
  buildFullAiPrompt,
  buildWordListMarkdown,
  downloadWordListFile,
} from '../lib/aiStudyPack';
import { CardoraWheelSelect } from './CardoraWheelSelect';
import { MeaningDisplay } from './MeaningPills';

interface ProgressChartProps {
  lang: Lang;
  voiceGender?: 'female' | 'male';
  accent?: 'US' | 'UK';
  speechRate?: 1 | 0.75;
  hasCustomCategoryOrder?: boolean;
  cards: VocabCard[];
  categories: string[];
  dailyHistory: Record<string, DailyStudyRecord>;
  newCardsPerDay: number;
  onStudyCategory: (cat: string) => void;
  onStartDayReview: (dateLabel: string, wordIds: string[]) => void;
}

type ProgressViewMode = 'daily' | 'category' | 'levels';
type CategorySortMode = 'custom' | 'most_words' | 'lowest_mastery' | 'highest_mastery' | 'most_due';
type TrailFilterMode = 'all' | 'new' | 'reviewed' | 'mastered' | 'hard';

interface DayPoint {
  key: string;
  date: Date;
  shortLabel: string;
  fullLabel: string;
  reviewed: number;
  scheduled: number;
  newWords: number;
  extraNew: number;
  withinGoalNew: number;
  goalAtTime: number;
  mastered: number;
  isToday: boolean;
}

interface CategoryStatRow {
  key: string;
  label: string;
  total: number;
  mastered: number;
  learning: number;
  newCount: number;
  dueNow: number;
  hardCount: number;
  masteryPct: number;
  progressPct: number;
}

const WEEKDAYS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAYS_FA = ['ی', 'د', 'س', 'چ', 'پ', 'ج', 'ش'];

function formatShortLabel(date: Date, range: 7 | 30, lang: Lang): string {
  const day = date.getDate();
  if (range === 7) {
    const wd = lang === 'fa' ? WEEKDAYS_FA[date.getDay()] : WEEKDAYS_EN[date.getDay()];
    return `${wd} ${day}`;
  }
  return `${date.getMonth() + 1}/${day}`;
}

function formatFullDateLabel(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export const ProgressChart = memo(function ProgressChart({
  lang,
  voiceGender = 'female',
  accent = 'US',
  speechRate = 1,
  hasCustomCategoryOrder = false,
  cards,
  categories,
  dailyHistory,
  newCardsPerDay,
  onStudyCategory,
  onStartDayReview,
}: ProgressChartProps) {
  const t = translations[lang];
  const isRtl = lang === 'fa';
  const [viewMode, setViewMode] = useState<ProgressViewMode>('daily');
  const [range, setRange] = useState<7 | 30>(7);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [trailFilter, setTrailFilter] = useState<TrailFilterMode>('all');
  const [expandedTrailCardId, setExpandedTrailCardId] = useState<string | null>(null);
  const [showAiPack, setShowAiPack] = useState(false);
  const [aiPackTemplate, setAiPackTemplate] = useState<AiPackTemplateId>('story');
  const [aiPackPreviewOpen, setAiPackPreviewOpen] = useState(false);
  const [aiPackCopied, setAiPackCopied] = useState(false);
  const [audioLoopState, setAudioLoopState] = useState<{
    active: boolean;
    paused: boolean;
    index: number;
    total: number;
    word: string;
    cardId: string;
    phase: 'speaking' | 'pausing';
  }>({
    active: false,
    paused: false,
    index: 0,
    total: 0,
    word: '',
    cardId: '',
    phase: 'speaking',
  });
  const copyTimerRef = useRef<number | null>(null);
  const loopRunIdRef = useRef(0);
  const loopPausedRef = useRef(false);
  const loopSkipRequestedRef = useRef(false);
  const loopSkipSignalRef = useRef<(() => void) | null>(null);
  const loopResumeSignalRef = useRef<(() => void) | null>(null);
  const loopTimerRef = useRef<number | null>(null);
  const trailCardElsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const [categorySort, setCategorySort] = useState<CategorySortMode>(() =>
    hasCustomCategoryOrder ? 'custom' : 'most_words'
  );
  const [levelCategoryFilter, setLevelCategoryFilter] = useState<string>('__all__');

  const clearLoopTimer = () => {
    if (loopTimerRef.current !== null) {
      window.clearTimeout(loopTimerRef.current);
      loopTimerRef.current = null;
    }
  };

  const stopAudioLoop = () => {
    loopRunIdRef.current += 1;
    loopPausedRef.current = false;
    loopSkipRequestedRef.current = false;
    clearLoopTimer();
    const skip = loopSkipSignalRef.current;
    loopSkipSignalRef.current = null;
    skip?.();
    const resume = loopResumeSignalRef.current;
    loopResumeSignalRef.current = null;
    resume?.();
    stopAllAudio();
    setAudioLoopState({
      active: false,
      paused: false,
      index: 0,
      total: 0,
      word: '',
      cardId: '',
      phase: 'speaking',
    });
  };

  const startAudioLoop = (targetCards: VocabCard[]) => {
    if (targetCards.length === 0) return;
    const runId = ++loopRunIdRef.current;
    loopPausedRef.current = false;
    loopSkipRequestedRef.current = false;
    clearLoopTimer();
    loopSkipSignalRef.current?.();
    loopSkipSignalRef.current = null;
    loopResumeSignalRef.current?.();
    loopResumeSignalRef.current = null;
    stopAllAudio();

    const waitWhilePaused = async (): Promise<boolean> => {
      while (loopPausedRef.current && loopRunIdRef.current === runId) {
        await new Promise<void>((resolve) => {
          loopResumeSignalRef.current = resolve;
        });
      }
      return loopRunIdRef.current === runId;
    };

    const waitRecallPause = (ms: number): Promise<void> =>
      new Promise<void>((resolve) => {
        clearLoopTimer();
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          clearLoopTimer();
          if (loopSkipSignalRef.current === finish) {
            loopSkipSignalRef.current = null;
          }
          resolve();
        };
        loopSkipSignalRef.current = finish;
        loopTimerRef.current = window.setTimeout(finish, ms);
      });

    void (async () => {
      let idx = 0;
      const targetAccent = accent === 'UK' ? 'uk' : 'us';

      while (idx < targetCards.length) {
        if (!(await waitWhilePaused())) return;
        if (loopRunIdRef.current !== runId) return;

        const card = targetCards[idx];
        loopSkipRequestedRef.current = false;
        setAudioLoopState({
          active: true,
          paused: false,
          index: idx,
          total: targetCards.length,
          word: card.word,
          cardId: card.id,
          phase: 'speaking',
        });

        const rowEl = trailCardElsRef.current.get(card.id);
        rowEl?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });

        await speakWord(card.word, {
          accent: targetAccent,
          rate: speechRate,
          voiceGender,
        });

        if (loopRunIdRef.current !== runId) return;

        if (loopSkipRequestedRef.current) {
          loopSkipRequestedRef.current = false;
          idx += 1;
          continue;
        }

        if (loopPausedRef.current) {
          if (!(await waitWhilePaused())) return;
          if (loopSkipRequestedRef.current) {
            loopSkipRequestedRef.current = false;
            idx += 1;
          }
          continue;
        }

        setAudioLoopState((prev) =>
          prev.active && loopRunIdRef.current === runId
            ? { ...prev, phase: 'pausing' }
            : prev
        );

        await waitRecallPause(2500);
        if (loopRunIdRef.current !== runId) return;

        if (loopSkipRequestedRef.current) {
          loopSkipRequestedRef.current = false;
          idx += 1;
          continue;
        }

        if (loopPausedRef.current) {
          if (!(await waitWhilePaused())) return;
        }

        idx += 1;
      }

      if (loopRunIdRef.current === runId) {
        setAudioLoopState({
          active: false,
          paused: false,
          index: 0,
          total: 0,
          word: '',
          cardId: '',
          phase: 'speaking',
        });
      }
    })();
  };

  const togglePauseAudioLoop = () => {
    if (!audioLoopState.active) return;
    if (!loopPausedRef.current) {
      loopPausedRef.current = true;
      clearLoopTimer();
      const skip = loopSkipSignalRef.current;
      loopSkipSignalRef.current = null;
      skip?.();
      stopAllAudio();
      setAudioLoopState((prev) => ({ ...prev, paused: true }));
    } else {
      loopPausedRef.current = false;
      setAudioLoopState((prev) => ({ ...prev, paused: false }));
      const resume = loopResumeSignalRef.current;
      loopResumeSignalRef.current = null;
      resume?.();
    }
  };

  const nextAudioLoopWord = () => {
    if (!audioLoopState.active) return;
    loopSkipRequestedRef.current = true;
    loopPausedRef.current = false;
    clearLoopTimer();
    const resume = loopResumeSignalRef.current;
    loopResumeSignalRef.current = null;
    resume?.();
    stopAllAudio();
    const skip = loopSkipSignalRef.current;
    loopSkipSignalRef.current = null;
    skip?.();
  };

  // Stop pronunciation / nightly audio loop when switching trail day, filter, view, or unmounting
  useEffect(() => {
    setAiPackCopied(false);
    return () => {
      stopAudioLoop();
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, [selectedKey, viewMode, trailFilter]);

  // Keep level category filter valid if a category is deleted
  useEffect(() => {
    if (
      levelCategoryFilter !== '__all__' &&
      levelCategoryFilter !== '__nocat__' &&
      !categories.includes(levelCategoryFilter)
    ) {
      setLevelCategoryFilter('__all__');
    }
  }, [categories, levelCategoryFilter]);

  const nowTs = Date.now();

  // ---------------- Daily Activity Data ----------------
  const days = useMemo<DayPoint[]>(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayKey = toLocalDateKey(today);
    const out: DayPoint[] = [];

    for (let i = range - 1; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      const key = toLocalDateKey(d);
      const rec = dailyHistory[key];
      const scheduled = rec?.scheduled ?? 0;
      const newWords = rec?.newWords ?? 0;
      const goalAtTime = rec?.goalAtTime ?? newCardsPerDay;
      const extraNew = rec?.extraNew ?? Math.max(0, newWords - goalAtTime);
      const withinGoalNew = Math.max(0, newWords - extraNew);
      const reviewed = Math.max(rec?.reviewed ?? 0, scheduled + newWords);
      const mastered = rec?.mastered ?? 0;

      out.push({
        key,
        date: d,
        shortLabel: formatShortLabel(d, range, lang),
        fullLabel: formatFullDateLabel(d),
        reviewed,
        scheduled,
        newWords,
        extraNew,
        withinGoalNew,
        goalAtTime,
        mastered,
        isToday: key === todayKey,
      });
    }
    return out;
  }, [dailyHistory, range, newCardsPerDay, lang]);

  const summary = useMemo(() => {
    let totalReviewed = 0;
    let totalNew = 0;
    let totalExtra = 0;
    let activeDays = 0;
    for (const d of days) {
      totalReviewed += d.reviewed;
      totalNew += d.newWords;
      totalExtra += d.extraNew;
      if (d.reviewed > 0) activeDays += 1;
    }
    const dailyAvg = Math.round((totalReviewed / range) * 10) / 10;
    return { totalReviewed, totalNew, totalExtra, activeDays, dailyAvg };
  }, [days, range]);

  const activePoint = useMemo(() => {
    if (selectedKey) {
      const found = days.find((d) => d.key === selectedKey);
      if (found) return found;
    }
    return days[days.length - 1] || null;
  }, [days, selectedKey]);

  // ---------------- Category Progress Data ----------------
  const hasUncategorized = useMemo(
    () => cards.some((c) => !c.category || !c.category.trim()),
    [cards]
  );

  const categoryRows = useMemo<CategoryStatRow[]>(() => {
    const bucketMap = new Map<string, VocabCard[]>();

    for (const cat of categories) {
      if (!bucketMap.has(cat)) {
        bucketMap.set(cat, []);
      }
    }

    for (const card of cards) {
      const key = card.category && card.category.trim() ? card.category : '__nocat__';
      const existing = bucketMap.get(key);
      if (existing) {
        existing.push(card);
      } else {
        bucketMap.set(key, [card]);
      }
    }

    const rows: CategoryStatRow[] = [];
    for (const [key, list] of bucketMap.entries()) {
      const total = list.length;
      if (key === '__nocat__' && total === 0) continue;

      let mastered = 0;
      let learning = 0;
      let newCount = 0;
      let dueNow = 0;
      let hardCount = 0;

      for (const c of list) {
        if (c.mastered) {
          mastered++;
        } else {
          const isStarted = (c.reviewCount || 0) > 0 || c.lastReviewedAt != null;
          if (isStarted) {
            learning++;
          } else {
            newCount++;
          }
          if (c.nextReviewAt != null && c.nextReviewAt <= nowTs) {
            dueNow++;
          }
          if ((c.lapseCount || 0) > 0) {
            hardCount++;
          }
        }
      }

      const masteryPct = total > 0 ? Math.round((mastered / total) * 100) : 0;
      const progressPct = total > 0 ? Math.round(((mastered + learning) / total) * 100) : 0;

      rows.push({
        key,
        label: key === '__nocat__' ? t.noCategory : formatCategoryName(key, lang),
        total,
        mastered,
        learning,
        newCount,
        dueNow,
        hardCount,
        masteryPct,
        progressPct,
      });
    }

    return rows;
  }, [cards, categories, lang, t.noCategory, nowTs]);

  const sortedCategoryRows = useMemo(() => {
    const copy = [...categoryRows];
    if (categorySort === 'custom') {
      const orderIndex = new Map<string, number>();
      categories.forEach((cat, idx) => orderIndex.set(cat, idx));
      copy.sort((a, b) => {
        if (a.key === '__nocat__') return 1;
        if (b.key === '__nocat__') return -1;
        const ai = orderIndex.has(a.key) ? orderIndex.get(a.key)! : Number.MAX_SAFE_INTEGER;
        const bi = orderIndex.has(b.key) ? orderIndex.get(b.key)! : Number.MAX_SAFE_INTEGER;
        return ai - bi || a.label.localeCompare(b.label);
      });
      return copy;
    }
    copy.sort((a, b) => {
      if (categorySort === 'lowest_mastery') {
        const aEmpty = a.total === 0 ? 1 : 0;
        const bEmpty = b.total === 0 ? 1 : 0;
        if (aEmpty !== bEmpty) return aEmpty - bEmpty;
        return a.masteryPct - b.masteryPct || b.total - a.total || a.label.localeCompare(b.label);
      }
      if (categorySort === 'highest_mastery') {
        const aEmpty = a.total === 0 ? 1 : 0;
        const bEmpty = b.total === 0 ? 1 : 0;
        if (aEmpty !== bEmpty) return aEmpty - bEmpty;
        return b.masteryPct - a.masteryPct || b.total - a.total || a.label.localeCompare(b.label);
      }
      if (categorySort === 'most_due') {
        return b.dueNow - a.dueNow || b.total - a.total || a.label.localeCompare(b.label);
      }
      // most_words
      return b.total - a.total || b.dueNow - a.dueNow || a.label.localeCompare(b.label);
    });
    return copy;
  }, [categoryRows, categorySort, categories]);

  const categoryInsights = useMemo(() => {
    const nonEmpty = categoryRows.filter((r) => r.total > 0);
    const strongest =
      nonEmpty.length > 0
        ? [...nonEmpty].sort(
            (a, b) => b.masteryPct - a.masteryPct || b.mastered - a.mastered || b.total - a.total
          )[0]
        : null;
    const needsFocus =
      nonEmpty.length > 0
        ? [...nonEmpty].sort((a, b) => {
            const aUnmastered = a.total - a.mastered;
            const bUnmastered = b.total - b.mastered;
            return b.dueNow - a.dueNow || bUnmastered - aUnmastered || a.masteryPct - b.masteryPct;
          })[0]
        : null;
    return {
      trackedCount: categoryRows.length,
      strongest,
      needsFocus,
    };
  }, [categoryRows]);

  // ---------------- Word Level / SRS Stage Data ----------------
  const levelStats = useMemo(() => {
    const scoped = cards.filter((c) => {
      if (levelCategoryFilter === '__all__') return true;
      if (levelCategoryFilter === '__nocat__') return !c.category || !c.category.trim();
      return c.category === levelCategoryFilter;
    });

    let newCount = 0;
    let learningCount = 0;
    let familiarCount = 0;
    let strongCount = 0;
    let masteredCount = 0;
    let hardestCount = 0;

    for (const c of scoped) {
      if (c.mastered) {
        masteredCount++;
        continue;
      }
      const rc = c.reviewCount || 0;
      const isNew = rc === 0 && c.lastReviewedAt == null;
      if (isNew) {
        newCount++;
      } else if (rc <= 2) {
        learningCount++;
      } else if (rc === 3) {
        familiarCount++;
      } else {
        strongCount++;
      }
      if ((c.lapseCount || 0) > 0) {
        hardestCount++;
      }
    }

    const total = scoped.length;
    const masteryPct = total > 0 ? Math.round((masteredCount / total) * 100) : 0;

    const stages = [
      {
        key: 'new',
        label: t.levelStageNew,
        count: newCount,
        pct: total > 0 ? Math.round((newCount / total) * 100) : 0,
        barClass: 'bg-[#8A8177]/45 dark:bg-white/25',
        valueClass: 'text-[#625B54] dark:text-white/80',
      },
      {
        key: 'learning',
        label: t.levelStageLearning,
        count: learningCount,
        pct: total > 0 ? Math.round((learningCount / total) * 100) : 0,
        barClass: 'bg-[#0369A1] dark:bg-[#38bdf8]',
        valueClass: 'text-[#0369A1] dark:text-sky-300',
      },
      {
        key: 'familiar',
        label: t.levelStageFamiliar,
        count: familiarCount,
        pct: total > 0 ? Math.round((familiarCount / total) * 100) : 0,
        barClass: 'bg-[#D97706] dark:bg-[#facc15]',
        valueClass: 'text-[#B45309] dark:text-[#fde047]',
      },
      {
        key: 'strong',
        label: t.levelStageStrong,
        count: strongCount,
        pct: total > 0 ? Math.round((strongCount / total) * 100) : 0,
        barClass: 'bg-[#B45309] dark:bg-amber-400',
        valueClass: 'text-[#92400E] dark:text-amber-300',
      },
      {
        key: 'mastered',
        label: t.levelStageMastered,
        count: masteredCount,
        pct: total > 0 ? Math.round((masteredCount / total) * 100) : 0,
        barClass: 'bg-gradient-to-r from-[#B45309] to-[#059669] dark:from-[#facc15] dark:to-[#10b981]',
        valueClass: 'text-emerald-700 dark:text-emerald-300',
      },
    ];

    return {
      total,
      masteredCount,
      masteryPct,
      hardestCount,
      hardestPct: total > 0 ? Math.round((hardestCount / total) * 100) : 0,
      stages,
    };
  }, [cards, levelCategoryFilter, t]);

  // ---------------- Daily SVG Layout Coordinates ----------------
  const svgW = 640;
  const svgH = 196;
  const padL = 32;
  const padR = 16;
  const padT = 22;
  const padB = 30;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const maxStack = useMemo(() => {
    const peak = Math.max(
      newCardsPerDay,
      ...days.map((d) => d.scheduled + d.withinGoalNew + d.extraNew)
    );
    return Math.max(5, Math.ceil((peak * 1.15) / 5) * 5);
  }, [days, newCardsPerDay]);

  const goalY = padT + plotH - (Math.min(newCardsPerDay, maxStack) / maxStack) * plotH;
  const stepX = plotW / Math.max(1, days.length);
  const barW = range === 7 ? Math.min(40, stepX * 0.56) : Math.max(6, Math.min(14, stepX * 0.64));

  const openLevelsForCategory = (catKey: string) => {
    setLevelCategoryFilter(catKey);
    setViewMode('levels');
  };

  return (
    <div className="liquid-glass mb-5 rounded-2xl bg-[radial-gradient(120%_90%_at_15%_0%,rgba(217,119,6,0.08),transparent_55%),#FFFDF9] p-4 sm:p-5 dark:bg-[radial-gradient(120%_90%_at_15%_0%,rgba(250,204,21,0.07),transparent_55%),rgba(8,10,17,0.92)]">
      {/* Header + Segmented View Switcher */}
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[#1A1715] dark:text-white">
            {t.progressChartTitle}
          </h3>
          {viewMode === 'daily' && (
            <div className="inline-flex rounded-xl border border-[#1A1715]/12 bg-[#1A1715]/[0.04] p-0.5 text-[11px] sm:hidden dark:border-white/15 dark:bg-white/[0.03]">
              {([7, 30] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => {
                    setRange(r);
                    setSelectedKey(null);
                  }}
                  aria-pressed={range === r}
                  className={`tactile-btn-sm rounded-lg px-2.5 py-1 font-mono-nums cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] dark:focus-visible:ring-[#facc15] ${
                    range === r
                      ? 'bg-[#D97706] font-bold text-[#FFFDF9] dark:bg-[#facc15] dark:text-black'
                      : 'font-medium text-[#625B54] hover:text-[#1A1715] dark:text-white/75 dark:hover:text-white'
                  }`}
                >
                  {r === 7 ? t.range7Days : t.range30Days}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Cohesive 3-Tab Segmented Dock */}
        <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-end">
          <div
            role="tablist"
            aria-label={t.progressChartTitle}
            className="grid w-full grid-cols-3 gap-1 rounded-xl border border-[#1A1715]/12 bg-[#F1ECE1] p-1 sm:w-auto sm:inline-flex dark:border-white/15 dark:bg-white/[0.03]"
          >
            {(
              [
                { key: 'daily', label: t.progressTabDaily, Icon: CalendarDays },
                { key: 'category', label: t.progressTabCategory, Icon: FolderKanban },
                { key: 'levels', label: t.progressTabLevels, Icon: Layers },
              ] as const
            ).map(({ key, label, Icon }) => {
              const active = viewMode === key;
              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setViewMode(key)}
                  className={`tactile-btn-sm inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] dark:focus-visible:ring-[#facc15] ${
                    active
                      ? 'bg-[#D97706] font-bold text-[#FFFDF9] shadow-sm dark:bg-[#facc15] dark:text-black'
                      : 'font-medium text-[#625B54] hover:bg-[#1A1715]/[0.04] hover:text-[#1A1715] dark:text-white/75 dark:hover:bg-white/[0.06] dark:hover:text-white'
                  }`}
                >
                  <Icon className="tactile-icon-shift h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{label}</span>
                </button>
              );
            })}
          </div>

          {viewMode === 'daily' && (
            <div className="hidden rounded-xl border border-[#1A1715]/12 bg-[#1A1715]/[0.04] p-0.5 text-[11px] sm:inline-flex dark:border-white/15 dark:bg-white/[0.03]">
              {([7, 30] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => {
                    setRange(r);
                    setSelectedKey(null);
                  }}
                  aria-pressed={range === r}
                  className={`tactile-btn-sm rounded-lg px-3 py-1 font-mono-nums cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] dark:focus-visible:ring-[#facc15] ${
                    range === r
                      ? 'bg-[#D97706] font-bold text-[#FFFDF9] dark:bg-[#facc15] dark:text-black'
                      : 'font-medium text-[#625B54] hover:text-[#1A1715] dark:text-white/75 dark:hover:text-white'
                  }`}
                >
                  {r === 7 ? t.range7Days : t.range30Days}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* ================= TAB 1: DAILY ACTIVITY (100% PRESERVED) ================= */}
      {viewMode === 'daily' && (
        <>
          {/* Summary KPI Row */}
          <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-xl border border-[#1A1715]/10 bg-[#F1ECE1]/70 px-3 py-2 dark:border-white/10 dark:bg-white/[0.03]">
              <div className="text-[10px] text-[#625B54] dark:text-white/55">{t.kpiTotalReviewed}</div>
              <div className="mt-0.5 font-mono-nums text-base font-bold text-[#1A1715] dark:text-white">
                {summary.totalReviewed}
              </div>
            </div>
            <div className="rounded-xl border border-[#1A1715]/10 bg-[#F1ECE1]/70 px-3 py-2 dark:border-white/10 dark:bg-white/[0.03]">
              <div className="text-[10px] text-[#625B54] dark:text-white/55">{t.kpiNewWords}</div>
              <div className="mt-0.5 flex flex-wrap items-baseline gap-1.5">
                <span className="font-mono-nums text-base font-bold text-[#B45309] dark:text-[#fde047]">
                  {summary.totalNew}
                </span>
                {summary.totalExtra > 0 && (
                  <span className="rounded-md border border-[#B45309]/25 bg-[#FEF3C7] px-1.5 py-0.5 font-mono-nums text-[10px] font-semibold text-[#92400E] dark:border-[#fb923c]/45 dark:bg-[#fb923c]/15 dark:text-[#fef08a]">
                    {t.extraNewBadge(summary.totalExtra)}
                  </span>
                )}
              </div>
            </div>
            <div className="rounded-xl border border-[#1A1715]/10 bg-[#F1ECE1]/70 px-3 py-2 dark:border-white/10 dark:bg-white/[0.03]">
              <div className="text-[10px] text-[#625B54] dark:text-white/55">{t.kpiActiveDays}</div>
              <div className="mt-0.5 font-mono-nums text-base font-bold text-[#0369A1] dark:text-sky-300">
                {summary.activeDays} / {range}
              </div>
            </div>
            <div className="rounded-xl border border-[#1A1715]/10 bg-[#F1ECE1]/70 px-3 py-2 dark:border-white/10 dark:bg-white/[0.03]">
              <div className="text-[10px] text-[#625B54] dark:text-white/55">{t.kpiDailyAvg}</div>
              <div className="mt-0.5 font-mono-nums text-base font-bold text-[#1A1715] dark:text-white/95">
                {summary.dailyAvg}
              </div>
            </div>
          </div>

          {/* Responsive Pure SVG Stacked Bar Chart */}
          <div dir="ltr" className="w-full overflow-x-clip">
            <svg
              viewBox={`0 0 ${svgW} ${svgH}`}
              className="h-auto w-full select-none"
              role="img"
              aria-label={t.progressChartTitle}
            >
              <defs>
                <linearGradient id="barExtraGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#f59e0b" />
                  <stop offset="100%" stopColor="#ea580c" />
                </linearGradient>
                <filter id="extraGlow" x="-40%" y="-40%" width="180%" height="180%">
                  <feGaussianBlur stdDeviation="2" result="blur" />
                  <feMerge>
                    <feMergeNode in="blur" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
              </defs>

              {[0, 0.5, 1].map((frac) => {
                const y = padT + plotH - frac * plotH;
                const val = Math.round(frac * maxStack);
                return (
                  <g key={frac}>
                    <line
                      x1={padL}
                      x2={svgW - padR}
                      y1={y}
                      y2={y}
                      className="stroke-[#1A1715]/10 dark:stroke-white/[0.08]"
                      strokeWidth="1"
                    />
                    <text
                      x={padL - 6}
                      y={y + 3.5}
                      textAnchor="end"
                      fontSize="9.5"
                      className="font-mono-nums fill-[#8A8177] dark:fill-white/45"
                    >
                      {val}
                    </text>
                  </g>
                );
              })}

              {/* Dashed goal line & frosted pill badge are drawn AFTER all bars so bars never obscure them */}

              {days.map((d, idx) => {
                const cx = padL + stepX * idx + stepX / 2;
                const bx = cx - barW / 2;
                const baseY = padT + plotH;
                const isActive = activePoint?.key === d.key;

                const schedH = (d.scheduled / maxStack) * plotH;
                const newH = (d.withinGoalNew / maxStack) * plotH;
                const extraH = (d.extraNew / maxStack) * plotH;

                const schedY = baseY - schedH;
                const newY = schedY - newH;
                const extraY = newY - extraH;

                const showTick =
                  range === 7 || idx === 0 || idx === days.length - 1 || idx % 5 === 0;

                return (
                  <g
                    key={d.key}
                    className="cursor-pointer outline-none"
                    tabIndex={0}
                    onMouseEnter={() => setSelectedKey(d.key)}
                    onFocus={() => setSelectedKey(d.key)}
                    onClick={() => setSelectedKey(d.key)}
                  >
                    <rect
                      x={padL + stepX * idx}
                      y={padT}
                      width={stepX}
                      height={plotH + padB}
                      className={
                        isActive
                          ? 'fill-[#FEF3C7]/45 stroke-[#B45309]/45 dark:fill-[#facc15]/[0.08] dark:stroke-[#fde047]/40'
                          : 'fill-transparent'
                      }
                      strokeWidth={isActive ? 1 : 0}
                      rx="6"
                    />

                    {d.reviewed === 0 ? (
                      <rect
                        x={bx}
                        y={baseY - 2}
                        width={barW}
                        height={2}
                        rx="1"
                        className={
                          d.isToday
                            ? 'fill-[#B45309]/60 dark:fill-[#facc15]/55'
                            : 'fill-[#1A1715]/15 dark:fill-white/[0.16]'
                        }
                      />
                    ) : (
                      <>
                        {schedH > 0 && (
                          <rect
                            x={bx}
                            y={schedY}
                            width={barW}
                            height={Math.max(1.5, schedH)}
                            rx="2"
                            className={
                              isActive
                                ? 'fill-[#0284c7] dark:fill-[#38bdf8]'
                                : 'fill-[#0369A1] dark:fill-[#0ea5e9]'
                            }
                          />
                        )}
                        {newH > 0 && (
                          <rect
                            x={bx}
                            y={newY}
                            width={barW}
                            height={Math.max(1.5, newH)}
                            rx="2"
                            className={
                              isActive
                                ? 'fill-[#f59e0b] dark:fill-[#fde047]'
                                : 'fill-[#d97706] dark:fill-[#facc15]'
                            }
                          />
                        )}
                        {extraH > 0 && (
                          <rect
                            x={bx}
                            y={extraY}
                            width={barW}
                            height={Math.max(2, extraH)}
                            rx="2"
                            fill="url(#barExtraGrad)"
                            filter="url(#extraGlow)"
                          />
                        )}
                      </>
                    )}

                    {showTick && (
                      <text
                        x={cx}
                        y={svgH - 8}
                        textAnchor="middle"
                        fontSize={range === 7 ? '10' : '9'}
                        fontWeight={isActive || d.isToday ? '600' : '400'}
                        className={`font-mono-nums ${
                          isActive
                            ? 'fill-[#B45309] dark:fill-[#fef08a]'
                            : d.isToday
                            ? 'fill-[#1A1715] dark:fill-white/90'
                            : 'fill-[#8A8177] dark:fill-white/50'
                        }`}
                      >
                        {d.shortLabel}
                      </text>
                    )}
                  </g>
                );
              })}

              {/* Top z-layer: Goal dashed line + frosted pill badge (never covered by bars) */}
              {(() => {
                const rightmost = days[days.length - 1];
                const rightmostTopY = rightmost
                  ? padT + plotH - ((rightmost.scheduled + rightmost.withinGoalNew + rightmost.extraNew) / maxStack) * plotH
                  : padT + plotH;
                const placeBadgeLeft = Math.abs(rightmostTopY - goalY) < 22 || rightmostTopY <= goalY + 12;
                const labelText = t.goalLineLabel(newCardsPerDay);
                const pillW = Math.max(58, labelText.length * 5.8 + 14);
                const pillH = 17;
                const pillX = placeBadgeLeft ? padL + 4 : svgW - padR - pillW - 2;
                const pillY = Math.max(2, goalY - pillH - 3);
                return (
                  <g className="pointer-events-none">
                    <line
                      x1={padL}
                      x2={svgW - padR}
                      y1={goalY}
                      y2={goalY}
                      className="stroke-[#B45309]/65 dark:stroke-[#fde047]/65"
                      strokeWidth="1.25"
                      strokeDasharray="4 4"
                    />
                    <rect
                      x={pillX}
                      y={pillY}
                      width={pillW}
                      height={pillH}
                      rx="6"
                      className="fill-[#FFFDF9]/95 stroke-[#B45309]/35 dark:fill-[#090c14]/92 dark:stroke-[#fde047]/45"
                      strokeWidth="0.9"
                    />
                    <text
                      x={pillX + pillW / 2}
                      y={pillY + pillH / 2 + 3.2}
                      textAnchor="middle"
                      fontSize="9"
                      fontWeight="600"
                      className="font-mono-nums fill-[#92400E] dark:fill-[#fef08a]"
                    >
                      {labelText}
                    </text>
                  </g>
                );
              })()}
            </svg>
          </div>

          {/* Interactive Detail Bar */}
          {activePoint && (
            <div
              dir="auto"
              className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#1A1715]/10 bg-[#F1ECE1]/80 px-3 py-2 text-[11px] dark:border-white/10 dark:bg-black/55"
            >
              <span className="font-mono-nums font-semibold text-[#1A1715] dark:text-white/90">
                {activePoint.fullLabel}
              </span>
              {activePoint.reviewed === 0 ? (
                <span className="text-[#8A8177] dark:text-white/50">{t.noActivityDay}</span>
              ) : (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="font-mono-nums text-[#625B54] dark:text-white/80">
                    {t.kpiTotalReviewed}:{' '}
                    <strong className="text-[#1A1715] dark:text-white">
                      {activePoint.reviewed}
                    </strong>
                  </span>
                  <span className="font-mono-nums text-[#0369A1] dark:text-sky-300">
                    {t.legendScheduled}: <strong>{activePoint.scheduled}</strong>
                  </span>
                  <span className="font-mono-nums text-[#B45309] dark:text-[#fde047]">
                    {t.legendNew}: <strong>{activePoint.newWords}</strong>
                  </span>
                  {activePoint.extraNew > 0 && (
                    <span className="rounded-md bg-[#FEF3C7] px-1.5 py-0.5 font-mono-nums font-semibold text-[#92400E] dark:bg-[#fb923c]/20 dark:text-[#fef08a]">
                      {t.extraNewBadge(activePoint.extraNew)}
                    </span>
                  )}
                  {activePoint.mastered > 0 && (
                    <span className="font-mono-nums text-emerald-700 dark:text-emerald-300">
                      {t.masteredShortLabel}: <strong>{activePoint.mastered}</strong>
                    </span>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Compact Legend */}
          <div className="mt-3 flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-[10px] text-[#625B54] dark:text-white/65">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-sm bg-[#0369A1] dark:bg-[#0ea5e9]" aria-hidden="true" />
              <span>{t.legendScheduled}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-sm bg-[#D97706] dark:bg-[#facc15]" aria-hidden="true" />
              <span>{t.legendNew}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="h-2 w-2 rounded-sm bg-gradient-to-b from-[#f59e0b] to-[#ea580c]"
                aria-hidden="true"
              />
              <span>{t.legendExtra}</span>
            </span>
          </div>

          {/* Interactive Daily Memory Trail Drawer */}
          {(() => {
            if (!activePoint) return null;
            const todayDate = new Date();
            todayDate.setHours(0, 0, 0, 0);
            const todayKey = toLocalDateKey(todayDate);
            const yestDate = new Date(todayDate);
            yestDate.setDate(todayDate.getDate() - 1);
            const yestKey = toLocalDateKey(yestDate);

            const activeIdx = days.findIndex((d) => d.key === activePoint.key);
            const prevDay = activeIdx > 0 ? days[activeIdx - 1] : null;
            const nextDay = activeIdx >= 0 && activeIdx < days.length - 1 ? days[activeIdx + 1] : null;

            // Union explicit dailyHistory wordIds + retroactive fallback from card.lastReviewedAt
            const [ay, am, ad] = activePoint.key.split('-').map(Number);
            const dayStartMs = new Date(ay, (am || 1) - 1, ad || 1, 0, 0, 0, 0).getTime();
            const dayEndMs = new Date(ay, (am || 1) - 1, ad || 1, 23, 59, 59, 999).getTime();
            const byId = new Map(cards.map((c) => [c.id, c]));
            const orderedIds: string[] = [];
            const seenIds = new Set<string>();

            const storedIds = dailyHistory[activePoint.key]?.wordIds;
            if (Array.isArray(storedIds)) {
              for (const id of storedIds) {
                if (byId.has(id) && !seenIds.has(id)) {
                  seenIds.add(id);
                  orderedIds.push(id);
                }
              }
            }
            for (const c of cards) {
              if (
                typeof c.lastReviewedAt === 'number' &&
                c.lastReviewedAt >= dayStartMs &&
                c.lastReviewedAt <= dayEndMs &&
                !seenIds.has(c.id)
              ) {
                seenIds.add(c.id);
                orderedIds.push(c.id);
              }
            }

            const dayCards = orderedIds
              .map((id) => byId.get(id))
              .filter((c): c is VocabCard => Boolean(c));

            const classifyTrailCard = (c: VocabCard): TrailFilterMode => {
              if (c.mastered) return 'mastered';
              if ((c.lapseCount || 0) >= 1) return 'hard';
              if ((c.reviewCount || 0) <= 1) return 'new';
              return 'reviewed';
            };

            const counts: Record<TrailFilterMode, number> = {
              all: dayCards.length,
              new: 0,
              reviewed: 0,
              mastered: 0,
              hard: 0,
            };
            for (const c of dayCards) {
              const kind = classifyTrailCard(c);
              counts[kind] += 1;
            }

            const filteredTrailCards =
              trailFilter === 'all'
                ? dayCards
                : dayCards.filter((c) => classifyTrailCard(c) === trailFilter);

            const statusMeta = (kind: TrailFilterMode) => {
              switch (kind) {
                case 'mastered':
                  return { dot: 'bg-emerald-500 dark:bg-emerald-400', label: t.trailStatusMastered };
                case 'hard':
                  return { dot: 'bg-rose-500 dark:bg-rose-400', label: t.trailStatusHard };
                case 'new':
                  return { dot: 'bg-[#D97706] dark:bg-[#fde047]', label: t.trailStatusNew };
                default:
                  return { dot: 'bg-[#0369A1] dark:bg-sky-400', label: t.trailStatusReviewed };
              }
            };

            return (
              <div className="mt-4 rounded-2xl border border-[#1A1715]/10 bg-[#F1ECE1]/55 p-3.5 sm:p-4 dark:border-white/10 dark:bg-white/[0.025]">
                {/* Header: Title + Day Stepper + Today/Yesterday Quick Pills */}
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <History className="h-4 w-4 text-[#B45309] dark:text-[#fde047]" aria-hidden="true" />
                    <span className="text-xs font-semibold text-[#1A1715] dark:text-white">
                      {t.trailTitle}
                    </span>
                    <span className="rounded-md bg-[#FFFDF9] px-1.5 py-0.5 font-mono-nums text-[10px] font-semibold text-[#625B54] border border-[#1A1715]/10 dark:bg-white/[0.06] dark:border-white/10 dark:text-white/80">
                      {activePoint.fullLabel}
                    </span>
                    <span className="font-mono-nums text-[10px] text-[#8A8177] dark:text-white/55">
                      · {t.trailWordCount(dayCards.length)}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={!prevDay}
                      onClick={() => prevDay && setSelectedKey(prevDay.key)}
                      aria-label={t.trailPrevDayAria}
                      className="tactile-btn-sm inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#1A1715]/12 bg-[#FFFDF9] text-[#625B54] hover:text-[#1A1715] disabled:opacity-35 dark:border-white/12 dark:bg-white/[0.05] dark:text-white/75 dark:hover:text-white cursor-pointer"
                    >
                      {isRtl ? (
                        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </button>
                    {days.some((d) => d.key === yestKey) && (
                      <button
                        type="button"
                        onClick={() => setSelectedKey(yestKey)}
                        className={`tactile-btn-sm rounded-lg border px-2 py-1 text-[10px] font-medium cursor-pointer ${
                          activePoint.key === yestKey
                            ? 'border-[#B45309]/45 bg-[#FEF3C7] text-[#92400E] dark:border-[#fde047]/55 dark:bg-[#fde047]/15 dark:text-[#fef08a]'
                            : 'border-[#1A1715]/12 bg-[#FFFDF9] text-[#625B54] hover:text-[#1A1715] dark:border-white/12 dark:bg-white/[0.05] dark:text-white/75 dark:hover:text-white'
                        }`}
                      >
                        {t.trailYesterday}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setSelectedKey(todayKey)}
                      className={`tactile-btn-sm rounded-lg border px-2 py-1 text-[10px] font-medium cursor-pointer ${
                        activePoint.key === todayKey
                          ? 'border-[#B45309]/45 bg-[#FEF3C7] text-[#92400E] dark:border-[#fde047]/55 dark:bg-[#fde047]/15 dark:text-[#fef08a]'
                          : 'border-[#1A1715]/12 bg-[#FFFDF9] text-[#625B54] hover:text-[#1A1715] dark:border-white/12 dark:bg-white/[0.05] dark:text-white/75 dark:hover:text-white'
                      }`}
                    >
                      {t.trailToday}
                    </button>
                    <button
                      type="button"
                      disabled={!nextDay}
                      onClick={() => nextDay && setSelectedKey(nextDay.key)}
                      aria-label={t.trailNextDayAria}
                      className="tactile-btn-sm inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#1A1715]/12 bg-[#FFFDF9] text-[#625B54] hover:text-[#1A1715] disabled:opacity-35 dark:border-white/12 dark:bg-white/[0.05] dark:text-white/75 dark:hover:text-white cursor-pointer"
                    >
                      {isRtl ? (
                        <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                {dayCards.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[#1A1715]/15 bg-[#FFFDF9]/65 px-4 py-5 text-center dark:border-white/12 dark:bg-black/30">
                    <p className="text-xs font-medium text-[#1A1715] dark:text-white/85">
                      {activePoint.reviewed > 0
                        ? t.trailEmptyNoWordsTracked(activePoint.reviewed)
                        : t.trailEmptyTitle}
                    </p>
                    {activePoint.reviewed === 0 && (
                      <p className="mt-1 text-[11px] text-[#8A8177] dark:text-white/55">
                        {t.trailEmptySub}
                      </p>
                    )}
                  </div>
                ) : (
                  <>
                    {/* Filter Chips + Quick Review CTA */}
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap gap-1.5">
                        {(
                          [
                            ['all', t.trailFilterAll],
                            ['new', t.trailFilterNew],
                            ['reviewed', t.trailFilterReviewed],
                            ['mastered', t.trailFilterMastered],
                            ['hard', t.trailFilterHard],
                          ] as Array<[TrailFilterMode, string]>
                        ).map(([mode, label]) => {
                          if (mode !== 'all' && counts[mode] === 0) return null;
                          const isActive = trailFilter === mode;
                          return (
                            <button
                              key={mode}
                              type="button"
                              onClick={() => setTrailFilter(mode)}
                              className={`tactile-btn-sm inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-medium cursor-pointer ${
                                isActive
                                  ? 'border-[#B45309]/50 bg-[#FEF3C7] text-[#92400E] dark:border-[#fde047]/60 dark:bg-[#fde047]/15 dark:text-[#fef08a]'
                                  : 'border-[#1A1715]/12 bg-[#FFFDF9] text-[#625B54] hover:text-[#1A1715] dark:border-white/12 dark:bg-white/[0.04] dark:text-white/75 dark:hover:text-white'
                              }`}
                            >
                              <span>{label}</span>
                              <span className="font-mono-nums opacity-75">{counts[mode]}</span>
                            </button>
                          );
                        })}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          disabled={filteredTrailCards.length === 0}
                          onClick={() => setShowAiPack((prev) => !prev)}
                          className={`tactile-btn-sm inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-[11px] font-medium transition-colors disabled:opacity-40 cursor-pointer ${
                            showAiPack
                              ? 'border-[#B45309]/45 bg-[#FEF3C7]/85 text-[#92400E] dark:border-[#fde047]/45 dark:bg-[#fde047]/15 dark:text-[#fef08a]'
                              : 'border-[#1A1715]/12 bg-[#FFFDF9] text-[#1A1715]/85 hover:border-[#B45309]/35 dark:border-white/12 dark:bg-white/[0.06] dark:text-white/85 dark:hover:border-white/25'
                          }`}
                        >
                          <Sparkles className="h-3 w-3" aria-hidden="true" />
                          <span>{t.aiPackBtn}</span>
                        </button>

                        <button
                          type="button"
                          disabled={filteredTrailCards.length === 0}
                          onClick={() => {
                            if (audioLoopState.active) {
                              stopAudioLoop();
                            } else {
                              startAudioLoop(filteredTrailCards);
                            }
                          }}
                          className={`tactile-btn-sm inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-[11px] font-medium transition-colors disabled:opacity-40 cursor-pointer ${
                            audioLoopState.active
                              ? 'border-[#B45309]/45 bg-[#FEF3C7]/85 text-[#92400E] dark:border-[#fde047]/45 dark:bg-[#fde047]/15 dark:text-[#fef08a]'
                              : 'border-[#1A1715]/12 bg-[#FFFDF9] text-[#1A1715]/85 hover:border-[#B45309]/35 dark:border-white/12 dark:bg-white/[0.06] dark:text-white/85 dark:hover:border-white/25'
                          }`}
                        >
                          <Headphones className="h-3 w-3" aria-hidden="true" />
                          <span className="font-mono-nums">
                            {t.listenLoopBtn(filteredTrailCards.length)}
                          </span>
                        </button>

                        <button
                          type="button"
                          disabled={filteredTrailCards.length === 0}
                          onClick={() =>
                            onStartDayReview(
                              activePoint.fullLabel,
                              filteredTrailCards.map((c) => c.id)
                            )
                          }
                          className="tactile-btn inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#F59E0B] to-[#D97706] px-3 py-1.5 text-[11px] font-bold text-[#FFFDF9] hover:brightness-105 disabled:opacity-40 cursor-pointer dark:from-[#fef08a] dark:to-[#f59e0b] dark:text-black"
                        >
                          <Play className="h-3 w-3" aria-hidden="true" />
                          <span>{t.trailQuickReviewBtn(filteredTrailCards.length)}</span>
                        </button>
                      </div>
                    </div>

                    {/* Expandable AI Study Pack Drawer */}
                    {showAiPack && filteredTrailCards.length > 0 && (() => {
                      const fullPrompt = buildFullAiPrompt(
                        aiPackTemplate,
                        filteredTrailCards,
                        activePoint.fullLabel,
                        lang
                      );
                      const wordListMd = buildWordListMarkdown(
                        filteredTrailCards,
                        activePoint.fullLabel
                      );

                      const tplLabels: Record<AiPackTemplateId, string> = {
                        story: t.aiPackTplStory,
                        game: t.aiPackTplGame,
                        visual: t.aiPackTplVisual,
                        production: t.aiPackTplProduction,
                        dialogue: t.aiPackTplDialogue,
                      };

                      const handleCopyAiPack = async () => {
                        let ok = false;
                        try {
                          if (navigator.clipboard?.writeText) {
                            await navigator.clipboard.writeText(fullPrompt);
                            ok = true;
                          }
                        } catch {
                          ok = false;
                        }
                        if (!ok && typeof document !== 'undefined') {
                          try {
                            const ta = document.createElement('textarea');
                            ta.value = fullPrompt;
                            ta.setAttribute('readonly', '');
                            ta.style.position = 'fixed';
                            ta.style.opacity = '0';
                            document.body.appendChild(ta);
                            ta.select();
                            ok = document.execCommand('copy');
                            document.body.removeChild(ta);
                          } catch {
                            ok = false;
                          }
                        }
                        if (ok) {
                          setAiPackCopied(true);
                          if (copyTimerRef.current !== null) {
                            window.clearTimeout(copyTimerRef.current);
                          }
                          copyTimerRef.current = window.setTimeout(() => {
                            setAiPackCopied(false);
                            copyTimerRef.current = null;
                          }, 2200);
                        }
                      };

                      return (
                        <div className="liquid-glass mb-3 rounded-xl border border-[#B45309]/25 p-3 dark:border-[#fde047]/25">
                          <div className="mb-2 flex items-start justify-between gap-2">
                            <div>
                              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1A1715] dark:text-white">
                                <Sparkles className="h-3.5 w-3.5 text-[#B45309] dark:text-[#fde047]" aria-hidden="true" />
                                <span>{t.aiPackTitle}</span>
                              </div>
                              <p className="mt-0.5 text-[10.5px] text-[#625B54] dark:text-white/65">
                                {t.aiPackSubtitle}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setShowAiPack(false)}
                              aria-label={t.closeCard}
                              className="tactile-btn-sm inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[#625B54] hover:bg-[#1A1715]/10 hover:text-[#1A1715] dark:text-white/60 dark:hover:bg-white/10 dark:hover:text-white cursor-pointer"
                            >
                              <X className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>

                          {/* 5 Template Pills */}
                          <div className="mb-2.5 flex flex-wrap gap-1.5">
                            {AI_STUDY_PACK_TEMPLATES.map((tpl) => {
                              const activeTpl = aiPackTemplate === tpl.id;
                              return (
                                <button
                                  key={tpl.id}
                                  type="button"
                                  onClick={() => {
                                    setAiPackTemplate(tpl.id);
                                    setAiPackCopied(false);
                                  }}
                                  className={`tactile-btn-sm rounded-full border px-2.5 py-1 text-[10.5px] font-medium transition-colors cursor-pointer ${
                                    activeTpl
                                      ? 'border-[#B45309]/55 bg-[#FEF3C7] text-[#92400E] font-semibold dark:border-[#fde047]/60 dark:bg-[#fde047]/20 dark:text-[#fef08a]'
                                      : 'border-[#1A1715]/12 bg-[#FFFDF9]/80 text-[#625B54] hover:text-[#1A1715] dark:border-white/12 dark:bg-white/[0.05] dark:text-white/75 dark:hover:text-white'
                                  }`}
                                >
                                  {tplLabels[tpl.id]}
                                </button>
                              );
                            })}
                          </div>

                          {/* Prompt Preview Toggle & Box */}
                          <div className="mb-2.5">
                            <button
                              type="button"
                              onClick={() => setAiPackPreviewOpen((prev) => !prev)}
                              className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[#B45309] hover:underline dark:text-[#fde047] cursor-pointer"
                            >
                              {aiPackPreviewOpen ? (
                                <ChevronUp className="h-3 w-3" aria-hidden="true" />
                              ) : (
                                <ChevronDown className="h-3 w-3" aria-hidden="true" />
                              )}
                              <span>
                                {aiPackPreviewOpen ? t.aiPackPreviewHide : t.aiPackPreviewShow}
                              </span>
                            </button>
                            {aiPackPreviewOpen && (
                              <pre
                                dir="auto"
                                className="mt-1.5 max-h-44 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-[#1A1715]/10 bg-[#FFFDF9]/90 p-2.5 font-sans text-[10.5px] leading-relaxed text-[#1A1715]/85 dark:border-white/10 dark:bg-black/50 dark:text-white/80"
                              >
                                {fullPrompt}
                              </pre>
                            )}
                          </div>

                          {/* Copy + File Download Actions */}
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void handleCopyAiPack()}
                              className="tactile-btn-sm inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#F59E0B] to-[#D97706] px-3 py-1.5 text-[11px] font-bold text-[#FFFDF9] hover:brightness-105 cursor-pointer dark:from-[#fef08a] dark:to-[#f59e0b] dark:text-black"
                            >
                              {aiPackCopied ? (
                                <Check className="h-3 w-3" aria-hidden="true" />
                              ) : (
                                <Copy className="h-3 w-3" aria-hidden="true" />
                              )}
                              <span>{aiPackCopied ? t.aiPackCopied : t.aiPackCopyBtn}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void downloadWordListFile(wordListMd, activePoint.fullLabel, 'md')
                              }
                              className="tactile-btn-sm inline-flex items-center gap-1.5 rounded-full border border-[#1A1715]/12 bg-[#FFFDF9] px-2.5 py-1.5 text-[10.5px] font-medium text-[#1A1715] hover:border-[#B45309]/40 dark:border-white/12 dark:bg-white/[0.06] dark:text-white/85 dark:hover:border-white/25 cursor-pointer"
                            >
                              <Download className="h-3 w-3" aria-hidden="true" />
                              <span>{t.aiPackDownloadMd}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void downloadWordListFile(wordListMd, activePoint.fullLabel, 'txt')
                              }
                              className="tactile-btn-sm inline-flex items-center gap-1.5 rounded-full border border-[#1A1715]/12 bg-[#FFFDF9] px-2.5 py-1.5 text-[10.5px] font-medium text-[#1A1715] hover:border-[#B45309]/40 dark:border-white/12 dark:bg-white/[0.06] dark:text-white/85 dark:hover:border-white/25 cursor-pointer"
                            >
                              <Download className="h-3 w-3" aria-hidden="true" />
                              <span>{t.aiPackDownloadTxt}</span>
                            </button>
                          </div>
                        </div>
                      );
                    })()}

                    {/* Nightly Hands-Free Audio Loop Mini-Bar */}
                    {audioLoopState.active && (
                      <div className="liquid-glass mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#B45309]/35 px-3 py-2 dark:border-[#fde047]/35">
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${
                              audioLoopState.paused
                                ? 'bg-[#8A8177] dark:bg-white/40'
                                : 'animate-pulse bg-[#D97706] dark:bg-[#fde047]'
                            }`}
                          />
                          <span
                            dir="ltr"
                            className="truncate font-mono-nums text-[11px] font-semibold text-[#1A1715] dark:text-white"
                          >
                            {t.listenLoopProgress(
                              audioLoopState.index + 1,
                              audioLoopState.total,
                              audioLoopState.word
                            )}
                          </span>
                          {audioLoopState.phase === 'pausing' && !audioLoopState.paused && (
                            <span className="hidden text-[10px] text-[#B45309] sm:inline dark:text-[#fde047]/80">
                              · {t.listenLoopRecallHint}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={togglePauseAudioLoop}
                            className="tactile-btn-sm inline-flex items-center gap-1 rounded-full border border-[#1A1715]/12 bg-[#FFFDF9] px-2.5 py-1 text-[10.5px] font-medium text-[#1A1715] hover:border-[#B45309]/40 dark:border-white/12 dark:bg-white/[0.08] dark:text-white/90 cursor-pointer"
                          >
                            {audioLoopState.paused ? (
                              <Play className="h-3 w-3" aria-hidden="true" />
                            ) : (
                              <Pause className="h-3 w-3" aria-hidden="true" />
                            )}
                            <span>
                              {audioLoopState.paused ? t.listenLoopResume : t.listenLoopPause}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={nextAudioLoopWord}
                            aria-label={t.listenLoopNext}
                            title={t.listenLoopNext}
                            className="tactile-btn-sm inline-flex h-7 w-7 items-center justify-center rounded-full border border-[#1A1715]/12 bg-[#FFFDF9] text-[#1A1715] hover:border-[#B45309]/40 dark:border-white/12 dark:bg-white/[0.08] dark:text-white/90 cursor-pointer"
                          >
                            <SkipForward className="h-3 w-3" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={stopAudioLoop}
                            aria-label={t.listenLoopStop}
                            title={t.listenLoopStop}
                            className="tactile-btn-sm inline-flex h-7 w-7 items-center justify-center rounded-full border border-rose-500/25 bg-rose-500/10 text-rose-700 hover:bg-rose-500/20 dark:border-rose-400/25 dark:bg-rose-400/15 dark:text-rose-300 cursor-pointer"
                          >
                            <Square className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Compact Word Cards Grid */}
                    <div className="grid max-h-[290px] grid-cols-1 gap-2 overflow-y-auto pe-0.5 sm:grid-cols-2">
                      {filteredTrailCards.map((card) => {
                        const kind = classifyTrailCard(card);
                        const meta = statusMeta(kind);
                        const cleanPhon = sanitizePhonetic(card.phonetic);
                        const isExpanded = expandedTrailCardId === card.id;
                        const isLoopHighlighted =
                          audioLoopState.active && audioLoopState.cardId === card.id;
                        const youglishUrl = `https://youglish.com/pronounce/${encodeURIComponent(
                          card.word.trim()
                        )}/english/${accent === 'UK' ? 'uk' : 'us'}`;

                        return (
                          <div
                            key={card.id}
                            ref={(el) => {
                              if (el) {
                                trailCardElsRef.current.set(card.id, el);
                              } else {
                                trailCardElsRef.current.delete(card.id);
                              }
                            }}
                            className={`rounded-xl border p-2.5 transition-colors ${
                              isLoopHighlighted
                                ? 'border-[#D97706] bg-[#FEF3C7]/45 ring-2 ring-[#D97706]/25 dark:border-[#fde047] dark:bg-[#fde047]/10 dark:ring-[#fde047]/25'
                                : 'border-[#1A1715]/10 bg-[#FFFDF9] hover:border-[#B45309]/35 dark:border-white/10 dark:bg-black/45 dark:hover:border-[#fde047]/35'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`h-2 w-2 shrink-0 rounded-full ${meta.dot}`}
                                    title={meta.label}
                                    aria-label={meta.label}
                                  />
                                  <span
                                    dir="ltr"
                                    className="truncate text-xs font-bold text-[#1A1715] dark:text-white"
                                  >
                                    {card.word}
                                  </span>
                                  {cleanPhon && (
                                    <span
                                      dir="ltr"
                                      className="font-phonetic text-[10px] text-[#B45309] dark:text-[#fde047]/85"
                                    >
                                      {cleanPhon}
                                    </span>
                                  )}
                                </div>
                                <div className="mt-1">
                                  <MeaningDisplay
                                    meaning={card.meaning}
                                    variant="library"
                                    className="text-[11px] text-[#625B54] dark:text-white/80"
                                  />
                                </div>
                                {card.category && (
                                  <span className="mt-1.5 inline-block rounded-md bg-[#F1ECE1] px-1.5 py-0.5 text-[9.5px] font-medium text-[#625B54] dark:bg-white/[0.06] dark:text-white/65">
                                    {formatCategoryName(card.category, lang)}
                                  </span>
                                )}
                              </div>

                              <div className="flex shrink-0 items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    speakWord(card.word, {
                                      accent: accent === 'UK' ? 'uk' : 'us',
                                      rate: speechRate,
                                      voiceGender,
                                    })
                                  }
                                  aria-label={t.pronounceAria}
                                  className="tactile-btn-sm inline-flex h-7 w-7 items-center justify-center rounded-full border border-[#1A1715]/12 bg-[#F1ECE1]/70 text-[#1A1715]/80 hover:bg-[#E7DFCE] dark:border-white/12 dark:bg-white/[0.06] dark:text-white/80 dark:hover:bg-white/[0.14] cursor-pointer"
                                >
                                  <Volume2 className="h-3 w-3" aria-hidden="true" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedTrailCardId((prev) =>
                                      prev === card.id ? null : card.id
                                    )
                                  }
                                  aria-label={isExpanded ? t.trailShowLess : t.trailShowMore}
                                  aria-expanded={isExpanded}
                                  className="tactile-btn-sm inline-flex h-7 w-7 items-center justify-center rounded-full border border-[#1A1715]/12 bg-[#F1ECE1]/70 text-[#625B54] hover:text-[#1A1715] dark:border-white/12 dark:bg-white/[0.06] dark:text-white/65 dark:hover:text-white cursor-pointer"
                                >
                                  {isExpanded ? (
                                    <ChevronUp className="h-3 w-3" aria-hidden="true" />
                                  ) : (
                                    <ChevronDown className="h-3 w-3" aria-hidden="true" />
                                  )}
                                </button>
                              </div>
                            </div>

                            {isExpanded && (
                              <div className="mt-2 space-y-1.5 border-t border-[#1A1715]/8 pt-2 text-[10.5px] dark:border-white/10">
                                {card.example && (
                                  <p dir="auto" className="italic text-[#625B54] dark:text-white/75">
                                    {card.example}
                                  </p>
                                )}
                                {card.synonyms && card.synonyms.length > 0 && (
                                  <p dir="ltr" className="text-emerald-700 dark:text-emerald-300">
                                    ≈ {card.synonyms.slice(0, 6).join(', ')}
                                  </p>
                                )}
                                {card.antonyms && card.antonyms.length > 0 && (
                                  <p dir="ltr" className="text-[#0369A1] dark:text-sky-300">
                                    ≠ {card.antonyms.slice(0, 5).join(', ')}
                                  </p>
                                )}
                                {card.mnemonic?.trim() && (
                                  <p
                                    dir="auto"
                                    className="inline-flex items-start gap-1 rounded-md border border-[#B45309]/25 bg-[#FEF3C7]/60 px-1.5 py-1 text-[#92400E] dark:border-[#fde047]/25 dark:bg-[#fde047]/10 dark:text-[#fef08a]"
                                  >
                                    <Lightbulb className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                                    <span>{card.mnemonic.trim()}</span>
                                  </p>
                                )}
                                {card.notes && (
                                  <p dir="auto" className="text-[#8A8177] dark:text-white/60">
                                    {card.notes}
                                  </p>
                                )}
                                <div className="pt-0.5">
                                  <a
                                    href={youglishUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={(e) => e.stopPropagation()}
                                    title={t.youglishTooltip}
                                    aria-label={t.youglishTooltip}
                                    className="tactile-btn-sm inline-flex items-center gap-1 rounded-full border border-[#1A1715]/12 bg-[#F1ECE1]/70 px-2 py-0.5 text-[10px] font-medium text-[#625B54] hover:border-[#B45309]/35 hover:text-[#B45309] dark:border-white/12 dark:bg-white/[0.06] dark:text-white/70 dark:hover:border-[#fde047]/35 dark:hover:text-[#fde047]"
                                  >
                                    <PlayCircle className="h-3 w-3" aria-hidden="true" />
                                    <span>{t.youglishShort}</span>
                                  </a>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            );
          })()}
        </>
      )}

      {/* ================= TAB 2: BY CATEGORY ================= */}
      {viewMode === 'category' && (
        <div className="space-y-4">
          {categoryRows.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#1A1715]/15 bg-[#F1ECE1]/45 px-4 py-8 text-center dark:border-white/15 dark:bg-white/[0.02]">
              <FolderKanban className="mb-2 h-6 w-6 text-[#B45309] dark:text-[#fde047]" aria-hidden="true" />
              <p className="text-xs font-semibold text-[#1A1715] dark:text-white">
                {t.catEmptyTitle}
              </p>
              <p className="mt-1 max-w-sm text-[11px] text-[#625B54] dark:text-white/60">
                {t.catEmptySub}
              </p>
            </div>
          ) : (
            <>
              {/* Compact Top 3 Insights Strip */}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <div className="rounded-xl border border-[#1A1715]/10 bg-[#F1ECE1]/70 px-3 py-2.5 dark:border-white/10 dark:bg-white/[0.03]">
                  <div className="flex items-center gap-1.5 text-[10px] text-[#625B54] dark:text-white/55">
                    <BarChart3 className="h-3 w-3 text-[#B45309] dark:text-[#fde047]" aria-hidden="true" />
                    <span>{t.catInsightsTracked}</span>
                  </div>
                  <div className="mt-1 font-mono-nums text-base font-bold text-[#1A1715] dark:text-white">
                    {categoryInsights.trackedCount}
                  </div>
                </div>

                <div className="rounded-xl border border-[#1A1715]/10 bg-[#F1ECE1]/70 px-3 py-2.5 dark:border-white/10 dark:bg-white/[0.03]">
                  <div className="flex items-center gap-1.5 text-[10px] text-[#625B54] dark:text-white/55">
                    <Trophy className="h-3 w-3 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                    <span>{t.catInsightsStrongest}</span>
                  </div>
                  <div className="mt-1 flex items-baseline justify-between gap-2">
                    <span className="truncate text-xs font-semibold text-[#1A1715] dark:text-white">
                      {categoryInsights.strongest ? categoryInsights.strongest.label : '—'}
                    </span>
                    {categoryInsights.strongest && (
                      <span className="shrink-0 font-mono-nums text-xs font-bold text-emerald-700 dark:text-emerald-300">
                        {categoryInsights.strongest.masteryPct}%
                      </span>
                    )}
                  </div>
                </div>

                <div className="rounded-xl border border-[#1A1715]/10 bg-[#F1ECE1]/70 px-3 py-2.5 dark:border-white/10 dark:bg-white/[0.03]">
                  <div className="flex items-center gap-1.5 text-[10px] text-[#625B54] dark:text-white/55">
                    <Target className="h-3 w-3 text-[#0369A1] dark:text-sky-400" aria-hidden="true" />
                    <span>{t.catInsightsNeedsFocus}</span>
                  </div>
                  <div className="mt-1 flex items-baseline justify-between gap-2">
                    <span className="truncate text-xs font-semibold text-[#1A1715] dark:text-white">
                      {categoryInsights.needsFocus ? categoryInsights.needsFocus.label : '—'}
                    </span>
                    {categoryInsights.needsFocus && (
                      <span className="shrink-0 font-mono-nums text-xs font-bold text-[#0369A1] dark:text-sky-300">
                        {categoryInsights.needsFocus.dueNow > 0
                          ? t.catStatDue(categoryInsights.needsFocus.dueNow)
                          : `${categoryInsights.needsFocus.masteryPct}%`}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Sort Controls */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="progress-category-sort"
                  className="text-[11px] font-medium text-[#625B54] dark:text-white/60"
                >
                  {t.catSortLabel}
                </label>
                <CardoraWheelSelect<CategorySortMode>
                  id="progress-category-sort"
                  lang={lang}
                  size="sm"
                  value={categorySort}
                  onChange={setCategorySort}
                  ariaLabel={t.catSortLabel}
                  className="w-[196px] sm:w-[216px]"
                  options={[
                    { value: 'custom', label: t.catSortCustom },
                    { value: 'most_words', label: t.catSortMostWords },
                    { value: 'lowest_mastery', label: t.catSortLowestMastery },
                    { value: 'highest_mastery', label: t.catSortHighestMastery },
                    { value: 'most_due', label: t.catSortMostDue },
                  ]}
                />
              </div>

              {/* Scrollable Category Rows */}
              <div
                className={`space-y-2.5 ${
                  sortedCategoryRows.length > 6 ? 'max-h-[420px] overflow-y-auto pe-1' : ''
                }`}
              >
                {sortedCategoryRows.map((row) => {
                  const masteredWidth = row.total > 0 ? (row.mastered / row.total) * 100 : 0;
                  const learningWidth = row.total > 0 ? (row.learning / row.total) * 100 : 0;

                  return (
                    <div
                      key={row.key}
                      className="rounded-xl border border-[#1A1715]/10 bg-[#F1ECE1]/55 p-3 transition-colors hover:border-[#B45309]/30 hover:bg-[#F1ECE1]/85 dark:border-white/10 dark:bg-white/[0.025] dark:hover:border-[#fde047]/30 dark:hover:bg-white/[0.045]"
                    >
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        {/* Clickable row body opens By Word Level pre-filtered to this category */}
                        <button
                          type="button"
                          onClick={() => openLevelsForCategory(row.key)}
                          className="group min-w-0 flex-1 text-start cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] dark:focus-visible:ring-[#facc15] rounded-lg"
                        >
                          <div className="mb-1.5 flex items-baseline justify-between gap-2">
                            <div className="flex min-w-0 items-baseline gap-2">
                              <span className="truncate text-xs font-semibold text-[#1A1715] group-hover:text-[#B45309] dark:text-white dark:group-hover:text-[#fef08a] transition-colors">
                                {row.label}
                              </span>
                              <span className="shrink-0 font-mono-nums text-[11px] text-[#625B54] dark:text-white/55">
                                {t.catWordsCount(row.total)}
                              </span>
                            </div>
                            <span className="shrink-0 font-mono-nums text-sm font-bold text-[#1A1715] dark:text-white">
                              {row.masteryPct}%
                            </span>
                          </div>

                          {/* Multi-segment Horizontal Progress Bar */}
                          <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-[#1A1715]/10 dark:bg-white/10">
                            {masteredWidth > 0 && (
                              <div
                                style={{ width: `${masteredWidth}%` }}
                                className="h-full bg-gradient-to-r from-[#B45309] to-[#059669] dark:from-[#facc15] dark:to-[#10b981] transition-all duration-500"
                              />
                            )}
                            {learningWidth > 0 && (
                              <div
                                style={{ width: `${learningWidth}%` }}
                                className="h-full bg-[#0369A1] dark:bg-[#38bdf8] transition-all duration-500"
                              />
                            )}
                          </div>

                          {/* Quiet typographic stat summary */}
                          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono-nums text-[10px] text-[#625B54] dark:text-white/65">
                            <span className="text-[#92400E] dark:text-emerald-300">
                              {t.catLegendMastered} {row.mastered}
                            </span>
                            <span aria-hidden="true" className="text-[#1A1715]/25 dark:text-white/25">
                              ·
                            </span>
                            <span className="text-[#0369A1] dark:text-sky-300">
                              {t.catLegendLearning} {row.learning}
                            </span>
                            <span aria-hidden="true" className="text-[#1A1715]/25 dark:text-white/25">
                              ·
                            </span>
                            <span>
                              {t.catLegendNew} {row.newCount}
                            </span>
                            {row.dueNow > 0 && (
                              <>
                                <span aria-hidden="true" className="text-[#1A1715]/25 dark:text-white/25">
                                  ·
                                </span>
                                <span className="font-semibold text-[#B45309] dark:text-[#fde047]">
                                  {t.catStatDue(row.dueNow)}
                                </span>
                              </>
                            )}
                            {row.hardCount > 0 && (
                              <>
                                <span aria-hidden="true" className="text-[#1A1715]/25 dark:text-white/25">
                                  ·
                                </span>
                                <span className="font-semibold text-[#C2410C] dark:text-amber-300">
                                  {t.catStatHard(row.hardCount)}
                                </span>
                              </>
                            )}
                          </div>
                        </button>

                        {/* Action Buttons: Levels drill-down + 1-click Study jump */}
                        <div className="flex shrink-0 items-center justify-end gap-1.5 sm:ms-3">
                          <button
                            type="button"
                            onClick={() => openLevelsForCategory(row.key)}
                            className="tactile-btn-sm inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[#1A1715]/12 bg-[#FFFDF9] px-2.5 py-1 text-[11px] font-medium text-[#1A1715] hover:bg-[#E7DFCE] dark:border-white/15 dark:bg-white/[0.04] dark:text-white/85 dark:hover:bg-white/[0.1] cursor-pointer whitespace-nowrap"
                          >
                            <span>{t.catActionLevels}</span>
                            {isRtl ? (
                              <ChevronLeft className="h-3 w-3 opacity-70" aria-hidden="true" />
                            ) : (
                              <ArrowRight className="h-3 w-3 opacity-70" aria-hidden="true" />
                            )}
                          </button>

                          <button
                            type="button"
                            disabled={row.total === 0}
                            onClick={() => onStudyCategory(row.key)}
                            className="tactile-btn-sm inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-[#D97706] px-2.5 py-1 text-[11px] font-bold text-[#FFFDF9] hover:brightness-105 disabled:opacity-40 dark:bg-[#facc15] dark:text-black cursor-pointer whitespace-nowrap"
                          >
                            <Play className="h-3 w-3 fill-current" aria-hidden="true" />
                            <span>{t.catActionStudy}</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Compact Matching Bar Legend */}
              <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 pt-1 text-[10px] text-[#625B54] dark:text-white/65">
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="h-2 w-2 rounded-sm bg-gradient-to-r from-[#B45309] to-[#059669] dark:from-[#facc15] dark:to-[#10b981]"
                    aria-hidden="true"
                  />
                  <span>{t.catLegendMastered}</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-sm bg-[#0369A1] dark:bg-[#38bdf8]" aria-hidden="true" />
                  <span>{t.catLegendLearning}</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-sm bg-[#1A1715]/15 dark:bg-white/20" aria-hidden="true" />
                  <span>{t.catLegendNew}</span>
                </span>
              </div>
            </>
          )}
        </div>
      )}

      {/* ================= TAB 3: BY WORD LEVEL (WITH CATEGORY FILTER) ================= */}
      {viewMode === 'levels' && (
        <div className="space-y-4">
          {/* Category Filter Header */}
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <label
                htmlFor="progress-level-category-filter"
                className="text-[11px] font-medium text-[#625B54] dark:text-white/65 whitespace-nowrap"
              >
                {t.levelFilterLabel}:
              </label>
              <CardoraWheelSelect
                id="progress-level-category-filter"
                lang={lang}
                size="sm"
                value={levelCategoryFilter}
                onChange={setLevelCategoryFilter}
                ariaLabel={t.levelFilterLabel}
                className="w-[196px] sm:w-[216px]"
                options={[
                  { value: '__all__', label: t.levelFilterAll },
                  ...categories.map((cat) => ({
                    value: cat,
                    label: formatCategoryName(cat, lang),
                  })),
                  ...(hasUncategorized ? [{ value: '__nocat__', label: t.noCategory }] : []),
                ]}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-end">
              <span className="font-mono-nums text-[11px] font-semibold text-[#1A1715] dark:text-white/90">
                {t.levelSummaryMastery(
                  levelStats.masteredCount,
                  levelStats.total,
                  levelStats.masteryPct
                )}
              </span>

              {levelCategoryFilter !== '__all__' && levelStats.total > 0 && (
                <button
                  type="button"
                  onClick={() => onStudyCategory(levelCategoryFilter)}
                  className="tactile-btn-sm inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-[#D97706] px-2.5 py-1 text-[11px] font-bold text-[#FFFDF9] hover:brightness-105 dark:bg-[#facc15] dark:text-black cursor-pointer whitespace-nowrap"
                >
                  <Play className="h-3 w-3 fill-current" aria-hidden="true" />
                  <span>{t.levelStudySelected}</span>
                </button>
              )}
            </div>
          </div>

          {levelStats.total === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#1A1715]/15 bg-[#F1ECE1]/45 px-4 py-8 text-center text-xs text-[#625B54] dark:border-white/15 dark:bg-white/[0.02] dark:text-white/60">
              {t.levelEmptySub}
            </div>
          ) : (
            <div className="space-y-3">
              {/* 5 Mastery / SRS Stage Bars */}
              <div className="space-y-2.5 rounded-2xl border border-[#1A1715]/10 bg-[#F1ECE1]/50 p-3.5 dark:border-white/10 dark:bg-white/[0.025]">
                {levelStats.stages.map((stage) => (
                  <div key={stage.key} className="space-y-1">
                    <div className="flex items-baseline justify-between gap-2 text-[11px]">
                      <span className="font-medium text-[#1A1715] dark:text-white/90">
                        {stage.label}
                      </span>
                      <span className={`font-mono-nums font-bold ${stage.valueClass}`}>
                        {stage.count}{' '}
                        <span className="font-medium text-[#8A8177] dark:text-white/50">
                          ({stage.pct}%)
                        </span>
                      </span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#1A1715]/10 dark:bg-white/10">
                      {stage.count > 0 && (
                        <div
                          style={{ width: `${Math.max(2, (stage.count / levelStats.total) * 100)}%` }}
                          className={`h-full rounded-full transition-all duration-500 ${stage.barClass}`}
                        />
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* Separate Hardest / Lapses Focus Row */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#C2410C]/25 bg-[#FEF3C7]/60 px-3.5 py-2.5 dark:border-amber-400/25 dark:bg-amber-500/[0.08]">
                <div className="flex items-start gap-2">
                  <Flame
                    className="mt-0.5 h-4 w-4 shrink-0 text-[#C2410C] dark:text-amber-400"
                    aria-hidden="true"
                  />
                  <div>
                    <div className="text-xs font-semibold text-[#92400E] dark:text-amber-200">
                      {t.levelStageHardest}
                    </div>
                    <div className="text-[10px] text-[#625B54] dark:text-white/60">
                      {t.levelStageHardestHint}
                    </div>
                  </div>
                </div>
                <span className="font-mono-nums text-sm font-bold text-[#C2410C] dark:text-amber-300">
                  {levelStats.hardestCount}{' '}
                  <span className="text-[11px] font-medium opacity-80">
                    ({levelStats.hardestPct}%)
                  </span>
                </span>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
});
