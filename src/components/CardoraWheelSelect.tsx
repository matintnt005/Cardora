import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  AnimatePresence,
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
} from 'motion/react';
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import type { Lang } from '../types/vocab';

export interface WheelSelectOption<T extends string = string> {
  value: T;
  label: string;
}

interface CardoraWheelSelectProps<T extends string = string> {
  id?: string;
  value: T;
  onChange: (value: T) => void;
  options: WheelSelectOption<T>[];
  lang: Lang;
  ariaLabel?: string;
  className?: string;
  placeholder?: string;
  size?: 'sm' | 'md';
}

const SLOT_HEIGHT = 36;
const DRUM_VIEWPORT_HEIGHT = SLOT_HEIGHT * 5;
const WHEEL_STEP_THRESHOLD = 36;
const FILTER_THRESHOLD = 8;
const LOOP_THRESHOLD = 5;

function wrapIndex(index: number, len: number): number {
  if (len <= 0) return 0;
  return ((index % len) + len) % len;
}

function clamp(num: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, num));
}

function shortestWrappedDelta(from: number, to: number, len: number): number {
  if (len <= 0) return 0;
  const raw = wrapIndex(to, len) - wrapIndex(from, len);
  if (raw > len / 2) return raw - len;
  if (raw < -len / 2) return raw + len;
  return raw;
}

