import { useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import type { Lang } from '../types/vocab';
import { joinMeanings, splitMeanings } from '../lib/meanings';

interface MeaningDisplayProps {
  meaning: string;
  variant?: 'card' | 'compact' | 'library';
  className?: string;
}

/**
 * Renders a word's meaning cleanly:
 * - Single meaning: preserves clean inline typography.
 * - 2+ meanings: renders scannable numbered pills (card), compact pills (quiz reminder),
 *   or subtle middot-separated meanings (library rows).
 */
export function MeaningDisplay({
  meaning,
  variant = 'card',
  className = '',
}: MeaningDisplayProps) {
  const meanings = splitMeanings(meaning);

  if (meanings.length <= 1) {
    return (
      <span dir="auto" className={className}>
        {meaning}
      </span>
    );
  }

  if (variant === 'library') {
    return (
      <span
        dir="auto"
        className={`inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 ${className}`}
      >
        {meanings.map((item, idx) => (
          <span key={`lib-m-${idx}-${item}`} className="inline-flex items-center gap-1.5">
            {idx > 0 && (
              <span
                aria-hidden="true"
                className="h-1 w-1 shrink-0 rounded-full bg-[#B45309]/45 dark:bg-[#fde047]/45"
              />
            )}
            <span>{item}</span>
          </span>
        ))}
      </span>
    );
  }

  if (variant === 'compact') {
    return (
      <span
        dir="auto"
        className={`inline-flex flex-wrap items-center justify-center gap-1 ${className}`}
      >
        {meanings.map((item, idx) => (
          <span
            key={`cmp-m-${idx}-${item}`}
            className="inline-flex items-center gap-1 rounded-full border border-[#B45309]/25 bg-[#FEF3C7]/80 px-2 py-0.5 text-[11px] font-medium text-[#92400E] dark:border-[#fde047]/30 dark:bg-[#facc15]/10 dark:text-[#fef08a]"
          >
            <span className="font-mono-nums text-[9px] font-bold opacity-70">
              {idx + 1}.
            </span>
            <span>{item}</span>
          </span>
        ))}
      </span>
    );
  }

  // variant === 'card' (Flashcard front/back & Expanded Orbital card)
  return (
    <div
      dir="auto"
      className={`flex max-w-full flex-wrap items-center justify-center gap-1.5 px-2 ${className}`}
    >
      {meanings.map((item, idx) => (
        <span
          key={`card-m-${idx}-${item}`}
          className="inline-flex max-w-full items-center gap-1.5 rounded-xl border border-[#B45309]/24 bg-[#FFFDF9]/90 px-2.5 py-1 text-base font-semibold leading-snug text-[#1A1715] shadow-sm sm:text-lg dark:border-[#fde047]/28 dark:bg-white/[0.06] dark:text-[#fefce8]"
        >
          <span className="font-mono-nums shrink-0 text-[11px] font-bold text-[#B45309] dark:text-[#fde047]">
            {idx + 1}.
          </span>
          <span className="break-words">{item}</span>
        </span>
      ))}
    </div>
  );
}

interface MeaningChipFieldProps {
  id: string;
  value: string;
  onChange: (next: string) => void;
  placeholder: string;
  lang: Lang;
  onEnter?: () => void;
  compact?: boolean;
}

/**
 * Familiar fast Meaning input enhanced with an inline "+" button to append meanings
 * and live removable pills showing every parsed meaning.
 */
export function MeaningChipField({
  id,
  value,
  onChange,
  placeholder,
  lang,
  onEnter,
  compact = false,
}: MeaningChipFieldProps) {
  const isFa = lang === 'fa';
  const inputRef = useRef<HTMLInputElement>(null);
  const [addingExtra, setAddingExtra] = useState(false);
  const [extraText, setExtraText] = useState('');

  const meanings = splitMeanings(value);

  const commitExtra = () => {
    const incoming = splitMeanings(extraText);
    if (incoming.length > 0) {
      const next = joinMeanings([...meanings, ...incoming]);
      onChange(next);
    }
    setExtraText('');
    setAddingExtra(false);
    inputRef.current?.focus({ preventScroll: true });
  };

  const removeMeaningAt = (idxToRemove: number) => {
    const remaining = meanings.filter((_, idx) => idx !== idxToRemove);
    onChange(joinMeanings(remaining));
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5">
        <input
          ref={inputRef}
          id={id}
          type="text"
          dir="auto"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && onEnter) {
              onEnter();
            }
          }}
          placeholder={placeholder}
          className={`w-full rounded-xl border border-[#1A1715]/16 bg-[#F1ECE1]/60 px-3.5 text-sm text-[#1A1715] placeholder:text-[#8A8177] focus:border-[#B45309] dark:border-white/20 dark:bg-black/55 dark:text-white dark:placeholder:text-white/50 dark:focus:border-[#facc15] focus:outline-none ${
            compact ? 'py-2' : 'py-2.5'
          }`}
        />
        <button
          type="button"
          onClick={() => setAddingExtra((prev) => !prev)}
          aria-label={isFa ? 'افزودن معنی دیگر' : 'Add another meaning'}
          title={isFa ? 'افزودن معنی دیگر' : 'Add another meaning'}
          className={`tactile-btn-sm inline-flex shrink-0 items-center justify-center rounded-xl border px-2.5 text-xs font-semibold cursor-pointer ${
            compact ? 'h-[38px]' : 'h-[42px]'
          } ${
            addingExtra
              ? 'border-[#B45309]/45 bg-[#FEF3C7] text-[#92400E] dark:border-[#fde047]/50 dark:bg-[#facc15]/15 dark:text-[#fef08a]'
              : 'border-[#1A1715]/15 bg-[#FFFDF9] text-[#B45309] hover:bg-[#FEF3C7]/75 dark:border-white/15 dark:bg-white/[0.05] dark:text-[#fde047] dark:hover:bg-white/[0.1]'
          }`}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {addingExtra && (
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            autoFocus
            dir="auto"
            value={extraText}
            onChange={(e) => setExtraText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commitExtra();
              } else if (e.key === 'Escape') {
                setAddingExtra(false);
                setExtraText('');
              }
            }}
            placeholder={
              isFa ? 'معنی جدید را بنویس و Enter بزن...' : 'Type another meaning and press Enter...'
            }
            className="h-8 flex-1 rounded-lg border border-[#B45309]/35 bg-[#FFFDF9] px-2.5 text-xs text-[#1A1715] placeholder:text-[#8A8177] focus:border-[#B45309] focus:outline-none dark:border-[#fde047]/40 dark:bg-[#0b0d14] dark:text-white dark:placeholder:text-white/45 dark:focus:border-[#facc15]"
          />
          <button
            type="button"
            onClick={commitExtra}
            className="tactile-btn-sm h-8 rounded-lg bg-[#D97706] px-2.5 text-[11px] font-bold text-[#FFFDF9] hover:brightness-105 cursor-pointer dark:bg-[#facc15] dark:text-black"
          >
            {isFa ? 'افزودن' : 'Add'}
          </button>
        </div>
      )}

      {meanings.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {meanings.map((item, idx) => (
            <span
              key={`chip-m-${idx}-${item}`}
              dir="auto"
              className="inline-flex max-w-full items-center gap-1 rounded-full border border-[#B45309]/25 bg-[#FEF3C7]/75 px-2.5 py-0.5 text-[11px] font-medium text-[#92400E] dark:border-[#fde047]/30 dark:bg-[#facc15]/12 dark:text-[#fef08a]"
            >
              <span className="font-mono-nums text-[9px] font-bold opacity-75">
                {idx + 1}.
              </span>
              <span className="truncate max-w-[200px]">{item}</span>
              <button
                type="button"
                onClick={() => removeMeaningAt(idx)}
                aria-label={isFa ? `حذف ${item}` : `Remove ${item}`}
                className="tactile-btn-sm ms-0.5 rounded-full p-0.5 text-[#92400E]/70 hover:bg-[#B45309]/15 hover:text-[#1A1715] cursor-pointer dark:text-[#fef08a]/70 dark:hover:bg-white/15 dark:hover:text-white"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
