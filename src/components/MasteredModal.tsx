import { memo, useEffect, useState } from 'react';
import { GraduationCap, RotateCcw, X } from 'lucide-react';
import type { Lang, VocabCard } from '../types/vocab';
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
    if (!open) return;
    setVisibleCount(INITIAL_VISIBLE);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 px-4 pt-[calc(1rem+env(safe-area-inset-top))] pb-[calc(1rem+env(safe-area-inset-bottom))] backdrop-blur-sm"
    >
      <div className="liquid-glass flex max-h-[80vh] w-full max-w-md flex-col overflow-hidden rounded-3xl bg-[#07090e]/95 shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-4">
          <div className="flex items-center gap-2 font-semibold text-white">
            <GraduationCap className="h-4 w-4 text-[#fde047]" aria-hidden="true" />
            <span>{t.masteredTitle}</span>
            <span className="font-mono-nums text-xs text-white/65">
              ({masteredCards.length})
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.cancel}
            className="rounded-lg p-1.5 text-white/65 hover:bg-white/[0.08] hover:text-white transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="overflow-y-auto px-5 py-3">
          {masteredCards.length === 0 ? (
            <p className="py-10 text-center text-sm text-white/65">
              {t.masteredEmpty}
            </p>
          ) : (
            <>
              <div className="divide-y divide-white/[0.07]">
                {visibleCards.map((c) => {
                  const isBusy = busyId === c.id;
                  return (
                    <div
                      key={c.id}
                      className="flex items-center justify-between gap-3 py-3"
                    >
                      <div className="min-w-0">
                        <span dir="ltr" className="font-semibold text-white text-sm">
                          {c.word}
                        </span>{' '}
                        <span dir="auto" className="text-xs text-white/80">
                          — {c.meaning}
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleUnmaster(c.id)}
                        aria-label={t.unmasterAria}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/15 bg-white/[0.06] px-2.5 py-1.5 text-xs text-white/85 hover:bg-white/[0.14] hover:text-white disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer"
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
                <div className="mt-3 flex flex-wrap items-center justify-center gap-2 border-t border-white/[0.07] pt-3">
                  <button
                    type="button"
                    onClick={() => setVisibleCount((prev) => prev + INITIAL_VISIBLE)}
                    className="rounded-xl border border-white/15 bg-white/[0.06] px-3.5 py-2 text-xs font-medium text-white/85 hover:bg-white/[0.12] transition-colors cursor-pointer"
                  >
                    {t.showMoreRemaining(remaining)}
                  </button>
                  <button
                    type="button"
                    onClick={() => setVisibleCount(masteredCards.length)}
                    className="rounded-xl border border-white/12 bg-transparent px-3 py-2 text-xs text-white/65 hover:text-white transition-colors cursor-pointer"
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
