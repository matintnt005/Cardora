import { memo, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  CalendarDays,
  ChevronLeft,
  Flame,
  FolderKanban,
  Layers,
  Play,
  Target,
  Trophy,
} from 'lucide-react';
import type { Lang, VocabCard } from '../types/vocab';
import { formatCategoryName, translations } from '../lib/i18n';
import { toLocalDateKey, type DailyStudyRecord } from '../lib/speechAndUtils';
import { CardoraWheelSelect } from './CardoraWheelSelect';

interface ProgressChartProps {
  lang: Lang;
  cards: VocabCard[];
  categories: string[];
  dailyHistory: Record<string, DailyStudyRecord>;
  newCardsPerDay: number;
  onStudyCategory: (cat: string) => void;
}

type ProgressViewMode = 'daily' | 'category' | 'levels';
type CategorySortMode = 'most_words' | 'lowest_mastery' | 'highest_mastery' | 'most_due';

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
  cards,
  categories,
  dailyHistory,
  newCardsPerDay,
  onStudyCategory,
}: ProgressChartProps) {
  const t = translations[lang];
  const isRtl = lang === 'fa';
  const [viewMode, setViewMode] = useState<ProgressViewMode>('daily');
  const [range, setRange] = useState<7 | 30>(7);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [categorySort, setCategorySort] = useState<CategorySortMode>('most_words');
  const [levelCategoryFilter, setLevelCategoryFilter] = useState<string>('__all__');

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
  }, [categoryRows, categorySort]);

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

              <line
                x1={padL}
                x2={svgW - padR}
                y1={goalY}
                y2={goalY}
                className="stroke-[#B45309]/55 dark:stroke-[#fde047]/50"
                strokeWidth="1"
                strokeDasharray="4 4"
              />
              <text
                x={svgW - padR}
                y={Math.max(11, goalY - 4)}
                textAnchor="end"
                fontSize="9"
                fontWeight="600"
                className="font-mono-nums fill-[#B45309] dark:fill-[#fef08a]"
              >
                {t.goalLineLabel(newCardsPerDay)}
              </text>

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
                          ? 'fill-[#1A1715]/[0.045] dark:fill-white/[0.045]'
                          : 'fill-transparent'
                      }
                      rx="4"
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
