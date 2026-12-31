import { memo, useEffect, useState } from 'react';
import { GraduationCap, RotateCcw, X } from 'lucide-react';
import type { Lang, VocabCard } from '../types/vocab';
import { stopAllAudio } from '../lib/audioController';
import { translations } from '../lib/i18n';

interface MasteredModalProps {
  open: boolean;
  lang: Lang;
  masteredCards: VocabCard[];
  onClose: () => void;
  onUnmaster: (cardId: string) => Promise<void>;
}

const INITIAL_VISIBLE = 50;

export const MasteredModal = memo(function MasteredModal({
  open,
  lang,
  masteredCards,
  onClose,
  onUnmaster,
}: MasteredModalProps) {
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      stopAllAudio();
      return;
    }
    setVisibleCount(INITIAL_VISIBLE);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      stopAllAudio();
    };
  }, [open, onClose]);

  if (!open) return null;
  const t = translations[lang];
  const visibleCards = masteredCards.slice(0, visibleCount);
  const remaining = Math.max(0, masteredCards.length - visibleCards.length);

  const handleUnmaster = async (cardId: string) => {
    if (busyId === cardId) return;
    setBusyId(cardId);
    try {
      await onUnmaster(cardId);
    } catch {
      // Keep UI responsive if unmaster fails
    } finally {
      setBusyId((curr) => (curr === cardId ? null : curr));
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t.masteredTitle}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1A1715]/45 dark:bg-black/80 px-4 pt-[calc(1rem+env(safe-area-inset-top))] pb-[calc(1rem+env(safe-area-inset-bottom))] backdrop-blur-sm"
    >
      <div className="liquid-glass flex max-h-[80vh] w-full max-w-md flex-col overflow-hidden rounded-3xl bg-[#FFFDF9]/98 dark:bg-[#07090e]/95 shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#1A1715]/10 dark:border-white/[0.08] px-5 py-4">
          <div className="flex items-center gap-2 font-semibold text-[#1A1715] dark:text-white">
            <GraduationCap className="h-4 w-4 text-[#B45309] dark:text-[#fde047]" aria-hidden="true" />
            <span>{t.masteredTitle}</span>
            <span className="font-mono-nums text-xs text-[#625B54] dark:text-white/65">
              ({masteredCards.length})
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.cancel}
            className="tactile-btn-sm rounded-lg p-1.5 text-[#625B54] hover:bg-[#1A1715]/[0.06] hover:text-[#1A1715] dark:text-white/65 dark:hover:bg-white/[0.08] dark:hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="overflow-y-auto px-5 py-3">
          {masteredCards.length === 0 ? (
            <p className="py-10 text-center text-sm text-[#625B54] dark:text-white/65">
              {t.masteredEmpty}
            </p>
          ) : (
            <>
              <div className="divide-y divide-[#1A1715]/[0.08] dark:divide-white/[0.07]">
                {visibleCards.map((c) => {
                  const isBusy = busyId === c.id;
                  return (
                    <div
                      key={c.id}
                      className="flex items-center justify-between gap-3 py-3"
                    >
                      <div className="min-w-0">
                        <span dir="ltr" className="font-semibold text-[#1A1715] dark:text-white text-sm">
                          {c.word}
                        </span>{' '}
                        <span dir="auto" className="text-xs text-[#625B54] dark:text-white/80">
                          — {c.meaning}
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleUnmaster(c.id)}
                        aria-label={t.unmasterAria}
                        className="tactile-btn-sm inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#1A1715]/15 bg-[#F1ECE1]/70 px-2.5 py-1.5 text-xs text-[#1A1715] hover:bg-[#E7DFCE] dark:border-white/15 dark:bg-white/[0.06] dark:text-white/85 dark:hover:bg-white/[0.14] dark:hover:text-white disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                      >
                        <RotateCcw
                          className={`h-3.5 w-3.5 ${isBusy ? 'animate-spin' : ''}`}
                          aria-hidden="true"
                        />
                      </button>
                    </div>
                  );
                })}
              </div>

              {remaining > 0 && (
                <div className="mt-3 flex flex-wrap items-center justify-center gap-2 border-t border-[#1A1715]/[0.08] dark:border-white/[0.07] pt-3">
                  <button
                    type="button"
                    onClick={() => setVisibleCount((prev) => prev + INITIAL_VISIBLE)}
                    className="tactile-btn rounded-xl border border-[#1A1715]/15 bg-[#F1ECE1]/80 px-3.5 py-2 text-xs font-medium text-[#1A1715] hover:bg-[#E7DFCE] dark:border-white/15 dark:bg-white/[0.06] dark:text-white/85 dark:hover:bg-white/[0.12] cursor-pointer"
                  >
                    {t.showMoreRemaining(remaining)}
                  </button>
                  <button
                    type="button"
                    onClick={() => setVisibleCount(masteredCards.length)}
                    className="tactile-btn-sm rounded-xl border border-[#1A1715]/12 bg-transparent px-3 py-2 text-xs text-[#625B54] hover:text-[#1A1715] dark:border-white/12 dark:text-white/65 dark:hover:text-white cursor-pointer"
                  >
                    {t.showAllBtn}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
});