export function CardoraWheelSelect<T extends string = string>({
  id,
  value,
  onChange,
  options,
  lang,
  ariaLabel,
  className = 'w-[196px] sm:w-[216px]',
  placeholder = '—',
  size = 'md',
}: CardoraWheelSelectProps<T>) {
  const isFa = lang === 'fa';
  const prefersReduced = useReducedMotion();

  const [isOpen, setIsOpen] = useState(false);
  const [filterText, setFilterText] = useState('');
  const [rollDirection, setRollDirection] = useState<1 | -1>(1);
  const [edgeBump, setEdgeBump] = useState<1 | -1 | 0>(0);
  const [popoverCoords, setPopoverCoords] = useState<{
    top: number;
    left: number;
    width: number;
    placement: 'bottom' | 'top';
  }>({ top: 0, left: 0, width: 224, placement: 'bottom' });

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const drumRef = useRef<HTMLDivElement>(null);
  const filterInputRef = useRef<HTMLInputElement>(null);

  // Continuous wheel position in index units (for filteredOptions)
  const drumPosMV = useMotionValue(0);
  const [drumFloat, setDrumFloat] = useState(0);
  const activeAnimationRef = useRef<{ stop: () => void } | null>(null);
  const wheelAccumRef = useRef(0);
  const wheelCommitTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const didDragRef = useRef(false);
  const dragRef = useRef<{
    pointerId: number;
    startY: number;
    startPos: number;
    lastY: number;
    lastTime: number;
    velocity: number; // items per ms
    moved: boolean;
    captured: boolean;
  } | null>(null);

  const selectedIndex = useMemo(() => {
    const idx = options.findIndex((o) => o.value === value);
    return idx >= 0 ? idx : 0;
  }, [options, value]);

  const selectedOption = options[selectedIndex];
  const selectedLabel = selectedOption ? selectedOption.label : placeholder;
  const totalCount = options.length;
  const canLoopOuter = totalCount >= LOOP_THRESHOLD;

  const showFilter = totalCount >= FILTER_THRESHOLD;
  const filteredOptions = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => o.label.toLowerCase().includes(q));
  }, [options, filterText]);

  const filteredLen = filteredOptions.length;
  const isLoopingDrum = filteredLen >= LOOP_THRESHOLD;

  // Sync drumFloat state with MotionValue for crisp 3D per-slot curvature
  useEffect(() => {
    const unsubscribe = drumPosMV.on('change', (latest) => {
      setDrumFloat(latest);
    });
    return () => {
      unsubscribe();
    };
  }, [drumPosMV]);

  useEffect(() => {
    return () => {
      activeAnimationRef.current?.stop();
      if (wheelCommitTimerRef.current !== null) {
        window.clearTimeout(wheelCommitTimerRef.current);
      }
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
    };
  }, []);

  const stopDrumAnim = useCallback(() => {
    activeAnimationRef.current?.stop();
    activeAnimationRef.current = null;
  }, []);

  const clearTimers = useCallback(() => {
    if (wheelCommitTimerRef.current !== null) {
      window.clearTimeout(wheelCommitTimerRef.current);
      wheelCommitTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const triggerEdgeBump = useCallback(
    (dir: 1 | -1) => {
      if (prefersReduced) return;
      setEdgeBump(dir);
      window.setTimeout(() => {
        setEdgeBump((prev) => (prev === dir ? 0 : prev));
      }, 170);
    },
    [prefersReduced]
  );

  // Align drum position to current selected item whenever opened or filter changes
  useEffect(() => {
    if (!isOpen) return;
    stopDrumAnim();
    const matchIdx = filteredOptions.findIndex((o) => o.value === value);
    const nextIdx = matchIdx >= 0 ? matchIdx : 0;
    drumPosMV.set(nextIdx);
    setDrumFloat(nextIdx);
    wheelAccumRef.current = 0;
  }, [isOpen, filterText]); // eslint-disable-line react-hooks/exhaustive-deps

  // Focus filter input when opening large lists; otherwise focus drum for keyboard nav
  useEffect(() => {
    if (!isOpen) return;
    const idTimer = window.setTimeout(() => {
      if (showFilter && filterInputRef.current) {
        filterInputRef.current.focus({ preventScroll: true });
      } else {
        drumRef.current?.focus({ preventScroll: true });
      }
    }, 30);
    return () => window.clearTimeout(idTimer);
  }, [isOpen, showFilter]);

  // Dynamic portal positioning with viewport auto-flip & clamping
  const updatePopoverPosition = useCallback(() => {
    const triggerEl = containerRef.current;
    if (!triggerEl) return;
    const rect = triggerEl.getBoundingClientRect();
    const margin = 8;
    const estimatedHeight = DRUM_VIEWPORT_HEIGHT + (showFilter ? 86 : 44);
    const spaceBelow = window.innerHeight - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    const placement: 'bottom' | 'top' =
      spaceBelow < estimatedHeight && spaceAbove > spaceBelow ? 'top' : 'bottom';

    const width = clamp(Math.max(rect.width, 224), 200, window.innerWidth - margin * 2);
    const rawLeft = isFa ? rect.right - width : rect.left;
    const left = clamp(rawLeft, margin, window.innerWidth - width - margin);
    const top =
      placement === 'bottom'
        ? Math.min(rect.bottom + 6, window.innerHeight - estimatedHeight - margin)
        : Math.max(margin, rect.top - estimatedHeight - 6);

    setPopoverCoords({ top, left, width, placement });
  }, [isFa, showFilter]);

  useLayoutEffect(() => {
    if (!isOpen) return;
    updatePopoverPosition();
  }, [isOpen, updatePopoverPosition, filteredLen]);

  useEffect(() => {
    if (!isOpen) return;
    const onResize = () => updatePopoverPosition();
    const onScroll = (e: Event) => {
      if (popoverRef.current && e.target instanceof Node && popoverRef.current.contains(e.target)) {
        return;
      }
      updatePopoverPosition();
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [isOpen, updatePopoverPosition]);

  // Close cleanly on outside pointerdown or Escape
  const closeDrum = useCallback(() => {
    stopDrumAnim();
    clearTimers();
    setIsOpen(false);
    setFilterText('');
    wheelAccumRef.current = 0;
  }, [stopDrumAnim, clearTimers]);

  useEffect(() => {
    if (!isOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (containerRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      closeDrum();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeDrum();
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, closeDrum]);

  const commitFilteredIndex = useCallback(
    (rawIdx: number, dirHint?: 1 | -1) => {
      if (filteredLen === 0) return;
      const safeIdx = isLoopingDrum
        ? wrapIndex(Math.round(rawIdx), filteredLen)
        : clamp(Math.round(rawIdx), 0, filteredLen - 1);
      const nextOpt = filteredOptions[safeIdx];
      if (!nextOpt || nextOpt.value === value) return;
      if (dirHint) {
        setRollDirection(dirHint);
      } else {
        const nextOuter = options.findIndex((o) => o.value === nextOpt.value);
        setRollDirection(nextOuter >= selectedIndex ? 1 : -1);
      }
      onChange(nextOpt.value);
    },
    [filteredLen, filteredOptions, isLoopingDrum, onChange, options, selectedIndex, value]
  );

  const animateDrumTo = useCallback(
    (targetPos: number, commit = true, dirHint?: 1 | -1, closeAfter = false) => {
      stopDrumAnim();
      const clampedTarget = isLoopingDrum
        ? targetPos
        : clamp(targetPos, 0, Math.max(0, filteredLen - 1));

      if (prefersReduced) {
        drumPosMV.set(clampedTarget);
        setDrumFloat(clampedTarget);
        if (commit) commitFilteredIndex(clampedTarget, dirHint);
        if (closeAfter) closeDrum();
        return;
      }

      if (commit) commitFilteredIndex(clampedTarget, dirHint);

      activeAnimationRef.current = animate(drumPosMV, clampedTarget, {
        type: 'spring',
        stiffness: 420,
        damping: 32,
        mass: 0.72,
      });

      if (closeAfter) {
        if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = window.setTimeout(() => {
          closeDrum();
          triggerRef.current?.focus({ preventScroll: true });
        }, 155);
      }
    },
    [closeDrum, commitFilteredIndex, drumPosMV, filteredLen, isLoopingDrum, prefersReduced, stopDrumAnim]
  );

  // Step via open drum's controls / wheel / arrows
  const stepDrum = useCallback(
    (delta: number) => {
      if (filteredLen <= 0) return;
      const base = Math.round(drumPosMV.get());
      const next = base + delta;
      if (!isLoopingDrum) {
        const clamped = clamp(next, 0, filteredLen - 1);
        if (clamped === base) {
          // Subtle elastic bounce at ends of small list
          if (!prefersReduced) {
            stopDrumAnim();
            activeAnimationRef.current = animate(drumPosMV, clamped + Math.sign(delta) * 0.22, {
              type: 'spring',
              stiffness: 520,
              damping: 18,
              onComplete: () => {
                activeAnimationRef.current = animate(drumPosMV, clamped, {
                  type: 'spring',
                  stiffness: 420,
                  damping: 26,
                });
              },
            });
          }
          return;
        }
        animateDrumTo(clamped, true, delta > 0 ? 1 : -1);
        return;
      }
      animateDrumTo(next, true, delta > 0 ? 1 : -1);
    },
    [animateDrumTo, drumPosMV, filteredLen, isLoopingDrum, prefersReduced, stopDrumAnim]
  );

  // Step via closed capsule attached ▲ / ▼ buttons (NO popover needed!)
  const stepClosed = useCallback(
    (delta: 1 | -1) => {
      if (totalCount <= 1) return;
      const next = canLoopOuter
        ? wrapIndex(selectedIndex + delta, totalCount)
        : clamp(selectedIndex + delta, 0, totalCount - 1);
      if (next === selectedIndex) {
        triggerEdgeBump(delta);
        return;
      }
      setRollDirection(delta);
      const nextOpt = options[next];
      if (nextOpt) onChange(nextOpt.value);
    },
    [canLoopOuter, onChange, options, selectedIndex, totalCount, triggerEdgeBump]
  );

  // Wheel handler attached ONLY while drum is open (passive: false)
  useEffect(() => {
    if (!isOpen) return;
    const drumEl = drumRef.current;
    if (!drumEl) return;

    const handleWheel = (e: WheelEvent) => {
      if (filteredLen <= 0) return;
      e.preventDefault();
      e.stopPropagation();

      let deltaY = e.deltaY;
      if (e.deltaMode === 1) deltaY *= 24;
      else if (e.deltaMode === 2) deltaY *= 180;

      wheelAccumRef.current += deltaY;
      const threshold = Math.abs(deltaY) >= 50 ? 48 : WHEEL_STEP_THRESHOLD;

      if (Math.abs(wheelAccumRef.current) >= threshold) {
        const rawSteps = Math.trunc(wheelAccumRef.current / threshold);
        const clampedSteps = clamp(rawSteps, -2, 2);
        wheelAccumRef.current -= rawSteps * threshold;
        stepDrum(clampedSteps);
      }
    };

    drumEl.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      drumEl.removeEventListener('wheel', handleWheel);
    };
  }, [isOpen, filteredLen, stepDrum]);

  // Pointer drag + flick momentum inside open drum
  const handleDrumPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (filteredLen <= 1) return;
    stopDrumAnim();
    clearTimers();
    didDragRef.current = false;
    const now = performance.now();
    dragRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startPos: drumPosMV.get(),
      lastY: e.clientY,
      lastTime: now,
      velocity: 0,
      moved: false,
      captured: false,
    };
  };

  const handleDrumPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;

    const dy = e.clientY - drag.startY;
    if (!drag.moved && Math.abs(dy) >= 6) {
      drag.moved = true;
      didDragRef.current = true;
      if (!drag.captured) {
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.captured = true;
        } catch {
          // Ignore if browser already released capture
        }
      }
    }
    if (!drag.moved) return;

    const now = performance.now();
    const dt = Math.max(1, now - drag.lastTime);
    const frameDeltaItems = -(e.clientY - drag.lastY) / SLOT_HEIGHT;
    drag.velocity = drag.velocity * 0.55 + (frameDeltaItems / dt) * 0.45;
    drag.lastY = e.clientY;
    drag.lastTime = now;

    let nextPos = drag.startPos - dy / SLOT_HEIGHT;
    if (!isLoopingDrum) {
      const maxIdx = Math.max(0, filteredLen - 1);
      if (nextPos < 0) nextPos = nextPos * 0.24;
      else if (nextPos > maxIdx) nextPos = maxIdx + (nextPos - maxIdx) * 0.24;
    }
    drumPosMV.set(nextPos);
  };

  const handleDrumPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (drag.captured && e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragRef.current = null;

    if (!drag.moved) return;

    const current = drumPosMV.get();
    const projected = current + clamp(drag.velocity * 145, -4, 4);
    const snapped = isLoopingDrum
      ? Math.round(projected)
      : clamp(Math.round(projected), 0, Math.max(0, filteredLen - 1));
    const dirHint: 1 | -1 = snapped >= Math.round(drag.startPos) ? 1 : -1;
    animateDrumTo(snapped, true, dirHint);
    window.setTimeout(() => {
      didDragRef.current = false;
    }, 60);
  };

  const handleSlotClick = (slotOffset: number, optIndex: number, optValue: T) => {
    if (didDragRef.current) return;
    if (slotOffset === 0) {
      setRollDirection(1);
      onChange(optValue);
      closeDrum();
      triggerRef.current?.focus({ preventScroll: true });
      return;
    }
    const targetPos = isLoopingDrum
      ? Math.round(drumPosMV.get()) + slotOffset
      : optIndex;
    animateDrumTo(targetPos, true, slotOffset > 0 ? 1 : -1, true);
  };

  const handleClosedKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      stepClosed(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      stepClosed(-1);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setIsOpen((prev) => !prev);
    }
  };

  const handleDrumKeyDown = (e: ReactKeyboardEvent<HTMLDivElement | HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      stepDrum(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      stepDrum(-1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (filteredLen > 0) {
        const idx = isLoopingDrum
          ? wrapIndex(Math.round(drumPosMV.get()), filteredLen)
          : clamp(Math.round(drumPosMV.get()), 0, filteredLen - 1);
        const opt = filteredOptions[idx];
        if (opt) onChange(opt.value);
      }
      closeDrum();
      triggerRef.current?.focus({ preventScroll: true });
    }
  };

  // Compute visible 3D drum slots (buffered -3..+3 so wrapping/dragging never pops)
  const renderedSlots = useMemo(() => {
    if (filteredLen === 0) return [];
    const centerInt = Math.round(drumFloat);
    const slots: Array<{
      key: string;
      optIndex: number;
      option: WheelSelectOption<T>;
      offset: number;
      discreteOffset: number;
    }> = [];

    if (isLoopingDrum) {
      for (let d = -3; d <= 3; d += 1) {
        const virtualIdx = centerInt + d;
        const optIdx = wrapIndex(virtualIdx, filteredLen);
        const offset = virtualIdx - drumFloat;
        slots.push({
          key: `v-${virtualIdx}-${filteredOptions[optIdx].value}`,
          optIndex: optIdx,
          option: filteredOptions[optIdx],
          offset,
          discreteOffset: d,
        });
      }
    } else {
      for (let idx = 0; idx < filteredLen; idx += 1) {
        const offset = idx - drumFloat;
        if (Math.abs(offset) <= 3.5) {
          slots.push({
            key: `b-${filteredOptions[idx].value}`,
            optIndex: idx,
            option: filteredOptions[idx],
            offset,
            discreteOffset: idx - centerInt,
          });
        }
      }
    }
    return slots;
  }, [drumFloat, filteredLen, filteredOptions, isLoopingDrum]);

  const activeDisplayIdx = useMemo(() => {
    if (filteredLen === 0) return 0;
    return isLoopingDrum
      ? wrapIndex(Math.round(drumFloat), filteredLen)
      : clamp(Math.round(drumFloat), 0, filteredLen - 1);
  }, [drumFloat, filteredLen, isLoopingDrum]);

  const heightClass = size === 'sm' ? 'h-9' : 'h-10';
  const prevDisabled = totalCount <= 1 || (!canLoopOuter && selectedIndex <= 0);
  const nextDisabled = totalCount <= 1 || (!canLoopOuter && selectedIndex >= totalCount - 1);

  return (
    <div
      ref={containerRef}
      dir={isFa ? 'rtl' : 'ltr'}
      className={`cardora-wheel-capsule relative inline-flex ${heightClass} ${className} shrink-0 items-stretch overflow-hidden rounded-full border border-[#1A1715]/15 bg-[#FFFDF9] text-[#1A1715] transition-[border-color,box-shadow] duration-200 hover:border-[#B45309]/50 focus-within:border-[#B45309] focus-within:ring-2 focus-within:ring-[#B45309]/25 dark:border-white/15 dark:bg-[#0a0d14]/90 dark:text-white dark:hover:border-[#facc15]/55 dark:focus-within:border-[#facc15] dark:focus-within:ring-[#facc15]/25 ${
        isOpen ? 'border-[#B45309] dark:border-[#facc15]' : ''
      }`}
    >
      {/* Main clickable trigger area with 3D rolling text window */}
      <motion.button
        id={id}
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-label={ariaLabel || selectedLabel}
        title={selectedLabel}
        onClick={() => setIsOpen((prev) => !prev)}
        onKeyDown={handleClosedKeyDown}
        animate={
          edgeBump !== 0 && !prefersReduced
            ? { y: edgeBump * 2.5 }
            : { y: 0 }
        }
        transition={{ type: 'spring', stiffness: 520, damping: 22 }}
        className="group relative flex min-w-0 flex-1 items-center px-3.5 text-start text-xs font-medium cursor-pointer focus:outline-none"
      >
        <span
          className="relative flex h-full w-full items-center overflow-hidden"
          style={{ perspective: '360px' }}
        >
          <AnimatePresence mode="popLayout" initial={false} custom={rollDirection}>
            <motion.span
              key={String(value)}
              custom={rollDirection}
              variants={{
                enter: (dir: 1 | -1) =>
                  prefersReduced
                    ? { opacity: 0 }
                    : { rotateX: dir * -58, y: dir * 12, opacity: 0 },
                center: { rotateX: 0, y: 0, opacity: 1 },
                exit: (dir: 1 | -1) =>
                  prefersReduced
                    ? { opacity: 0 }
                    : { rotateX: dir * 58, y: dir * -12, opacity: 0 },
              }}
              initial="enter"
              animate="center"
              exit="exit"
              transition={
                prefersReduced
                  ? { duration: 0.12 }
                  : { duration: 0.24, ease: [0.22, 1, 0.36, 1] }
              }
              style={{ transformOrigin: 'center center' }}
              className="block w-full truncate text-[#1A1715] group-hover:text-[#92400E] dark:text-white dark:group-hover:text-[#fef08a] transition-colors"
            >
              {selectedLabel}
            </motion.span>
          </AnimatePresence>
        </span>
      </motion.button>

      {/* Attached Up / Down stepper micro-buttons */}
      <div className="flex w-7 shrink-0 flex-col border-s border-[#1A1715]/12 dark:border-white/12 sm:w-8">
        <button
          type="button"
          tabIndex={-1}
          disabled={prevDisabled}
          onClick={(e) => {
            e.stopPropagation();
            stepClosed(-1);
          }}
          aria-label={isFa ? 'گزینه قبلی' : 'Previous option'}
          className="tactile-btn-sm flex h-1/2 w-full items-center justify-center border-b border-[#1A1715]/8 text-[#625B54] hover:bg-[#FEF3C7]/85 hover:text-[#B45309] disabled:cursor-not-allowed disabled:opacity-30 dark:border-white/[0.08] dark:text-white/60 dark:hover:bg-[#facc15]/15 dark:hover:text-[#fde047] cursor-pointer focus:outline-none"
        >
          <ChevronUp className="h-3 w-3" strokeWidth={2.5} aria-hidden="true" />
        </button>
        <button
          type="button"
          tabIndex={-1}
          disabled={nextDisabled}
          onClick={(e) => {
            e.stopPropagation();
            stepClosed(1);
          }}
          aria-label={isFa ? 'گزینه بعدی' : 'Next option'}
          className="tactile-btn-sm flex h-1/2 w-full items-center justify-center text-[#625B54] hover:bg-[#FEF3C7]/85 hover:text-[#B45309] disabled:cursor-not-allowed disabled:opacity-30 dark:text-white/60 dark:hover:bg-[#facc15]/15 dark:hover:text-[#fde047] cursor-pointer focus:outline-none"
        >
          <ChevronDown className="h-3 w-3" strokeWidth={2.5} aria-hidden="true" />
        </button>
      </div>

      {/* Open State: Floating 3D Cylindrical Drum Popover via Portal */}
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {isOpen && (
              <motion.div
                ref={popoverRef}
                dir={isFa ? 'rtl' : 'ltr'}
                role="listbox"
                aria-label={ariaLabel || selectedLabel}
                initial={
                  prefersReduced
                    ? { opacity: 0 }
                    : {
                        opacity: 0,
                        scale: 0.94,
                        y: popoverCoords.placement === 'bottom' ? -6 : 6,
                      }
                }
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={
                  prefersReduced
                    ? { opacity: 0 }
                    : {
                        opacity: 0,
                        scale: 0.95,
                        y: popoverCoords.placement === 'bottom' ? -4 : 4,
                      }
                }
                transition={
                  prefersReduced
                    ? { duration: 0.12 }
                    : { type: 'spring', stiffness: 420, damping: 30, mass: 0.75 }
                }
                style={{
                  position: 'fixed',
                  top: popoverCoords.top,
                  left: popoverCoords.left,
                  width: popoverCoords.width,
                  transformOrigin:
                    popoverCoords.placement === 'bottom' ? 'top center' : 'bottom center',
                }}
                className="cardora-wheel-drum-popover z-[80] overflow-hidden rounded-2xl border border-[#1A1715]/16 bg-[#FFFDF9]/98 text-[#1A1715] dark:border-white/15 dark:bg-[#0a0d14]/96 dark:text-white"
              >
                {/* Slim Header Bar: Quick Filter (>= 8 items) + Counter Pill (English digits) */}
                {(showFilter || totalCount >= 5) && (
                  <div className="flex items-center gap-2 border-b border-[#1A1715]/10 px-2.5 py-2 dark:border-white/10">
                    {showFilter ? (
                      <div className="relative flex min-w-0 flex-1 items-center">
                        <Search
                          className="pointer-events-none absolute start-2.5 h-3.5 w-3.5 text-[#B45309] dark:text-[#fde047]"
                          aria-hidden="true"
                        />
                        <input
                          ref={filterInputRef}
                          type="text"
                          value={filterText}
                          onChange={(e) => setFilterText(e.target.value)}
                          onKeyDown={handleDrumKeyDown}
                          placeholder={isFa ? 'فیلتر...' : 'Filter...'}
                          aria-label={isFa ? 'فیلتر گزینه‌ها' : 'Filter options'}
                          className="h-7 w-full rounded-full border border-[#1A1715]/12 bg-[#F1ECE1]/70 ps-8 pe-6 text-[11px] text-[#1A1715] placeholder:text-[#8A8177] focus:border-[#B45309] focus:outline-none dark:border-white/12 dark:bg-white/[0.06] dark:text-white dark:placeholder:text-white/45 dark:focus:border-[#facc15]"
                        />
                        {filterText && (
                          <button
                            type="button"
                            onClick={() => {
                              setFilterText('');
                              filterInputRef.current?.focus();
                            }}
                            aria-label={isFa ? 'پاک کردن فیلتر' : 'Clear filter'}
                            className="tactile-btn-sm absolute end-1.5 flex h-4 w-4 items-center justify-center rounded-full text-[#625B54] hover:text-[#1A1715] dark:text-white/55 dark:hover:text-white cursor-pointer"
                          >
                            <X className="h-3 w-3" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    ) : (
                      <span className="min-w-0 flex-1 truncate px-1 text-[11px] font-medium text-[#625B54] dark:text-white/60">
                        {ariaLabel || (isFa ? 'انتخاب کنید' : 'Select')}
                      </span>
                    )}

                    <span className="shrink-0 rounded-full border border-[#B45309]/25 bg-[#FEF3C7]/85 px-2 py-0.5 font-mono-nums text-[10px] font-semibold text-[#92400E] dark:border-[#fde047]/35 dark:bg-[#facc15]/12 dark:text-[#fef08a]">
                      {filteredLen > 0 ? `${activeDisplayIdx + 1} / ${filteredLen}` : `0 / ${totalCount}`}
                    </span>
                  </div>
                )}

                {/* Top Drum Micro-Step Button */}
                <button
                  type="button"
                  onClick={() => stepDrum(-1)}
                  disabled={filteredLen <= 1 || (!isLoopingDrum && activeDisplayIdx <= 0)}
                  aria-label={isFa ? 'بالا' : 'Scroll up'}
                  className="tactile-btn-sm flex h-6 w-full items-center justify-center text-[#625B54]/80 hover:bg-[#FEF3C7]/60 hover:text-[#B45309] disabled:cursor-not-allowed disabled:opacity-25 dark:text-white/50 dark:hover:bg-white/[0.06] dark:hover:text-[#fde047] cursor-pointer focus:outline-none"
                >
                  <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                </button>

                {/* True 3D Curved Cylindrical Drum Viewport (5 visible slots: -2,-1,0,+1,+2) */}
                <div
                  ref={drumRef}
                  tabIndex={0}
                  onKeyDown={handleDrumKeyDown}
                  onPointerDown={handleDrumPointerDown}
                  onPointerMove={handleDrumPointerMove}
                  onPointerUp={handleDrumPointerUp}
                  onPointerCancel={handleDrumPointerUp}
                  style={{
                    height: DRUM_VIEWPORT_HEIGHT,
                    perspective: '520px',
                    WebkitPerspective: '520px',
                  }}
                  className="relative w-full select-none overflow-hidden touch-none cursor-grab active:cursor-grabbing focus:outline-none"
                >
                  {/* Luminous recessed center selection band */}
                  <div
                    aria-hidden="true"
                    style={{ height: SLOT_HEIGHT }}
                    className="pointer-events-none absolute inset-x-2 top-1/2 -translate-y-1/2 rounded-xl border-y border-[#B45309]/35 bg-[#FEF3C7]/75 dark:border-[#facc15]/45 dark:bg-[#facc15]/[0.09] shadow-[inset_0_1px_0_rgba(255,255,255,0.65)] dark:shadow-[inset_0_1px_0_rgba(253,224,71,0.12)]"
                  />

                  {filteredLen === 0 ? (
                    <div className="flex h-full items-center justify-center px-4 text-center text-xs text-[#625B54] dark:text-white/55">
                      {isFa ? 'نتیجه‌ای یافت نشد' : 'No matching options'}
                    </div>
                  ) : (
                    <div
                      className="relative h-full w-full"
                      style={{ transformStyle: 'preserve-3d' }}
                    >
                      {renderedSlots.map((slot) => {
                        const absOff = Math.abs(slot.offset);
                        const isCenter = absOff < 0.42;
                        const rotateX = prefersReduced ? 0 : clamp(-slot.offset * 26, -64, 64);
                        const translateY = prefersReduced
                          ? slot.offset * SLOT_HEIGHT
                          : slot.offset * 33.5 -
                            Math.sign(slot.offset) *
                              Math.pow(Math.min(absOff, 2.6), 1.8) *
                              1.4;
                        const scale = prefersReduced ? 1 : Math.max(0.72, 1 - absOff * 0.095);
                        const opacity = clamp(1 - absOff * 0.37, 0, 1);

                        return (
                          <button
                            key={slot.key}
                            type="button"
                            role="option"
                            aria-selected={slot.option.value === value}
                            title={slot.option.label}
                            onClick={() =>
                              handleSlotClick(slot.discreteOffset, slot.optIndex, slot.option.value)
                            }
                            style={{
                              height: SLOT_HEIGHT,
                              top: '50%',
                              marginTop: -SLOT_HEIGHT / 2,
                              transform: `translate3d(0, ${translateY}px, 0) rotateX(${rotateX}deg) scale(${scale})`,
                              opacity,
                              pointerEvents: absOff > 2.4 ? 'none' : 'auto',
                            }}
                            className={`absolute inset-x-3 flex items-center justify-center rounded-lg px-2.5 text-center text-xs cursor-pointer focus:outline-none ${
                              isCenter
                                ? 'font-semibold text-[#1A1715] dark:text-white'
                                : 'font-normal text-[#625B54] hover:text-[#1A1715] dark:text-white/75 dark:hover:text-white'
                            }`}
                          >
                            <span className="truncate">{slot.option.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Top & Bottom Edge Fade Masks */}
                  <div
                    aria-hidden="true"
                    className="cardora-wheel-fade-top pointer-events-none absolute inset-x-0 top-0 h-11"
                  />
                  <div
                    aria-hidden="true"
                    className="cardora-wheel-fade-bottom pointer-events-none absolute inset-x-0 bottom-0 h-11"
                  />
                </div>

                {/* Bottom Drum Micro-Step Button */}
                <button
                  type="button"
                  onClick={() => stepDrum(1)}
                  disabled={
                    filteredLen <= 1 || (!isLoopingDrum && activeDisplayIdx >= filteredLen - 1)
                  }
                  aria-label={isFa ? 'پایین' : 'Scroll down'}
                  className="tactile-btn-sm flex h-6 w-full items-center justify-center text-[#625B54]/80 hover:bg-[#FEF3C7]/60 hover:text-[#B45309] disabled:cursor-not-allowed disabled:opacity-25 dark:text-white/50 dark:hover:bg-white/[0.06] dark:hover:text-[#fde047] cursor-pointer focus:outline-none"
                >
                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </div>
  );
}
