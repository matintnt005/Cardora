import { memo, useEffect, useRef, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import type { Lang, Theme } from '../types/vocab';
import { translations } from '../lib/i18n';
import { PWAInstallButton } from './PWAControls';
import { CardoraLogo } from './CardoraLogo';
import { ThemeLunarToggle } from './ThemeLunarToggle';

interface TopBarProps {
  theme: Theme;
  onToggleTheme: () => void;
  lang: Lang;
  onToggleLang: () => void;
  currentUser: string | null;
  hasRecoveryKey?: boolean;
  onOpenSecurity?: () => void;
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

export const TopBar = memo(function TopBar({
  theme,
  onToggleTheme,
  lang,
  onToggleLang,
  currentUser,
  hasRecoveryKey = true,
  onOpenSecurity,
  onLogout,
}: TopBarProps) {
  const t = translations[lang];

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

      // Advance or gently drain the golden fill level of "Cardora" in sync with CardoraLogo (~1400ms in / ~950ms out)
      const target = hovering ? 1 : 0;
      const rate = hovering ? 1 / 1.4 : 1 / 0.95;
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

      // Compute current eased fill surface Y inside the brand area so grains sparkle as they land!
      const textTopY = h * 0.24;
      const textBottomY = h * 0.8;
      const f = goldFillRef.current;
      const easedSurfaceFill = f * f * (3 - 2 * f);
      const surfaceY = textBottomY - easedSurfaceFill * (textBottomY - textTopY);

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

  const easedGoldFill = goldFill * goldFill * (3 - 2 * goldFill);
  const fillTopInset = ((1 - easedGoldFill) * 100).toFixed(1);

  return (
    <header
      dir="ltr"
      className="fixed inset-x-0 top-0 z-50 pointer-events-none bg-gradient-to-b from-[#F7F4EE] from-45% via-[#F7F4EE]/85 via-75% to-transparent dark:from-black dark:from-45% dark:via-black/85 dark:via-75% px-2.5 pt-[calc(0.65rem+env(safe-area-inset-top))] pb-3 sm:px-6 sm:pt-[calc(1rem+env(safe-area-inset-top))] sm:pb-4"
    >
      <div
        onMouseEnter={() => setBarHovered(true)}
        onMouseLeave={() => setBarHovered(false)}
        className={`liquid-glass pointer-events-auto relative mx-auto flex w-full max-w-5xl items-center justify-between gap-1.5 sm:gap-5 rounded-full bg-[#FFFDF9]/85 dark:bg-[#05070c]/88 backdrop-blur-xl px-2.5 py-1.5 sm:px-5 sm:py-2.5 shadow-[0_8px_24px_rgba(26,23,21,0.08)] dark:shadow-[0_8px_28px_rgba(0,0,0,0.8)] transition-[box-shadow,background-color] duration-500 ${
          barHovered
            ? 'bg-[#FFFDF9]/95 shadow-[0_8px_28px_rgba(180,83,9,0.14),inset_0_1px_1.5px_rgba(217,119,6,0.28)] dark:bg-[#080b12]/95 dark:shadow-[0_0_28px_rgba(250,204,21,0.28),0_0_64px_rgba(245,158,11,0.14),inset_0_1px_1.5px_rgba(254,240,138,0.45)]'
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
              theme === 'light'
                ? 'inset 0 0 18px rgba(217, 119, 6, 0.10), inset 0 1px 0 rgba(217, 119, 6, 0.35)'
                : 'inset 0 0 22px rgba(250, 204, 21, 0.16), inset 0 1px 0 rgba(254, 240, 138, 0.5)',
          }}
        />

        {/* Zone 1: Brand Wordmark with falling golden dust + bottom-up molten gold fill */}
        <a
          ref={brandWrapRef}
          href="#orbit-stage"
          className="group relative flex min-w-0 items-center gap-1.5 sm:gap-2.5 py-0.5 text-sm sm:text-base font-semibold tracking-tight text-[#1A1715] dark:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#facc15] rounded-full"
        >
          {/* Retina mini-canvas pouring golden dust down onto "Cardora" */}
          <canvas
            ref={rainCanvasRef}
            aria-hidden="true"
            className="pointer-events-none absolute -inset-x-2 -inset-y-2 z-20 h-[calc(100%+16px)] w-[calc(100%+16px)]"
          />

          <CardoraLogo active={barHovered} theme={theme} />

          <span
            dir="ltr"
            lang="en"
            className="cardora-brand-wordmark relative z-10 inline-block truncate text-[19px] sm:text-[23px]"
          >
            {/* Base crisp espresso/white wordmark */}
            <span className="text-[#1A1715] dark:text-white">{t.brandName}</span>

            {/* Rising molten-gold fill layer revealed progressively from bottom to top */}
            <span
              aria-hidden="true"
              style={{
                clipPath: `inset(${fillTopInset}% 0 0 0)`,
                filter:
                  easedGoldFill > 0.04
                    ? theme === 'light'
                      ? `drop-shadow(0 0 ${Math.round(2 + easedGoldFill * 4)}px rgba(217,119,6,0.35))`
                      : `drop-shadow(0 0 ${Math.round(4 + easedGoldFill * 8)}px rgba(250,204,21,0.65))`
                    : 'none',
              }}
              className={`pointer-events-none absolute inset-0 bg-gradient-to-t from-[#B45309] via-[#D97706] to-[#F59E0B] dark:from-[#f59e0b] dark:via-[#fde047] dark:to-[#fefce8] bg-clip-text text-transparent transition-[filter] motion-reduce:transition-none ${
                barHovered ? 'duration-[1100ms] ease-out' : 'duration-[800ms] ease-in'
              }`}
            >
              {t.brandName}
            </span>
          </span>
        </a>

        {/* Zone 2: Clean single-line navigation links */}
        {currentUser ? (
          <nav
            aria-label="Primary"
            className="relative z-10 hidden md:flex items-center gap-5 lg:gap-7 text-sm font-medium text-[#625B54] dark:text-white/75"
          >
            <a
              href="#orbit-stage"
              className="tactile-btn-sm inline-flex items-center rounded-full px-2 py-0.5 hover:bg-[#1A1715]/[0.05] hover:text-[#B45309] dark:hover:bg-transparent dark:hover:text-[#fef08a] whitespace-nowrap shrink-0"
            >
              {t.navOrbit}
            </a>
            <a
              href="#study-section"
              className="tactile-btn-sm inline-flex items-center rounded-full px-2 py-0.5 hover:bg-[#1A1715]/[0.05] hover:text-[#B45309] dark:hover:bg-transparent dark:hover:text-[#fef08a] whitespace-nowrap shrink-0"
            >
              {t.navStudy}
            </a>
            <a
              href="#add-section"
              className="tactile-btn-sm inline-flex items-center rounded-full px-2 py-0.5 hover:bg-[#1A1715]/[0.05] hover:text-[#B45309] dark:hover:bg-transparent dark:hover:text-[#fef08a] whitespace-nowrap shrink-0"
            >
              {t.navAdd}
            </a>
            <a
              href="#library-section"
              className="tactile-btn-sm inline-flex items-center rounded-full px-2 py-0.5 hover:bg-[#1A1715]/[0.05] hover:text-[#B45309] dark:hover:bg-transparent dark:hover:text-[#fef08a] whitespace-nowrap shrink-0"
            >
              {t.navLibrary}
            </a>
          </nav>
        ) : (
          <div className="hidden md:block" />
        )}

        {/* Zone 3: PWA Install + Theme Toggle + Language Switcher (EN / FA) + Security + Logout */}
        <div className="relative z-10 flex items-center gap-1.5 sm:gap-2 shrink-0">
          <PWAInstallButton lang={lang} />

          <ThemeLunarToggle theme={theme} onToggle={onToggleTheme} lang={lang} />

          <button
            type="button"
            onClick={onToggleLang}
            aria-label={lang === 'fa' ? 'Switch language to English (EN)' : 'Switch language to Persian (FA)'}
            dir="ltr"
            className="liquid-glass tactile-btn-sm inline-flex items-center gap-0.5 sm:gap-1 rounded-full bg-[#1A1715]/[0.04] hover:bg-[#1A1715]/[0.08] dark:bg-white/[0.06] dark:hover:bg-white/[0.12] px-2 py-1.5 sm:px-3 sm:py-2 text-[10px] sm:text-[11px] font-semibold tracking-wider text-[#625B54] dark:text-white/70 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#facc15]"
          >
            <span
              className={`transition-colors ${
                lang === 'en'
                  ? 'text-[#B45309] dark:text-[#fef08a]'
                  : 'text-[#8A8177] dark:text-white/40'
              }`}
            >
              EN
            </span>
            <span aria-hidden="true" className="text-[#1A1715]/25 dark:text-white/25">
              /
            </span>
            <span
              className={`transition-colors ${
                lang === 'fa'
                  ? 'text-[#B45309] dark:text-[#fef08a]'
                  : 'text-[#8A8177] dark:text-white/40'
              }`}
            >
              FA
            </span>
          </button>

          {currentUser && onOpenSecurity && (
            <button
              type="button"
              onClick={onOpenSecurity}
              aria-label={t.securitySettingsAria}
              title={t.securitySettingsTitle}
              className="liquid-glass tactile-btn-sm relative inline-flex h-7 w-7 sm:h-9 sm:w-9 items-center justify-center rounded-full bg-[#1A1715]/[0.04] hover:bg-[#1A1715]/[0.08] dark:bg-white/[0.06] dark:hover:bg-white/[0.12] shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#facc15]"
            >
              <ShieldCheck
                className={`h-3.5 w-3.5 sm:h-4 sm:w-4 transition-colors ${
                  hasRecoveryKey
                    ? 'text-[#B45309] dark:text-[#fde047]'
                    : 'text-[#625B54] dark:text-white/80'
                }`}
              />
              {!hasRecoveryKey && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-0.5 end-0.5 sm:top-1 sm:end-1 h-1.5 w-1.5 rounded-full bg-amber-500 dark:bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.9)]"
                />
              )}
            </button>
          )}

          {currentUser && (
            <button
              type="button"
              onClick={onLogout}
              onMouseEnter={() => setLogoutHovered(true)}
              onMouseLeave={() => setLogoutHovered(false)}
              onFocus={() => setLogoutHovered(true)}
              onBlur={() => setLogoutHovered(false)}
              className={`liquid-glass tactile-btn-sm group relative inline-flex items-center gap-1 sm:gap-1.5 rounded-full bg-[#1A1715]/[0.04] hover:bg-[#1A1715]/[0.08] dark:bg-white/[0.06] dark:hover:bg-white/[0.12] px-2 py-1.5 sm:px-4 sm:py-2 text-[11px] sm:text-xs font-medium text-[#1A1715] dark:text-white whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#facc15] ${
                logoutHovered
                  ? 'shadow-[0_0_16px_rgba(217,119,6,0.20)] dark:shadow-[0_0_20px_rgba(250,204,21,0.28)]'
                  : ''
              }`}
            >
              {/* Two-part Logout Icon: stationary door + launchable kinetic arrow (locked LTR inside fixed TopBar) */}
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
                    logoutHovered
                      ? 'text-[#625B54] dark:text-white/65'
                      : 'text-[#1A1715] dark:text-white'
                  }`}
                >
                  <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                </svg>

                {/* Launchable Arrow that shoots straight across the Logout text! */}
                <span
                  className={`pointer-events-none absolute inset-0 inline-flex items-center justify-center ${
                    logoutHovered
                      ? 'text-[#B45309] dark:text-[#fde047] dark:drop-shadow-[0_0_6px_rgba(250,204,21,0.95)] animate-logout-arrow-ltr'
                      : 'text-[#1A1715] dark:text-white transition-transform duration-300'
                  }`}
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="h-3.5 w-3.5"
                  >
                    <polyline points="16 17 21 12 16 7" />
                    <line x1="21" y1="12" x2="9" y2="12" />
                  </svg>
                </span>
              </span>

              {/* Horizontally Sliceable Logout Label (compact icon-only on very narrow mobile so TopBar stays crisp on 1 line) */}
              <span className="relative hidden sm:inline-block leading-none py-0.5">
                {/* Invisible width/height spacer so button never jitters */}
                <span className="invisible">{t.logout}</span>

                {/* Upper Half — shears upward cleanly when sliced by the arrow */}
                <span
                  aria-hidden="true"
                  style={{
                    clipPath: 'inset(0 0 49% 0)',
                    transform: logoutHovered
                      ? 'translate3d(2.5px, -3.5px, 0) rotate(-1.8deg)'
                      : 'translate3d(0, 0, 0) rotate(0deg)',
                  }}
                  className={`pointer-events-none absolute inset-0 flex items-center justify-center transition-[transform,color] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    logoutHovered
                      ? 'delay-100 text-[#B45309] dark:text-[#fef08a]'
                      : 'delay-0 text-[#1A1715] dark:text-white'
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
                      ? 'translate3d(-2.5px, 3.5px, 0) rotate(1.8deg)'
                      : 'translate3d(0, 0, 0) rotate(0deg)',
                  }}
                  className={`pointer-events-none absolute inset-0 flex items-center justify-center transition-[transform,color] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    logoutHovered
                      ? 'delay-100 text-[#625B54] dark:text-white/75'
                      : 'delay-0 text-[#1A1715] dark:text-white'
                  }`}
                >
                  {t.logout}
                </span>

                {/* Luminous razor-thin golden cut seam flashing right across the middle */}
                {logoutHovered && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-[-4px] top-1/2 h-[1.5px] -translate-y-1/2 origin-left rounded-full bg-gradient-to-r from-transparent via-[#D97706] dark:via-[#fef08a] to-transparent shadow-[0_0_8px_rgba(217,119,6,0.75)] dark:shadow-[0_0_8px_rgba(250,204,21,0.95)] opacity-0 animate-slice-beam"
                  />
                )}
              </span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
});
