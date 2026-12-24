import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Search, X } from 'lucide-react';
import type { Lang } from '../types/vocab';

interface MorphingSearchBarProps {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  ariaLabel: string;
  clearAriaLabel?: string;
  lang: Lang;
}

export function MorphingSearchBar({
  value,
  onChange,
  placeholder,
  ariaLabel,
  clearAriaLabel,
  lang,
}: MorphingSearchBarProps) {
  const isFa = lang === 'fa';
  const prefersReduced = useReducedMotion();
  const [isOpen, setIsOpen] = useState(false);

  const shellRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const expanded = isOpen || value.length > 0;

  // Focus input immediately after expanding
  useEffect(() => {
    if (!expanded) return;
    const timer = window.setTimeout(() => {
      inputRef.current?.focus({ preventScroll: true });
    }, 35);
    return () => window.clearTimeout(timer);
  }, [expanded]);

  // Collapse back into circle on outside click when input is empty
  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target || shellRef.current?.contains(target)) return;
      if (value.length === 0) {
        setIsOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [isOpen, value]);

  const handleOpen = () => {
    setIsOpen(true);
  };

  const handleClearOrClose = () => {
    if (value.length > 0) {
      onChange('');
      inputRef.current?.focus({ preventScroll: true });
      return;
    }
    setIsOpen(false);
    buttonRef.current?.focus({ preventScroll: true });
  };

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (value.length > 0) {
        onChange('');
        inputRef.current?.focus({ preventScroll: true });
      } else {
        setIsOpen(false);
        buttonRef.current?.focus({ preventScroll: true });
      }
    }
  };

  return (
    <div
      dir={isFa ? 'rtl' : 'ltr'}
      className="flex w-full items-center justify-end sm:w-auto sm:min-w-[44px] sm:max-w-[360px] sm:flex-1"
    >
      <motion.div
        ref={shellRef}
        data-expanded={expanded ? 'true' : 'false'}
        initial={false}
        animate={{
          width: expanded ? '100%' : 44,
        }}
        transition={
          prefersReduced
            ? { duration: 0.08 }
            : { type: 'spring', stiffness: 360, damping: 30, mass: 0.85 }
        }
        style={{ maxWidth: expanded ? 360 : 44 }}
        className={`cardora-morph-search-shell h-11 shrink-0 ${
          !expanded ? 'tactile-btn-sm' : ''
        }`}
      >
        <div className="relative flex h-full w-full items-center overflow-hidden rounded-full bg-[#FFFDF9] dark:bg-[#0b0e14]">
          {/* Collapsed Circular Trigger / Gliding Magnifying Glass */}
          <button
            ref={buttonRef}
            type="button"
            onClick={expanded ? () => inputRef.current?.focus() : handleOpen}
            aria-label={ariaLabel}
            aria-expanded={expanded}
            className={`relative z-10 flex h-full shrink-0 items-center justify-center rounded-full cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] dark:focus-visible:ring-[#facc15] ${
              expanded ? 'w-10 ps-1' : 'w-full'
            }`}
          >
            <Search
              className={`h-[18px] w-[18px] text-[#B45309] dark:text-[#facc15] transition-transform duration-200 ${
                expanded
                  ? 'scale-95 drop-shadow-[0_0_6px_rgba(217,119,6,0.35)] dark:drop-shadow-[0_0_7px_rgba(250,204,21,0.65)]'
                  : 'drop-shadow-[0_0_6px_rgba(217,119,6,0.3)] dark:drop-shadow-[0_0_7px_rgba(250,204,21,0.6)]'
              }`}
              strokeWidth={2.2}
              aria-hidden="true"
            />
          </button>

          {/* Expanding Search Input + Clear / Collapse X */}
          <AnimatePresence initial={false}>
            {expanded && (
              <motion.div
                key="morph-input-wrap"
                initial={prefersReduced ? { opacity: 0 } : { opacity: 0, x: isFa ? 6 : -6 }}
                animate={{ opacity: 1, x: 0 }}
                exit={prefersReduced ? { opacity: 0 } : { opacity: 0, x: isFa ? 6 : -6 }}
                transition={
                  prefersReduced
                    ? { duration: 0.08 }
                    : { duration: 0.18, ease: [0.22, 1, 0.36, 1] }
                }
                className="flex h-full min-w-0 flex-1 items-center pe-1.5"
              >
                <input
                  ref={inputRef}
                  type="search"
                  value={value}
                  onChange={(e) => onChange(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder={placeholder}
                  aria-label={ariaLabel}
                  className="h-full min-w-0 flex-1 bg-transparent pe-1 text-xs font-medium text-[#1A1715] placeholder:text-[#8A8177] dark:text-white dark:placeholder:text-white/55 focus:outline-none [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden"
                />
                <button
                  type="button"
                  onClick={handleClearOrClose}
                  aria-label={
                    value.length > 0
                      ? clearAriaLabel || (isFa ? 'پاک کردن جستجو' : 'Clear search')
                      : isFa
                      ? 'بستن جستجو'
                      : 'Collapse search'
                  }
                  className="tactile-btn-sm flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[#625B54] hover:bg-[#1A1715]/[0.08] hover:text-[#1A1715] dark:text-white/60 dark:hover:bg-white/[0.1] dark:hover:text-white cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] dark:focus-visible:ring-[#facc15]"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </motion.div>
    </div>
  );
}
