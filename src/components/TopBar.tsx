import { useEffect, useRef, useState } from 'react';
import { Globe } from 'lucide-react';
import type { Lang } from '../types/vocab';
import { translations } from '../lib/i18n';

interface TopBarProps {
  lang: Lang;
  onToggleLang: () => void;
  currentUser: string | null;
  onLogout: () => void;
}

interface RainGrain {
  x: number;
  y: number;
  vy: number;
  vx: number;
  size: number;
  alpha: number;
  hue: string;
  spark: boolean;
}

export function TopBar({ lang, onToggleLang, currentUser, onLogout }: TopBarProps) {
  const t = translations[lang];
  const isRtl = lang === 'fa';

  const [barHovered, setBarHovered] = useState(false);
  const [logoutHovered, setLogoutHovered] = useState(false);

  // Smooth bottom-to-top golden fill level (0..1) synced with falling golden dust
  const [goldFill, setGoldFill] = useState(0);
  const barHoveredRef = useRef(false);
  const goldFillRef = useRef(0);
  const brandWrapRef = useRef<HTMLAnchorElement | null>(null);
  const rainCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    barHoveredRef.current = barHovered;
  }, [barHovered]);

  // Retina golden stardust pouring onto "Cardio Vocab" while filling the letters from bottom to top
  useEffect(() => {
    const canvas = rainCanvasRef.current;
    const host = brandWrapRef.current;
    if (!canvas || !host) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced) {
      setGoldFill(barHovered ? 1 : 0);
      return;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const grains: RainGrain[] = [];
    const hues = ['#fefce8', '#fef08a', '#fde047', '#facc15', '#f59e0b'];
    let rafId = 0;
    let lastTime = performance.now();
    let spawnAcc = 0;

    const syncSize = () => {
      const w = Math.max(120, host.clientWidth + 16);
      const h = Math.max(40, host.clientHeight + 14);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      return { w, h };
    };

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const { w, h } = syncSize();
      const hovering = barHoveredRef.current;

      // Advance or gently drain the golden fill level of "Cardio Vocab"
      const target = hovering ? 1 : 0;
      const rate = hovering ? 0.85 : 1.5;
      const prevFill = goldFillRef.current;
      let nextFill = prevFill;
      if (prevFill < target) {
        nextFill = Math.min(1, prevFill + rate * dt);
      } else if (prevFill > target) {
        nextFill = Math.max(0, prevFill - rate * dt);
      }
      if (Math.abs(nextFill - prevFill) > 0.002) {
        goldFillRef.current = nextFill;
        setGoldFill(nextFill);
      }

      // Spawn delicate golden stardust grains raining down from above onto the brand letters
      if (hovering) {
        spawnAcc += dt * 46;
        while (spawnAcc >= 1) {
          spawnAcc -= 1;
          if (grains.length < 72) {
            grains.push({
              x: 10 + Math.random() * (w - 20),
              y: -2 - Math.random() * 6,
              vy: 28 + Math.random() * 34,
              vx: (Math.random() - 0.5) * 9,
              size: 0.75 + Math.random() * 1.4,
              alpha: 0.55 + Math.random() * 0.45,
              hue: hues[Math.floor(Math.random() * hues.length)],
              spark: false,
            });
          }
        }
      }

      ctx.clearRect(0, 0, w, h);

      // Compute current fill surface Y inside the brand area so grains sparkle as they land!
      const textTopY = h * 0.24;
      const textBottomY = h * 0.8;
      const surfaceY = textBottomY - goldFillRef.current * (textBottomY - textTopY);

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';

      for (let i = grains.length - 1; i >= 0; i--) {
        const g = grains[i];
        g.x += g.vx * dt;
        g.y += g.vy * dt;

        if (g.spark) {
          g.vy += 42 * dt; // subtle gravity on bounce micro-spark
          g.alpha -= 2.4 * dt;
        } else if (g.y >= surfaceY && goldFillRef.current > 0.04) {
          // Grain landed on the rising gold fill — turn into a tiny shimmer splash!
          g.spark = true;
          g.vy = -10 - Math.random() * 14;
          g.vx = (Math.random() - 0.5) * 28;
          g.size *= 0.85;
        } else if (g.y > h + 4) {
          grains.splice(i, 1);
          continue;
        }

        if (g.alpha <= 0.02) {
          grains.splice(i, 1);
          continue;
        }

        // Outer warm golden shimmer
        ctx.globalAlpha = g.alpha * 0.35;
        ctx.fillStyle = g.hue;
        ctx.beginPath();
        ctx.arc(g.x, g.y, g.size * 2.5, 0, Math.PI * 2);
        ctx.fill();

        // Crisp pinpoint golden dust grain
        ctx.globalAlpha = g.alpha;
        ctx.fillStyle = '#fefce8';
        ctx.beginPath();
        ctx.arc(g.x, g.y, g.size, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();

      // Keep animating only while hovered, draining, or grains remain on screen
      if (hovering || goldFillRef.current > 0.002 || grains.length > 0) {
        rafId = requestAnimationFrame(tick);
      } else {
        rafId = 0;
      }
    };

    if (barHovered || goldFillRef.current > 0.002) {
      rafId = requestAnimationFrame(tick);
    }

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [barHovered]);

  const fillTopInset = ((1 - goldFill) * 100).toFixed(1);

  return (
    <header className="fixed inset-x-0 top-0 z-50 px-3 py-3 sm:px-6 sm:py-4 pointer-events-none">
      <div
        onMouseEnter={() => setBarHovered(true)}
        onMouseLeave={() => setBarHovered(false)}
        className={`liquid-glass pointer-events-auto relative mx-auto flex w-full max-w-5xl items-center justify-between gap-2 sm:gap-6 rounded-full bg-black/50 px-3.5 py-2 sm:px-6 sm:py-2.5 transition-[box-shadow,background-color] duration-500 ${
          barHovered
            ? 'bg-black/65 shadow-[0_0_28px_rgba(250,204,21,0.28),0_0_64px_rgba(245,158,11,0.14),inset_0_1px_1.5px_rgba(254,240,138,0.45)]'
            : ''
        }`}
      >
        {/* Subtle warm golden perimeter aura glowing softly when hovering the top bar */}
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 rounded-full transition-opacity duration-500 ${
            barHovered ? 'opacity-100' : 'opacity-0'
          }`}
          style={{
            boxShadow:
              'inset 0 0 22px rgba(250, 204, 21, 0.16), inset 0 1px 0 rgba(254, 240, 138, 0.5)',
          }}
        />

        {/* Zone 1: Brand Wordmark with falling golden dust + bottom-up molten gold fill */}
        <a
          ref={brandWrapRef}
          href="#orbit-stage"
          className="relative flex min-w-0 items-center gap-2 sm:gap-2.5 py-0.5 text-sm sm:text-base font-semibold tracking-tight text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#facc15] rounded-full"
        >
          {/* Retina mini-canvas pouring golden dust down onto "Cardio Vocab" */}
          <canvas
            ref={rainCanvasRef}
            aria-hidden="true"
            className="pointer-events-none absolute -inset-x-2 -inset-y-2 z-20 h-[calc(100%+16px)] w-[calc(100%+16px)]"
          />

          <Globe
            className={`relative z-10 h-4 w-4 sm:h-5 sm:w-5 shrink-0 transition-all duration-500 ${
              barHovered
                ? 'text-[#fde047] drop-shadow-[0_0_10px_rgba(250,204,21,0.85)]'
                : 'text-white'
            }`}
            aria-hidden="true"
          />

          <span className="relative z-10 inline-block truncate text-[15px] sm:text-lg font-semibold tracking-tight">
            {/* Base crisp white wordmark */}
            <span className="text-white">{t.brandName}</span>

            {/* Rising molten-gold fill layer revealed progressively from bottom to top */}
            <span
              aria-hidden="true"
              style={{
                clipPath: `inset(${fillTopInset}% 0 0 0)`,
                filter:
                  goldFill > 0.05
                    ? `drop-shadow(0 0 ${Math.round(4 + goldFill * 8)}px rgba(250,204,21,0.65))`
                    : 'none',
              }}
              className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#f59e0b] via-[#fde047] to-[#fefce8] bg-clip-text text-transparent"
            >
              {t.brandName}
            </span>
          </span>
        </a>

        {/* Zone 2: Clean single-line navigation links */}
        {currentUser ? (
          <nav
            aria-label="Primary"
            className="relative z-10 hidden md:flex items-center gap-7 text-sm font-medium text-white/75"
          >
            <a
              href="#orbit-stage"
              className="hover:text-[#fef08a] transition-colors whitespace-nowrap shrink-0"
            >
              {t.navOrbit}
            </a>
            <a
              href="#study-section"
              className="hover:text-[#fef08a] transition-colors whitespace-nowrap shrink-0"
            >
              {t.navStudy}
            </a>
            <a
              href="#add-section"
              className="hover:text-[#fef08a] transition-colors whitespace-nowrap shrink-0"
            >
              {t.navAdd}
            </a>
            <a
              href="#library-section"
              className="hover:text-[#fef08a] transition-colors whitespace-nowrap shrink-0"
            >
              {t.navLibrary}
            </a>
          </nav>
        ) : (
          <div className="hidden md:block" />
        )}

        {/* Zone 3: Language Switcher (EN / FA) always reachable + Primary Logout action */}
        <div className="relative z-10 flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={onToggleLang}
            aria-label={lang === 'fa' ? 'Switch language to English (EN)' : 'Switch language to Persian (FA)'}
            dir="ltr"
            className="liquid-glass inline-flex items-center gap-1 rounded-full bg-white/[0.06] px-2.5 py-1.5 sm:px-3 sm:py-2 text-[10px] sm:text-[11px] font-semibold tracking-wider text-white/70 hover:bg-white/[0.12] active:scale-[0.98] transition-all whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#facc15]"
          >
            <span
              className={`transition-colors ${
                lang === 'en' ? 'text-[#fef08a]' : 'text-white/40'
              }`}
            >
              EN
            </span>
            <span aria-hidden="true" className="text-white/25">
              /
            </span>
            <span
              className={`transition-colors ${
                lang === 'fa' ? 'text-[#fef08a]' : 'text-white/40'
              }`}
            >
              FA
            </span>
          </button>

          {currentUser && (
            <button
              type="button"
              onClick={onLogout}
              onMouseEnter={() => setLogoutHovered(true)}
              onMouseLeave={() => setLogoutHovered(false)}
              onFocus={() => setLogoutHovered(true)}
              onBlur={() => setLogoutHovered(false)}
              className={`liquid-glass group relative inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-3 py-1.5 sm:px-4 sm:py-2 text-[11px] sm:text-xs font-medium text-white hover:bg-white/[0.12] active:scale-[0.98] transition-all whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#facc15] ${
                logoutHovered
                  ? 'shadow-[0_0_20px_rgba(250,204,21,0.28)]'
                  : ''
              }`}
            >
              {/* Two-part Logout Icon: stationary door + launchable kinetic arrow */}
              <span
                aria-hidden="true"
                className="relative inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center overflow-visible"
              >
                {/* Stationary Door Frame */}
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.1"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className={`h-3.5 w-3.5 transition-colors duration-200 ${
                    logoutHovered ? 'text-white/65' : 'text-white'
                  } ${isRtl ? '-scale-x-100' : ''}`}
                >
                  <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                </svg>

                {/* Launchable Arrow that shoots straight across the Logout text! */}
                <span
                  className={`pointer-events-none absolute inset-0 inline-flex items-center justify-center ${
                    logoutHovered
                      ? isRtl
                        ? 'text-[#fde047] drop-shadow-[0_0_6px_rgba(250,204,21,0.95)] animate-logout-arrow-rtl'
                        : 'text-[#fde047] drop-shadow-[0_0_6px_rgba(250,204,21,0.95)] animate-logout-arrow-ltr'
                      : 'text-white transition-transform duration-300'
                  }`}
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className={`h-3.5 w-3.5 ${isRtl ? '-scale-x-100' : ''}`}
                  >
                    <polyline points="16 17 21 12 16 7" />
                    <line x1="21" y1="12" x2="9" y2="12" />
                  </svg>
                </span>
              </span>

              {/* Horizontally Sliceable Logout Label */}
              <span className="relative inline-block leading-none py-0.5">
                {/* Invisible width/height spacer so button never jitters */}
                <span className="invisible">{t.logout}</span>

                {/* Upper Half — shears upward cleanly when sliced by the arrow */}
                <span
                  aria-hidden="true"
                  style={{
                    clipPath: 'inset(0 0 49% 0)',
                    transform: logoutHovered
                      ? isRtl
                        ? 'translate3d(-2.5px, -3.5px, 0) rotate(1.8deg)'
                        : 'translate3d(2.5px, -3.5px, 0) rotate(-1.8deg)'
                      : 'translate3d(0, 0, 0) rotate(0deg)',
                  }}
                  className={`pointer-events-none absolute inset-0 flex items-center justify-center transition-[transform,color] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    logoutHovered ? 'delay-100 text-[#fef08a]' : 'delay-0 text-white'
                  }`}
                >
                  {t.logout}
                </span>

                {/* Lower Half — shears downward cleanly in opposite direction */}
                <span
                  aria-hidden="true"
                  style={{
                    clipPath: 'inset(51% 0 0 0)',
                    transform: logoutHovered
                      ? isRtl
                        ? 'translate3d(2.5px, 3.5px, 0) rotate(-1.8deg)'
                        : 'translate3d(-2.5px, 3.5px, 0) rotate(1.8deg)'
                      : 'translate3d(0, 0, 0) rotate(0deg)',
                  }}
                  className={`pointer-events-none absolute inset-0 flex items-center justify-center transition-[transform,color] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    logoutHovered ? 'delay-100 text-white/75' : 'delay-0 text-white'
                  }`}
                >
                  {t.logout}
                </span>

                {/* Luminous razor-thin golden cut seam flashing right across the middle */}
                {logoutHovered && (
                  <span
                    aria-hidden="true"
                    className={`pointer-events-none absolute inset-x-[-4px] top-1/2 h-[1.5px] -translate-y-1/2 rounded-full bg-gradient-to-r from-transparent via-[#fef08a] to-transparent shadow-[0_0_8px_rgba(250,204,21,0.95)] opacity-0 animate-slice-beam ${
                      isRtl ? 'origin-right' : 'origin-left'
                    }`}
                  />
                )}
              </span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
