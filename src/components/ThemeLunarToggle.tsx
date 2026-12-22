import { useEffect, useRef, useState } from 'react';
import {
  animate,
  motion,
  useAnimationFrame,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from 'motion/react';
import type { Lang, Theme } from '../types/vocab';

interface ThemeLunarToggleProps {
  theme: Theme;
  onToggle: () => void;
  lang: Lang;
  className?: string;
}

const DESKTOP_DIMS = { trackW: 64, trackH: 30, pad: 3, knob: 24, travel: 34 };
const MOBILE_DIMS = { trackW: 56, trackH: 26, pad: 3, knob: 20, travel: 30 };

const FRICTION_RATE = 3.2;

function clamp(min: number, max: number, value: number): number {
  return Math.min(max, Math.max(min, value));
}

function getInitialMobile(): boolean {
  if (typeof window === 'undefined') return false;
  return window.innerWidth < 640;
}

// 7 asymmetrical recessed craters so the moon unmistakably rolls at 20-24px
const MOON_CRATERS: Array<{
  top: string;
  left: string;
  w: string;
  h: string;
  opacity: number;
  tilt?: number;
}> = [
  { top: '18%', left: '22%', w: '24%', h: '22%', opacity: 0.9, tilt: -10 },
  { top: '48%', left: '54%', w: '26%', h: '24%', opacity: 0.92, tilt: 12 },
  { top: '58%', left: '20%', w: '16%', h: '15%', opacity: 0.78 },
  { top: '20%', left: '60%', w: '14%', h: '13%', opacity: 0.74 },
  { top: '42%', left: '30%', w: '12%', h: '11%', opacity: 0.65 },
  { top: '72%', left: '44%', w: '11%', h: '10%', opacity: 0.62 },
  { top: '34%', left: '72%', w: '10%', h: '9%', opacity: 0.58 },
];

// Micro golden stars softly emerging on the left rail in Dark Mode
const RAIL_STARS = [
  { top: '24%', left: '16%', size: 2.2, opacity: 0.95 },
  { top: '62%', left: '24%', size: 1.6, opacity: 0.75 },
  { top: '34%', left: '36%', size: 1.8, opacity: 0.85 },
  { top: '68%', left: '42%', size: 1.3, opacity: 0.65 },
];

export function ThemeLunarToggle({
  theme,
  onToggle,
  lang,
  className = '',
}: ThemeLunarToggleProps) {
  const isDark = theme === 'dark';
  const prefersReduced = useReducedMotion();
  const [isMobile, setIsMobile] = useState(getInitialMobile);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 639px)');
    const sync = () => setIsMobile(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  const dims = isMobile ? MOBILE_DIMS : DESKTOP_DIMS;
  const travel = dims.travel;

  const x = useMotionValue(isDark ? travel : 0);
  const rotation = useMotionValue(0);
  const speed = useMotionValue(0);
  const squish = useMotionValue(1);

  const draggingRef = useRef(false);
  const suppressClickRef = useRef(false);
  const prevDarkRef = useRef(isDark);
  const prevTravelRef = useRef(travel);

  // Sync orb x position if viewport crosses sm breakpoint
  useEffect(() => {
    if (prevTravelRef.current !== travel) {
      prevTravelRef.current = travel;
      x.set(isDark ? travel : 0);
    }
  }, [travel, isDark, x]);

  // Animate x & inject rotational spin impulse when theme changes
  useEffect(() => {
    const changed = prevDarkRef.current !== isDark;
    prevDarkRef.current = isDark;
    const targetX = isDark ? travel : 0;

    if (prefersReduced) {
      x.set(targetX);
      speed.set(0);
      squish.set(1);
      return;
    }

    const controls = animate(x, targetX, {
      type: 'spring',
      stiffness: 420,
      damping: 34,
      mass: 0.9,
    });

    if (changed && !draggingRef.current) {
      // Crisp rotational velocity impulse that smoothly decelerates via friction
      speed.set(isDark ? 420 : -420);
    }

    return () => {
      controls.stop();
    };
  }, [isDark, travel, prefersReduced, x, speed, squish]);

  // Zero-idle-CPU animation frame: integrates rotation ONLY while spinning
  useAnimationFrame((_, deltaMs) => {
    if (prefersReduced || draggingRef.current) return;
    const currentSpeed = speed.get();
    if (Math.abs(currentSpeed) < 0.4) {
      if (currentSpeed !== 0) speed.set(0);
      return;
    }
    const dt = Math.min(0.05, deltaMs / 1000);
    rotation.set(rotation.get() + currentSpeed * dt);
    const decayed = currentSpeed * Math.exp(-FRICTION_RATE * dt);
    speed.set(Math.abs(decayed) < 0.4 ? 0 : decayed);
  });

  // Derived visual progress: 0 = Light / Day (Sun), 1 = Dark / Night (Moon)
  const progress = useTransform(x, [0, travel], [0, 1], { clamp: true });

  const trackBg = useTransform(
    progress,
    [0, 1],
    ['#EAE1D0', '#0B1224']
  );

  const trackShadow = useTransform(progress, (p) => {
    if (p < 0.5) {
      const k = 1 - p * 2;
      return `inset 0 2px 5px rgba(26,23,21,${(0.16 * k + 0.08).toFixed(3)}), inset 0 -1px 1px rgba(255,253,249,${(0.85 * k).toFixed(3)}), 0 1px 2px rgba(26,23,21,0.08)`;
    }
    const k = (p - 0.5) * 2;
    return `inset 0 2px 6px rgba(0,0,0,${(0.55 + 0.25 * k).toFixed(3)}), inset 0 -1px 1px rgba(254,240,138,${(0.14 * k).toFixed(3)}), 0 1px 1px rgba(255,255,255,0.08)`;
  });

  const trackBorder = useTransform(
    progress,
    [0, 1],
    ['rgba(180,83,9,0.22)', 'rgba(254,240,138,0.18)']
  );

  const scaleY = useTransform(squish, (s) => 2 - s);
  const starsOpacity = useTransform(progress, [0.2, 0.95], [0, 1], { clamp: true });
  const sunriseOpacity = useTransform(progress, [0, 0.75], [1, 0], { clamp: true });
  const sunOpacity = useTransform(progress, [0.05, 0.95], [1, 0], { clamp: true });
  const moonOpacity = useTransform(progress, [0.05, 0.95], [0, 1], { clamp: true });

  const orbShadow = useTransform(progress, (p) => {
    const sunAlpha = (1 - p) * 0.48;
    const moonAlpha = p * 0.42;
    return `0 2px 5px rgba(0,0,0,${(0.22 + 0.24 * p).toFixed(3)}), 0 0 ${Math.round(8 + (1 - p) * 6)}px rgba(217,119,6,${sunAlpha.toFixed(3)}), 0 0 ${Math.round(p * 10)}px rgba(245,243,236,${moonAlpha.toFixed(3)})`;
  });

  const ariaLabel = isDark
    ? lang === 'fa'
      ? 'تغییر به حالت روشن'
      : 'Switch to Light Mode'
    : lang === 'fa'
    ? 'تغییر به حالت تاریک'
    : 'Switch to Dark Mode';

  const handleClick = () => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    onToggle();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onToggle();
    } else if (e.key === 'ArrowLeft' && isDark) {
      e.preventDefault();
      onToggle();
    } else if (e.key === 'ArrowRight' && !isDark) {
      e.preventDefault();
      onToggle();
    }
  };

  return (
    <div dir="ltr" className={`relative inline-flex shrink-0 items-center ${className}`}>
      <motion.button
        type="button"
        role="switch"
        aria-checked={isDark}
        aria-label={ariaLabel}
        title={ariaLabel}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
        style={{
          width: dims.trackW,
          height: dims.trackH,
          padding: dims.pad,
          backgroundColor: trackBg,
          boxShadow: trackShadow,
          borderColor: trackBorder,
        }}
        className="relative flex shrink-0 cursor-pointer items-center rounded-full border select-none touch-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#facc15]"
      >
        {/* Subtle warm sunrise shimmer on the right side in Light Mode */}
        <motion.span
          aria-hidden="true"
          style={{ opacity: sunriseOpacity }}
          className="pointer-events-none absolute inset-y-0 right-0 w-[62%] rounded-e-full bg-[radial-gradient(ellipse_at_78%_52%,rgba(245,158,11,0.34),rgba(254,243,199,0.22)_52%,transparent_80%)]"
        />

        {/* Micro golden stars fading in on the left side in Dark Mode */}
        <motion.span
          aria-hidden="true"
          style={{ opacity: starsOpacity }}
          className="pointer-events-none absolute inset-0"
        >
          {RAIL_STARS.map((star, idx) => (
            <span
              key={idx}
              style={{
                top: star.top,
                left: star.left,
                width: star.size,
                height: star.size,
                opacity: star.opacity,
              }}
              className="absolute rounded-full bg-[#fef08a] shadow-[0_0_4px_rgba(254,240,138,0.9)]"
            />
          ))}
        </motion.span>

        {/* Curved recessed liquid-glass rail reflection */}
        <span aria-hidden="true" className="lunar-rail-gloss" />

        {/* Physics-driven draggable rolling Moon / Sun orb */}
        <motion.span
          drag={prefersReduced ? false : 'x'}
          dragConstraints={{ left: 0, right: travel }}
          dragElastic={0.05}
          dragMomentum={false}
          onDragStart={() => {
            draggingRef.current = true;
            suppressClickRef.current = false;
            speed.set(0);
          }}
          onDrag={(_, info) => {
            if (Math.abs(info.offset.x) > 3) {
              suppressClickRef.current = true;
            }
            rotation.set(rotation.get() + info.delta.x * 3.8);
            squish.set(1 + clamp(0, 0.08, Math.abs(info.delta.x) * 0.012));
          }}
          onDragEnd={(_, info) => {
            draggingRef.current = false;
            animate(squish, 1, {
              type: 'spring',
              stiffness: 520,
              damping: 26,
            });
            const handoff = clamp(-520, 520, speed.get() + info.velocity.x * 0.85);
            speed.set(handoff);

            const targetDark = x.get() >= travel / 2;
            if (targetDark !== isDark) {
              onToggle();
            } else {
              animate(x, targetDark ? travel : 0, {
                type: 'spring',
                stiffness: 420,
                damping: 34,
                mass: 0.9,
              });
            }

            // Reset accidental click suppression after pointerup finishes
            window.setTimeout(() => {
              suppressClickRef.current = false;
            }, 60);
          }}
          style={{
            x,
            width: dims.knob,
            height: dims.knob,
            scaleX: squish,
            scaleY,
            boxShadow: orbShadow,
          }}
          className="relative z-10 block shrink-0 cursor-grab rounded-full active:cursor-grabbing"
        >
          {/* Rotating Celestial Sphere */}
          <motion.span
            aria-hidden="true"
            style={{ rotate: rotation }}
            className="celestial-orb pointer-events-none relative block h-full w-full overflow-hidden rounded-full"
          >
            {/* Light / Day Surface: Warm Antique-Gold Sun */}
            <motion.span
              style={{ opacity: sunOpacity }}
              className="celestial-sun absolute inset-0 rounded-full"
            >
              {/* Delicate concentric inner solar highlight ring so spin is subtly felt */}
              <span className="absolute inset-[18%] rounded-full border border-white/35" />
              <span className="absolute top-[16%] left-[26%] h-[22%] w-[26%] rounded-full bg-white/45 blur-[1px]" />
              <span className="absolute bottom-[18%] right-[20%] h-[14%] w-[16%] rounded-full bg-[#fef08a]/50 blur-[0.8px]" />
            </motion.span>

            {/* Dark / Night Surface: Cratered Lunar Sphere */}
            <motion.span
              style={{ opacity: moonOpacity }}
              className="celestial-moon absolute inset-0 rounded-full"
            >
              {/* Subtle lunar mare shading */}
              <span className="absolute top-[14%] left-[44%] h-[42%] w-[46%] rounded-full bg-[#68645B]/28 blur-[1.2px]" />
              <span className="absolute bottom-[10%] left-[8%] h-[34%] w-[38%] rounded-full bg-[#7A756A]/22 blur-[1px]" />
              {/* Realistic recessed craters with dark inner shadow & lit rim */}
              {MOON_CRATERS.map((c, idx) => (
                <span
                  key={idx}
                  style={{
                    top: c.top,
                    left: c.left,
                    width: c.w,
                    height: c.h,
                    opacity: c.opacity,
                    transform: c.tilt ? `rotate(${c.tilt}deg)` : undefined,
                  }}
                  className="moon-crater absolute rounded-full"
                />
              ))}
            </motion.span>
          </motion.span>

          {/* Fixed Overhead Glass Dome Sheen (does NOT rotate) */}
          <span aria-hidden="true" className="celestial-sheen" />
        </motion.span>
      </motion.button>
    </div>
  );
}
