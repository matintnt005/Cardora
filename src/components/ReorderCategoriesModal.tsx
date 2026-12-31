import { memo, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowUpDown,
  ChevronDown,
  ChevronUp,
  GripVertical,
  RotateCcw,
  X,
} from 'lucide-react';
import type { Lang, VocabCard } from '../types/vocab';
import { formatCategoryName, translations } from '../lib/i18n';

interface ReorderCategoriesModalProps {
  open: boolean;
  lang: Lang;
  categories: string[];
  cards: VocabCard[];
  onClose: () => void;
  onReorder: (nextOrder: string[]) => void;
  onResetAZ: () => void;
}

function moveItem<T>(list: T[], fromIndex: number, toIndex: number): T[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= list.length ||
    toIndex >= list.length ||
    fromIndex === toIndex
  ) {
    return list;
  }
  const next = [...list];
  const [item] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, item);
  return next;
}

export const ReorderCategoriesModal = memo(function ReorderCategoriesModal({
  open,
  lang,
  categories,
  cards,
  onClose,
  onReorder,
  onResetAZ,
}: ReorderCategoriesModalProps) {
  const t = translations[lang];
  const isFa = lang === 'fa';

  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [dropTargetIndex, setDropTargetIndex] = useState<number | null>(null);

  const countByCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const card of cards) {
      if (card.category && card.category.trim()) {
        map.set(card.category, (map.get(card.category) || 0) + 1);
      }
    }
    return map;
  }, [cards]);

  useEffect(() => {
    if (!open) return;
    setDraggedIndex(null);
    setDropTargetIndex(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;

  const handleStep = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= categories.length) return;
    onReorder(moveItem(categories, index, target));
  };

  const handleDrop = (targetIndex: number) => {
    if (draggedIndex !== null && draggedIndex !== targetIndex) {
      onReorder(moveItem(categories, draggedIndex, targetIndex));
    }
    setDraggedIndex(null);
    setDropTargetIndex(null);
  };

  return createPortal(
    <div
      dir={isFa ? 'rtl' : 'ltr'}
      role="dialog"
      aria-modal="true"
      aria-labelledby="reorder-categories-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-[#1A1715]/45 dark:bg-black/75 p-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur-md"
    >
      <div className="liquid-glass relative flex max-h-[85svh] w-full max-w-md flex-col overflow-hidden rounded-[28px] border border-[#1A1715]/12 bg-[#FFFDF9]/98 shadow-[0_24px_80px_rgba(26,23,21,0.22)] dark:border-white/15 dark:bg-[#0b0b0f]/95 dark:shadow-[0_24px_80px_rgba(0,0,0,0.85)]">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[#1A1715]/10 px-5 py-4 dark:border-white/10">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[#B45309] dark:text-[#fde047]">
              <ArrowUpDown className="h-4 w-4 shrink-0" aria-hidden="true" />
              <h2
                id="reorder-categories-title"
                className="truncate text-base font-semibold tracking-tight text-[#1A1715] dark:text-white"
              >
                {t.reorderCategoriesTitle}
              </h2>
            </div>
            <p className="mt-0.5 text-[11px] text-[#625B54] dark:text-white/55">
              {t.reorderCategoriesHint}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.closeCard}
            className="tactile-btn-sm inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#625B54] hover:bg-[#1A1715]/[0.06] hover:text-[#1A1715] dark:text-white/70 dark:hover:bg-white/10 dark:hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Category List */}
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 sm:px-5">
          {categories.length === 0 ? (
            <p className="py-10 text-center text-xs text-[#625B54] dark:text-white/60">
              {t.reorderCategoriesEmpty}
            </p>
          ) : (
            <ul className="space-y-1.5">
              {categories.map((cat, idx) => {
                const count = countByCategory.get(cat) || 0;
                const isDragging = draggedIndex === idx;
                const isDropTarget = dropTargetIndex === idx && draggedIndex !== null && draggedIndex !== idx;

                return (
                  <li
                    key={cat}
                    draggable
                    onDragStart={(e) => {
                      setDraggedIndex(idx);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', cat);
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (dropTargetIndex !== idx) {
                        setDropTargetIndex(idx);
                      }
                    }}
                    onDragLeave={() => {
                      if (dropTargetIndex === idx) {
                        setDropTargetIndex(null);
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      handleDrop(idx);
                    }}
                    onDragEnd={() => {
                      setDraggedIndex(null);
                      setDropTargetIndex(null);
                    }}
                    className={`flex items-center justify-between gap-2 rounded-2xl border px-3 py-2.5 transition-all select-none ${
                      isDragging
                        ? 'scale-[0.99] border-[#B45309]/50 bg-[#FEF3C7]/60 opacity-60 dark:border-[#facc15]/50 dark:bg-[#facc15]/12'
                        : isDropTarget
                        ? 'border-[#B45309] bg-[#FEF3C7]/50 ring-2 ring-[#B45309]/35 dark:border-[#facc15] dark:bg-[#facc15]/10 dark:ring-[#facc15]/40'
                        : 'border-[#1A1715]/10 bg-[#F1ECE1]/55 hover:border-[#1A1715]/18 dark:border-white/10 dark:bg-white/[0.03] dark:hover:border-white/18'
                    }`}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <span
                        aria-hidden="true"
                        className="inline-flex shrink-0 cursor-grab text-[#8A8177] active:cursor-grabbing dark:text-white/40"
                      >
                        <GripVertical className="h-4 w-4" />
                      </span>
                      <span className="truncate text-sm font-medium text-[#1A1715] dark:text-white">
                        {formatCategoryName(cat, lang)}
                      </span>
                      <span className="shrink-0 rounded-md bg-[#1A1715]/[0.07] px-1.5 py-0.5 font-mono-nums text-[10px] font-semibold text-[#625B54] dark:bg-white/10 dark:text-white/75">
                        {count}
                      </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => handleStep(idx, -1)}
                        aria-label={t.moveUpAria}
                        title={t.moveUpAria}
                        className="tactile-btn-sm inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#1A1715]/12 bg-[#FFFDF9] text-[#1A1715]/80 hover:border-[#B45309]/40 hover:bg-[#FEF3C7]/70 hover:text-[#92400E] disabled:opacity-30 disabled:cursor-not-allowed dark:border-white/12 dark:bg-white/[0.05] dark:text-white/80 dark:hover:border-[#facc15]/40 dark:hover:bg-[#facc15]/15 dark:hover:text-[#fef08a] cursor-pointer"
                      >
                        <ChevronUp className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === categories.length - 1}
                        onClick={() => handleStep(idx, 1)}
                        aria-label={t.moveDownAria}
                        title={t.moveDownAria}
                        className="tactile-btn-sm inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#1A1715]/12 bg-[#FFFDF9] text-[#1A1715]/80 hover:border-[#B45309]/40 hover:bg-[#FEF3C7]/70 hover:text-[#92400E] disabled:opacity-30 disabled:cursor-not-allowed dark:border-white/12 dark:bg-white/[0.05] dark:text-white/80 dark:hover:border-[#facc15]/40 dark:hover:bg-[#facc15]/15 dark:hover:text-[#fef08a] cursor-pointer"
                      >
                        <ChevronDown className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-between gap-2.5 border-t border-[#1A1715]/10 bg-[#FFFDF9]/98 px-5 py-3.5 dark:border-white/10 dark:bg-[#0b0b0f]/95">
          <button
            type="button"
            disabled={categories.length < 2}
            onClick={onResetAZ}
            className="tactile-btn-sm inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-full border border-[#1A1715]/14 bg-[#F1ECE1]/70 px-3.5 text-xs font-medium text-[#625B54] hover:bg-[#E7DFCE] hover:text-[#1A1715] disabled:opacity-40 disabled:cursor-not-allowed dark:border-white/14 dark:bg-white/[0.04] dark:text-white/75 dark:hover:bg-white/[0.1] dark:hover:text-white cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t.resetAZBtn}</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="tactile-btn min-h-[40px] rounded-full bg-gradient-to-r from-[#fef08a] via-[#facc15] to-[#f59e0b] px-6 text-xs font-bold text-[#1A1715] hover:brightness-105 dark:text-black cursor-pointer"
          >
            {t.doneBtn}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
});
