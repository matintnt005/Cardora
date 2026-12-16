import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Plus,
  Settings2,
  Shuffle,
  Volume2,
  X,
} from 'lucide-react';
import { MASTERY_THRESHOLD, type Lang, type VocabCard } from '../types/vocab';
import { formatCategoryName, translations } from '../lib/i18n';
import { categoryHue, speakWord } from '../lib/speechAndUtils';
import { getYellowStageStyle } from './OrbitalStage';

interface StudyDockProps {
  lang: Lang;
  cards: VocabCard[];
  categories: string[];
  activeCategory: string;
  onSelectCategory: (cat: string) => void;
  onAddCategory: (name: string) => Promise<void>;
  onRemoveCategory: (name: string) => Promise<void>;
  orderedCards: VocabCard[];
  currentIndex: number;
  flipped: boolean;
  onToggleFlip: () => void;
  onPrev: () => void;
  onNext: () => void;
  onShuffle: () => void;
  onMarkReviewed: (card: VocabCard) => Promise<void>;
}

export function StudyDock({
  lang,
  cards,
  categories,
  activeCategory,
  onSelectCategory,
  onAddCategory,
  onRemoveCategory,
  orderedCards,
  currentIndex,
  flipped,
  onToggleFlip,
  onPrev,
  onNext,
  onShuffle,
  onMarkReviewed,
}: StudyDockProps) {
  const t = translations[lang];
  const isRtl = lang === 'fa';
  const [manageMode, setManageMode] = useState(false);
  const [addingCat, setAddingCat] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [graduating, setGraduating] = useState(false);
  const [busyMaster, setBusyMaster] = useState(false);
  const newCatInputRef = useRef<HTMLInputElement | null>(null);

  const activeAllCards = cards.filter((c) => !c.mastered);
  const uncatCount = activeAllCards.filter((c) => !c.category).length;
  const currentCard = orderedCards[currentIndex] || null;

  useEffect(() => {
    if (addingCat) {
      newCatInputRef.current?.focus();
    }
  }, [addingCat]);

  // Keyboard shortcuts when not typing in an input/textarea
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
      ) {
        return;
      }
      if (!orderedCards.length) return;
      if (e.code === 'Space') {
        e.preventDefault();
        onToggleFlip();
      } else if (e.key === 'ArrowRight') {
        if (isRtl) onPrev();
        else onNext();
      } else if (e.key === 'ArrowLeft') {
        if (isRtl) onNext();
        else onPrev();
      } else if (e.key.toLowerCase() === 'p' && currentCard) {
        speakWord(currentCard.word);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [orderedCards.length, onToggleFlip, onNext, onPrev, isRtl, currentCard]);

  const commitNewCategory = async () => {
    const trimmed = newCatName.trim();
    setAddingCat(false);
    setNewCatName('');
    if (trimmed && !categories.includes(trimmed)) {
      await onAddCategory(trimmed);
    }
  };

  const handleMarkReviewedClick = async () => {
    if (!currentCard || busyMaster) return;
    const willMaster = (currentCard.reviewCount || 0) + 1 >= MASTERY_THRESHOLD;
    setBusyMaster(true);
    if (willMaster) {
      setGraduating(true);
      await new Promise((r) => setTimeout(r, 640));
      setGraduating(false);
    }
    try {
      await onMarkReviewed(currentCard);
    } finally {
      setBusyMaster(false);
    }
  };

  const reviewCount = currentCard?.reviewCount || 0;
  const stageStyle = getYellowStageStyle(reviewCount);

  return (
    <section
      id="study-section"
      className="relative border-t border-white/[0.08] bg-black py-12 sm:py-16"
    >
      <div className="mx-auto max-w-4xl px-5 sm:px-8">
        {/* Category Filter Bar */}
        <div className="mb-8">
          <div className="mb-3 flex items-center justify-between text-xs text-white/55">
            <span className="font-medium text-white/75">{t.categoriesLabel}</span>
            <button
              type="button"
              onClick={() => setManageMode((m) => !m)}
              aria-label={t.manageCategoriesAria}
              aria-pressed={manageMode}
              className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 transition-colors cursor-pointer ${
                manageMode
                  ? 'text-[#f87171] bg-[#f87171]/10'
                  : 'text-white/50 hover:text-white'
              }`}
            >
              <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* All */}
            <button
              type="button"
              onClick={() => onSelectCategory('__all__')}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium transition-all whitespace-nowrap cursor-pointer ${
                activeCategory === '__all__'
                  ? 'bg-white text-[#070812]'
                  : 'border border-white/10 bg-white/[0.04] text-white/75 hover:bg-white/[0.08]'
              }`}
            >
              <span>{t.all}</span>
              <span className="font-mono-nums opacity-65">{activeAllCards.length}</span>
            </button>

            {/* User categories */}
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
                    className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium transition-all whitespace-nowrap cursor-pointer ${
                      isSelected
                        ? 'border-transparent bg-gradient-to-r from-[#fde047] to-[#f59e0b] text-black font-semibold'
                        : 'hover:brightness-115'
                    }`}
                  >
                    <span>{formatCategoryName(cat, lang)}</span>
                    <span className="font-mono-nums opacity-75">{count}</span>
                  </button>
                  {manageMode && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveCategory(cat);
                      }}
                      aria-label={t.removeCatAria}
                      className="absolute -top-2 inset-inline-end-[-6px] flex h-5 w-5 items-center justify-center rounded-full border border-[#f87171] bg-[#1c1018] text-[#fca5a5] hover:bg-[#f87171] hover:text-black transition-colors cursor-pointer"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  )}
                </span>
              );
            })}

            {/* Uncategorized */}
            {uncatCount > 0 && (
              <button
                type="button"
                onClick={() => onSelectCategory('__nocat__')}
                className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium transition-all whitespace-nowrap cursor-pointer ${
                  activeCategory === '__nocat__'
                    ? 'bg-white text-[#070812]'
                    : 'border border-white/10 bg-white/[0.04] text-white/75 hover:bg-white/[0.08]'
                }`}
              >
                <span>{t.noCategory}</span>
                <span className="font-mono-nums opacity-65">{uncatCount}</span>
              </button>
            )}

            {/* Add new category inline */}
            {addingCat ? (
              <span className="inline-flex items-center gap-1.5">
                <input
                  ref={newCatInputRef}
                  type="text"
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitNewCategory();
                    if (e.key === 'Escape') {
                      setAddingCat(false);
                      setNewCatName('');
                    }
                  }}
                  placeholder={t.newCategoryPlaceholder}
                  className="w-36 rounded-lg border border-[#facc15] bg-black/40 px-3 py-1.5 text-xs text-white placeholder:text-white/40 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={commitNewCategory}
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
                className="inline-flex items-center gap-1 rounded-lg border border-dashed border-white/20 bg-white/[0.02] px-3 py-2 text-xs text-white/60 hover:border-white/40 hover:text-white transition-colors cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {/* Main 3D Flip Study Card */}
        <div className="mx-auto max-w-xl">
          <div className="perspective-1400 relative h-[240px] sm:h-[260px]">
            <div
              role="button"
              tabIndex={currentCard ? 0 : -1}
              onClick={() => {
                if (currentCard) onToggleFlip();
              }}
              onKeyDown={(e) => {
                if (currentCard && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  onToggleFlip();
                }
              }}
              className={`preserve-3d relative h-full w-full transition-transform duration-500 ${
                flipped ? 'rotate-y-180' : ''
              } ${graduating ? 'animate-graduate' : ''} ${
                currentCard ? 'cursor-pointer' : ''
              } focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#facc15] rounded-2xl`}
            >
              {/* Front Face: Word */}
              <div
                aria-hidden={flipped}
                style={{
                  transform: 'translateZ(2px)',
                  ...(currentCard ? { borderColor: stageStyle.ring } : {}),
                }}
                className={`backface-hidden orbit-card-surface-active absolute inset-0 flex flex-col items-center justify-center rounded-2xl p-6 text-center transition-[opacity,visibility] duration-75 ${
                  flipped
                    ? 'pointer-events-none invisible opacity-0 delay-[180ms]'
                    : 'pointer-events-auto visible opacity-100 delay-[180ms]'
                }`}
              >
                <div className="absolute inset-x-5 top-4 flex items-center justify-between text-[11px] text-white/50">
                  <span className="inline-flex items-center gap-2">
                    {currentCard && (
                      <span
                        aria-hidden="true"
                        style={{
                          backgroundColor: stageStyle.mid,
                          boxShadow: `0 0 10px ${stageStyle.glow}`,
                        }}
                        className="h-2 w-2 rounded-full"
                      />
                    )}
                    <span>
                      {currentCard?.category
                        ? formatCategoryName(currentCard.category, lang)
                        : t.wordLabel}
                    </span>
                  </span>
                  {currentCard && (
                    <button
                      type="button"
                      tabIndex={flipped ? -1 : 0}
                      onPointerDown={(e) => e.stopPropagation()}
                      onTouchStart={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        speakWord(currentCard.word);
                      }}
                      aria-label={t.pronounceAria}
                      className="inline-flex h-9 min-w-[36px] items-center justify-center rounded-full border border-white/15 bg-white/[0.08] px-2.5 text-white/85 hover:bg-white/[0.16] hover:text-white active:scale-95 transition-all cursor-pointer"
                    >
                      <Volume2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                </div>

                <span
                  dir="ltr"
                  className="max-w-full break-words px-4 text-3xl font-semibold tracking-tight text-white sm:text-4xl"
                >
                  {currentCard ? currentCard.word : '—'}
                </span>

                {/* Mastery bar at bottom of card */}
                {currentCard && (
                  <div className="absolute inset-x-6 bottom-4 flex items-center gap-3">
                    <div className="h-1 flex-1 overflow-hidden rounded-full bg-white/10">
                      <div
                        className="h-full transition-all duration-300"
                        style={{
                          width: `${Math.min(100, (reviewCount / MASTERY_THRESHOLD) * 100)}%`,
                          background: `linear-gradient(90deg, #fef08a, ${stageStyle.mid})`,
                        }}
                      />
                    </div>
                    <span className="font-mono-nums text-[11px] text-[#fde047]">
                      {reviewCount}/{MASTERY_THRESHOLD}
                    </span>
                  </div>
                )}
              </div>

              {/* Back Face: Meaning */}
              <div
                aria-hidden={!flipped}
                style={{ transform: 'rotateY(180deg) translateZ(2px)' }}
                className={`backface-hidden absolute inset-0 flex flex-col items-center justify-center rounded-2xl border border-[#f59e0b]/45 bg-[radial-gradient(120%_90%_at_80%_20%,rgba(245,158,11,0.22),transparent_58%),linear-gradient(150deg,#14110b,#060608)] p-6 text-center shadow-[0_18px_48px_rgba(0,0,0,0.75)] transition-[opacity,visibility] duration-75 ${
                  flipped
                    ? 'pointer-events-auto visible opacity-100 delay-[180ms]'
                    : 'pointer-events-none invisible opacity-0 delay-[180ms]'
                }`}
              >
                <span className="absolute top-4 inset-inline-end-5 text-[11px] text-white/45">
                  {t.meaningLabel}
                </span>
                <span className="max-w-full break-words px-4 text-2xl font-semibold leading-relaxed text-[#fefce8] sm:text-3xl">
                  {currentCard ? currentCard.meaning : '—'}
                </span>
              </div>
            </div>
          </div>

          {/* Hint line */}
          <p className="mt-3 text-center text-xs text-white/45">
            {currentCard
              ? t.hintFlip
              : cards.length
              ? t.hintEmptyCategory
              : t.hintNoCards}
          </p>

          {/* Controls when deck has active cards */}
          {currentCard && (
            <div className="mt-5 space-y-3">
              <button
                type="button"
                disabled={busyMaster}
                onClick={handleMarkReviewedClick}
                className="flex w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#fef08a] via-[#facc15] to-[#f59e0b] py-3 text-sm font-bold text-black hover:brightness-105 active:scale-[0.99] disabled:opacity-45 transition-all cursor-pointer"
              >
                <Check className="h-4 w-4 stroke-[2.5]" aria-hidden="true" />
                <span>{t.markReviewedLabel(reviewCount, MASTERY_THRESHOLD)}</span>
              </button>

              <div className="grid grid-cols-3 gap-2.5">
                <button
                  type="button"
                  onClick={onPrev}
                  className="liquid-glass inline-flex items-center justify-center gap-1.5 rounded-full bg-white/[0.03] py-2.5 text-sm font-medium text-white/85 hover:bg-white/[0.08] active:scale-[0.98] transition-all cursor-pointer"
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
                  onClick={onShuffle}
                  className="liquid-glass inline-flex items-center justify-center gap-1.5 rounded-full bg-white/[0.03] py-2.5 text-sm font-medium text-white/85 hover:bg-white/[0.08] active:scale-[0.98] transition-all cursor-pointer"
                >
                  <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t.shuffleBtn}</span>
                </button>
                <button
                  type="button"
                  onClick={onNext}
                  className="liquid-glass inline-flex items-center justify-center gap-1.5 rounded-full bg-white/[0.03] py-2.5 text-sm font-medium text-white/85 hover:bg-white/[0.08] active:scale-[0.98] transition-all cursor-pointer"
                >
                  <span>{t.nextBtn}</span>
                  {isRtl ? (
                    <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>

              {/* Compact Progress Dots + Counter */}
              <div className="flex flex-col items-center gap-2 pt-1">
                {orderedCards.length <= 24 ? (
                  <div className="flex flex-wrap justify-center gap-1.5">
                    {orderedCards.map((c, idx) => (
                      <span
                        key={c.id}
                        className={`h-1.5 rounded-full transition-all ${
                          idx === currentIndex
                            ? 'w-5 bg-[#facc15]'
                            : 'w-1.5 bg-white/15'
                        }`}
                      />
                    ))}
                  </div>
                ) : (
                  <span className="font-mono-nums text-xs text-white/50">
                    {currentIndex + 1} / {orderedCards.length}
                  </span>
                )}
                <span className="hidden text-[11px] text-white/35 sm:inline">
                  {t.hintShortcuts}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
