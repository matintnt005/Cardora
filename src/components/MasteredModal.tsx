import { GraduationCap, RotateCcw, X } from 'lucide-react';
import type { Lang, VocabCard } from '../types/vocab';
import { translations } from '../lib/i18n';

interface MasteredModalProps {
  open: boolean;
  lang: Lang;
  cards: VocabCard[];
  onClose: () => void;
  onUnmaster: (cardId: string) => Promise<void>;
}

export function MasteredModal({
  open,
  lang,
  cards,
  onClose,
  onUnmaster,
}: MasteredModalProps) {
  if (!open) return null;
  const t = translations[lang];
  const masteredCards = cards.filter((c) => c.mastered);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t.masteredTitle}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
    >
      <div className="liquid-glass flex max-h-[80vh] w-full max-w-md flex-col overflow-hidden rounded-3xl bg-[#07090e]/95 shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-4">
          <div className="flex items-center gap-2 font-semibold text-white">
            <GraduationCap className="h-4 w-4 text-[#fde047]" aria-hidden="true" />
            <span>{t.masteredTitle}</span>
            <span className="font-mono-nums text-xs text-white/45">
              ({masteredCards.length})
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.cancel}
            className="rounded-lg p-1.5 text-white/55 hover:bg-white/[0.08] hover:text-white transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="overflow-y-auto px-5 py-3">
          {masteredCards.length === 0 ? (
            <p className="py-10 text-center text-sm text-white/45">
              {t.masteredEmpty}
            </p>
          ) : (
            <div className="divide-y divide-white/[0.07]">
              {masteredCards.map((c) => (
                <div
                  key={c.id}
                  className="flex items-center justify-between gap-3 py-3"
                >
                  <div className="min-w-0">
                    <span dir="ltr" className="font-semibold text-white text-sm">
                      {c.word}
                    </span>{' '}
                    <span className="text-xs text-white/55">— {c.meaning}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onUnmaster(c.id)}
                    aria-label={t.unmasterAria}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/12 bg-white/[0.05] px-2.5 py-1.5 text-xs text-white/80 hover:bg-white/[0.12] hover:text-white transition-colors cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
