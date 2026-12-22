import { memo, useMemo, useState } from 'react';
import type { Lang } from '../types/vocab';
import { translations } from '../lib/i18n';
import { toLocalDateKey, type DailyStudyRecord } from '../lib/speechAndUtils';

interface ProgressChartProps {
  lang: Lang;
  dailyHistory: Record<string, DailyStudyRecord>;
  newCardsPerDay: number;
}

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
  dailyHistory,
  newCardsPerDay,
}: ProgressChartProps) {
  const t = translations[lang];
  const [range, setRange] = useState<7 | 30>(7);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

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

  // SVG layout coordinates (direction-independent LTR chart timeline)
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

  return (
    <div className="liquid-glass mb-5 rounded-2xl bg-[radial-gradient(120%_90%_at_15%_0%,rgba(217,119,6,0.08),transparent_55%),#FFFDF9] p-4 sm:p-5 dark:bg-[radial-gradient(120%_90%_at_15%_0%,rgba(250,204,21,0.07),transparent_55%),rgba(8,10,17,0.92)]">
      {/* Header + Range Toggle */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5">
        <h3 className="text-sm font-semibold text-[#1A1715] dark:text-white">{t.progressChartTitle}</h3>
        <div className="inline-flex rounded-xl border border-[#1A1715]/12 bg-[#1A1715]/[0.04] p-0.5 text-[11px] dark:border-white/15 dark:bg-white/[0.03]">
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
      </div>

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

          {/* Horizontal Grid Baselines */}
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

          {/* Dashed Daily New Goal Line */}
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

          {/* Stacked Day Bars */}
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
                {/* Invisible wide hit column for effortless mobile tapping */}
                <rect
                  x={padL + stepX * idx}
                  y={padT}
                  width={stepX}
                  height={plotH + padB}
                  className={isActive ? 'fill-[#1A1715]/[0.045] dark:fill-white/[0.045]' : 'fill-transparent'}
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

      {/* Interactive Tooltip / Detail Bar (works for both hover & tap) */}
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
              <span className="text-[#625B54] font-mono-nums dark:text-white/80">
                {t.kpiTotalReviewed}: <strong className="text-[#1A1715] dark:text-white">{activePoint.reviewed}</strong>
              </span>
              <span className="text-[#0369A1] font-mono-nums dark:text-sky-300">
                {t.legendScheduled}: <strong>{activePoint.scheduled}</strong>
              </span>
              <span className="text-[#B45309] font-mono-nums dark:text-[#fde047]">
                {t.legendNew}: <strong>{activePoint.newWords}</strong>
              </span>
              {activePoint.extraNew > 0 && (
                <span className="rounded-md bg-[#FEF3C7] px-1.5 py-0.5 font-mono-nums font-semibold text-[#92400E] dark:bg-[#fb923c]/20 dark:text-[#fef08a]">
                  {t.extraNewBadge(activePoint.extraNew)}
                </span>
              )}
              {activePoint.mastered > 0 && (
                <span className="text-emerald-700 font-mono-nums dark:text-emerald-300">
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
    </div>
  );
});
