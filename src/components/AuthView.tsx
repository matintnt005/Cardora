import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Eye, EyeOff } from 'lucide-react';
import type { Gender, Lang } from '../types/vocab';
import { PREVIEW_ORBIT_WORDS, translations } from '../lib/i18n';
import {
  signInWithUsername,
  signUpWithUsername,
  type WorkspaceSnapshot,
} from '../lib/api';
import { TransparentPortrait } from './TransparentPortrait';

interface AuthViewProps {
  lang: Lang;
  gender: Gender;
  onChangeGender: (g: Gender) => void;
  onAuthenticated: (workspace: WorkspaceSnapshot) => void;
}

interface TravellingEyeState {
  active: boolean;
  x: number;
  y: number;
  targetBlur: boolean;
  durationMs: number;
}

export function AuthView({
  lang,
  gender,
  onChangeGender,
  onAuthenticated,
}: AuthViewProps) {
  const t = translations[lang];
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [flipped, setFlipped] = useState(false);
  const [transitioning, setTransitioning] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [passwordFocused, setPasswordFocused] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Weighted username spring bounce when typing new characters
  const [weightBounce, setWeightBounce] = useState(0);
  const prevUsernameLenRef = useRef(0);
  const bounceTimeoutRef = useRef<number | null>(null);

  // Per-character password blur state + travelling eye sweep animation
  const [isPasswordBlurred, setIsPasswordBlurred] = useState(true);
  const [blurredChars, setBlurredChars] = useState<boolean[]>([]);
  const [travellingEye, setTravellingEye] = useState<TravellingEyeState>({
    active: false,
    x: 0,
    y: 0,
    targetBlur: true,
    durationMs: 220,
  });
  const [activeSweepIndex, setActiveSweepIndex] = useState<number | null>(null);

  const passwordRef = useRef<HTMLInputElement | null>(null);
  const passwordFieldWrapRef = useRef<HTMLDivElement | null>(null);
  const visualLayerRef = useRef<HTMLDivElement | null>(null);
  const eyeBtnRef = useRef<HTMLButtonElement | null>(null);
  const charRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const sweepRunIdRef = useRef(0);
  const flipTimerRef = useRef<number | null>(null);
  const focusPasswordTimerRef = useRef<number | null>(null);

  const previewRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const stageRef = useRef<HTMLDivElement | null>(null);

  // Portrait closes its eyes while user is entering password
  const portraitEyesClosed = flipped || passwordFocused;

  // Trigger a tiny downward weight bounce every time a character is added to username
  const handleUsernameChange = (nextVal: string) => {
    const prevLen = prevUsernameLenRef.current;
    prevUsernameLenRef.current = nextVal.length;
    setUsername(nextVal);

    if (bounceTimeoutRef.current) {
      window.clearTimeout(bounceTimeoutRef.current);
    }
    if (nextVal.length > prevLen) {
      setWeightBounce(6);
      bounceTimeoutRef.current = window.setTimeout(() => {
        setWeightBounce(0);
      }, 170);
    } else if (nextVal.length < prevLen) {
      setWeightBounce(-3);
      bounceTimeoutRef.current = window.setTimeout(() => {
        setWeightBounce(0);
      }, 150);
    }
  };

  // Keep per-character blur array in sync when typing/deleting password
  const handlePasswordChange = (nextVal: string) => {
    // Cancel any in-progress eye sweep cleanly if user edits password mid-sweep
    sweepRunIdRef.current += 1;
    setTravellingEye((prev) => (prev.active ? { ...prev, active: false } : prev));
    setActiveSweepIndex(null);

    setPassword(nextVal);
    charRefs.current.length = nextVal.length;
    setBlurredChars((prev) => {
      const next = new Array<boolean>(nextVal.length);
      for (let i = 0; i < nextVal.length; i++) {
        next[i] = i < prev.length ? prev[i] : isPasswordBlurred;
      }
      return next;
    });
  };

  // Animated travelling eye sweep: lifts off the eye button, travels letter-by-letter across the password at medium speed, blurring/unblurring each character
  const handleEyeToggleClick = async () => {
    const nextTargetBlur = !isPasswordBlurred;
    const runId = ++sweepRunIdRef.current;
    setIsPasswordBlurred(nextTargetBlur);

    if (password.length === 0) {
      setBlurredChars([]);
      return;
    }

    const wrapEl = passwordFieldWrapRef.current;
    const btnEl = eyeBtnRef.current;
    if (!wrapEl || !btnEl) {
      setBlurredChars(new Array(password.length).fill(nextTargetBlur));
      return;
    }

    const wrapRect = wrapEl.getBoundingClientRect();
    const btnRect = btnEl.getBoundingClientRect();
    const dockX = btnRect.left - wrapRect.left + btnRect.width / 2;
    const dockY = btnRect.top - wrapRect.top + btnRect.height / 2;

    const wait = (ms: number) =>
      new Promise<void>((resolve) => {
        window.setTimeout(resolve, ms);
      });

    // Spawn travelling eye right at the eye button dock
    setTravellingEye({
      active: true,
      x: dockX,
      y: dockY,
      targetBlur: nextTargetBlur,
      durationMs: 0,
    });

    // Allow browser to paint initial position before gliding to first character
    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
    if (sweepRunIdRef.current !== runId) return;

    const total = password.length;
    // Medium, graceful pace so each letter blurring is clearly visible and satisfying
    const stepMs = total <= 12 ? 155 : Math.max(90, Math.round(1860 / total));

    for (let i = 0; i < total; i++) {
      if (sweepRunIdRef.current !== runId) return;
      const charEl = charRefs.current[i];
      if (charEl) {
        const cRect = charEl.getBoundingClientRect();
        const cx = cRect.left - wrapRect.left + cRect.width / 2;
        const cy = cRect.top - wrapRect.top + cRect.height / 2 - 14;
        const moveDur = i === 0 ? 240 : Math.max(85, stepMs - 18);

        setTravellingEye({
          active: true,
          x: cx,
          y: cy,
          targetBlur: nextTargetBlur,
          durationMs: moveDur,
        });

        await wait(i === 0 ? 230 : Math.round(stepMs * 0.55));
        if (sweepRunIdRef.current !== runId) return;
      }

      setActiveSweepIndex(i);
      setBlurredChars((prev) => {
        const copy = new Array<boolean>(total);
        for (let k = 0; k < total; k++) {
          copy[k] = k < prev.length ? prev[k] : !nextTargetBlur;
        }
        copy[i] = nextTargetBlur;
        return copy;
      });

      await wait(Math.round(stepMs * 0.45));
    }

    if (sweepRunIdRef.current !== runId) return;
    setActiveSweepIndex(null);

    // Glide smoothly back to the Eye button dock
    setTravellingEye({
      active: true,
      x: dockX,
      y: dockY,
      targetBlur: nextTargetBlur,
      durationMs: 250,
    });
    await wait(260);
    if (sweepRunIdRef.current !== runId) return;

    setTravellingEye((prev) => ({ ...prev, active: false }));
  };

  // Cleanup timeouts/sweeps on unmount
  useEffect(() => {
    return () => {
      sweepRunIdRef.current += 1;
      if (bounceTimeoutRef.current) window.clearTimeout(bounceTimeoutRef.current);
      if (flipTimerRef.current) window.clearTimeout(flipTimerRef.current);
      if (focusPasswordTimerRef.current) window.clearTimeout(focusPasswordTimerRef.current);
    };
  }, []);

  // Subtle decorative orbit on auth screen to showcase the signature visual motif
  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let rafId = 0;
    let angle = 0;
    let last = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!prefersReduced) angle += 0.2 * dt;

      const stageW = stageRef.current?.clientWidth || 500;
      const rx = Math.min(stageW * 0.43, 255);
      const count = PREVIEW_ORBIT_WORDS.length;

      PREVIEW_ORBIT_WORDS.forEach((item, i) => {
        const el = previewRefs.current.get(item.id);
        if (!el) return;
        const layer = i % 3;
        const theta = angle + (i / count) * Math.PI * 2;
        const cosT = Math.cos(theta);
        const sinT = Math.sin(theta);

        const x = cosT * rx * (layer === 1 ? 1.05 : 0.92);
        const bandY = layer === 0 ? -96 : layer === 1 ? -12 : 76;
        const centerPush =
          Math.max(0, sinT) * Math.max(0, 1 - Math.abs(cosT) * 1.45) * 46;
        const y = bandY + sinT * 20 + centerPush;
        const depthNorm = (sinT + 1) / 2;
        const scale = 0.62 + depthNorm * 0.34;
        const rotY = -cosT * 34;
        const zIndex =
          sinT < -0.05
            ? Math.round(6 + (sinT + 1) * 10)
            : Math.round(24 + sinT * 14);
        const opacity = 0.3 + depthNorm * 0.56;

        el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) perspective(800px) rotateY(${rotY.toFixed(1)}deg) scale(${scale.toFixed(3)})`;
        el.style.zIndex = String(zIndex);
        el.style.opacity = opacity.toFixed(3);
      });

      if (!prefersReduced) {
        rafId = requestAnimationFrame(tick);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const clearTransitionTimers = () => {
    if (flipTimerRef.current) {
      window.clearTimeout(flipTimerRef.current);
      flipTimerRef.current = null;
    }
    if (focusPasswordTimerRef.current) {
      window.clearTimeout(focusPasswordTimerRef.current);
      focusPasswordTimerRef.current = null;
    }
  };

  const switchMode = (next: 'login' | 'signup') => {
    clearTransitionTimers();
    sweepRunIdRef.current += 1;
    setMode(next);
    setError(null);
    setFlipped(false);
    setTransitioning(false);
    setPassword('');
    setBlurredChars([]);
    setIsPasswordBlurred(true);
    setTravellingEye((prev) => ({ ...prev, active: false }));
    setActiveSweepIndex(null);
  };

  const handleToPassword = () => {
    if (transitioning) return;
    setError(null);
    const trimmed = username.trim();
    if (!trimmed) {
      setError(t.needUsername);
      return;
    }
    if (!/^[a-zA-Z0-9_.-]{3,30}$/.test(trimmed)) {
      setError(t.invalidUsername);
      return;
    }
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    clearTransitionTimers();
    setTransitioning(true);
    flipTimerRef.current = window.setTimeout(() => {
      flipTimerRef.current = null;
      setTransitioning(false);
      setFlipped(true);
      focusPasswordTimerRef.current = window.setTimeout(() => {
        focusPasswordTimerRef.current = null;
        passwordRef.current?.focus();
      }, 280);
    }, 520);
  };

  const handleSubmit = async () => {
    setError(null);
    const trimmed = username.trim();
    if (!trimmed || !password) {
      setError(t.needBothAuth);
      return;
    }
    if (!/^[a-zA-Z0-9_.-]{3,30}$/.test(trimmed)) {
      setError(t.invalidUsername);
      return;
    }
    if (mode === 'signup' && password.length < 6) {
      setError(t.passwordTooShort);
      return;
    }

    setSubmitting(true);
    try {
      const workspace =
        mode === 'signup'
          ? await signUpWithUsername(trimmed, password, gender)
          : await signInWithUsername(trimmed, password);
      setUsername('');
      prevUsernameLenRef.current = 0;
      setPassword('');
      setBlurredChars([]);
      setIsPasswordBlurred(true);
      setFlipped(false);
      onAuthenticated(workspace);
    } catch (err: unknown) {
      const firebaseErr = err as { code?: string; message?: string };
      const code = firebaseErr?.code || '';
      if (code === 'auth/email-already-in-use') {
        setError(t.usernameTaken);
      } else if (
        [
          'auth/wrong-password',
          'auth/user-not-found',
          'auth/invalid-credential',
          'auth/invalid-login-credentials',
        ].includes(code)
      ) {
        setError(t.wrongCredentials);
      } else if (code === 'auth/weak-password') {
        setError(t.passwordTooShort);
      } else if (code === 'auth/too-many-requests') {
        setError(t.tooManyRequests);
      } else if (code === 'auth/network-request-failed') {
        setError(t.networkError);
      } else {
        setError(t.unknownAuthError(code || firebaseErr?.message || '?'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const isRtl = lang === 'fa';

  // Weight physics for username underline: heavier and deeper sag with every added letter
  const baseSag = Math.min(24, username.length * 1.75);
  const totalSag = Math.max(0, baseSag + weightBounce);
  const curveMidY = 8 + totalSag * 1.95;
  const textDropY = totalSag * 0.42;

  return (
    <main className="relative min-h-screen overflow-hidden bg-black pt-[calc(6rem+env(safe-area-inset-top))] pb-[calc(2.5rem+env(safe-area-inset-bottom))] sm:pt-[calc(7rem+env(safe-area-inset-top))] sm:pb-[calc(3.5rem+env(safe-area-inset-bottom))]">
      {/* Celestial golden-yellow & deep starry-blue atmospheric glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-[62%] bg-[radial-gradient(ellipse_55%_55%_at_34%_96%,rgba(250,204,21,0.22)_0%,transparent_70%),radial-gradient(ellipse_60%_55%_at_68%_96%,rgba(14,116,144,0.28)_0%,rgba(29,78,216,0.14)_45%,transparent_76%)]"
      />

      <div className="relative z-10 mx-auto grid max-w-6xl grid-cols-1 items-center gap-10 px-5 sm:px-8 lg:grid-cols-12 lg:gap-12">
        {/* Left/Visual Showcase: Gold-and-Blue Transparent Cutout Portrait (closes eyes on password!) + Preview Orbit */}
        <div className="flex flex-col items-center lg:col-span-7">
          <div className="mx-auto max-w-xl text-center">
            <h1
              dir="ltr"
              className="font-instrument text-balance text-4xl leading-[1.06] tracking-tight text-white sm:text-5xl md:text-6xl"
            >
              Keep WORDS in here and in your{' '}
              <em className="italic text-[#fef08a]">mind</em>
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-white/60">
              {t.authHeroSubtitle}
            </p>
          </div>

          <div
            ref={stageRef}
            className="relative mt-4 flex h-[340px] w-full max-w-[560px] items-center justify-center sm:h-[400px]"
          >
            {/* Soft dual gold-and-blue cosmic halo behind the transparent portrait */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_42%_48%,rgba(250,204,21,0.18)_0%,transparent_48%),radial-gradient(circle_at_60%_46%,rgba(56,189,248,0.18)_0%,transparent_50%)]"
            />

            {/* Central Portrait with empty transparent background + eyes close on password */}
            <div className="pointer-events-none relative z-20 flex h-full items-end justify-center select-none">
              <TransparentPortrait
                gender={gender}
                eyesClosed={portraitEyesClosed}
                className="h-[310px] sm:h-[370px]"
              />
            </div>

            {/* Preview orbiting vocabulary cards */}
            {PREVIEW_ORBIT_WORDS.map((item) => (
              <div
                key={item.id}
                ref={(el) => {
                  if (el) previewRefs.current.set(item.id, el);
                  else previewRefs.current.delete(item.id);
                }}
                aria-hidden="true"
                className="orbit-card-surface pointer-events-none absolute left-1/2 top-1/2 -ml-[62px] -mt-[32px] flex h-[64px] w-[124px] flex-col justify-center rounded-lg px-3 backdrop-blur-md will-change-transform"
              >
                <span dir="ltr" className="truncate text-xs font-semibold text-white">
                  {item.word}
                </span>
                <span className="truncate text-[10px] text-white/50">{item.meaning}</span>
              </div>
            ))}
          </div>

          {/* Gender Switcher right beneath portrait */}
          <div className="mt-2 flex items-center gap-3 text-xs text-white/65">
            <span>{t.genderLabel}</span>
            <div
              role="group"
              aria-label={t.genderLabel}
              className="inline-flex items-center rounded-lg border border-white/10 bg-white/[0.04] p-0.5"
            >
              <button
                type="button"
                onClick={() => onChangeGender('female')}
                aria-pressed={gender === 'female'}
                className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-all cursor-pointer ${
                  gender === 'female'
                    ? 'bg-white text-[#070812] shadow-sm'
                    : 'text-white/65 hover:text-white'
                }`}
              >
                {t.genderFemale}
              </button>
              <button
                type="button"
                onClick={() => onChangeGender('male')}
                aria-pressed={gender === 'male'}
                className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-all cursor-pointer ${
                  gender === 'male'
                    ? 'bg-white text-[#070812] shadow-sm'
                    : 'text-white/65 hover:text-white'
                }`}
              >
                {t.genderMale}
              </button>
            </div>
          </div>
        </div>

        {/* Right Column: 3D Flip Auth Card (Weighted Username -> Eye-Sweep Password) */}
        <div className="mx-auto w-full max-w-md lg:col-span-5">
          <div className="liquid-glass rounded-3xl bg-[#07090e]/85 p-6 backdrop-blur-xl sm:p-7">
            <h2 className="text-lg font-semibold text-white">{t.appTitle}</h2>
            <p className="mt-1 text-xs text-white/55">{t.authSub}</p>

            {/* Login / Sign Up segmented tabs */}
            <div className="mt-5 grid grid-cols-2 gap-1.5 rounded-xl bg-white/[0.04] p-1 border border-white/[0.06]">
              <button
                type="button"
                onClick={() => switchMode('login')}
                className={`rounded-lg py-2 text-sm font-medium transition-all cursor-pointer ${
                  mode === 'login'
                    ? 'bg-white text-[#070812] shadow-sm'
                    : 'text-white/60 hover:text-white'
                }`}
              >
                {t.login}
              </button>
              <button
                type="button"
                onClick={() => switchMode('signup')}
                className={`rounded-lg py-2 text-sm font-medium transition-all cursor-pointer ${
                  mode === 'signup'
                    ? 'bg-white text-[#070812] shadow-sm'
                    : 'text-white/60 hover:text-white'
                }`}
              >
                {t.signup}
              </button>
            </div>

            {error && (
              <div
                role="alert"
                className="mt-4 rounded-xl border border-[#eb6052]/40 bg-[#eb6052]/10 px-3.5 py-2.5 text-xs leading-relaxed text-[#fca5a5]"
              >
                {error}
              </div>
            )}

            {/* 3D Flipping Auth Form (semantic <form> for Safari Keychain & browser autofill) */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!flipped) {
                  handleToPassword();
                } else if (!submitting) {
                  void handleSubmit();
                }
              }}
              noValidate
              className="perspective-1400 relative mt-5 h-[242px]"
            >
              <div
                className={`preserve-3d relative h-full w-full transition-transform duration-500 ${
                  flipped ? 'rotate-y-180' : ''
                }`}
              >
                {/* Front Face: Centered Weighted Username with Bending Elastic Line */}
                <div
                  aria-hidden={flipped}
                  style={{ transform: 'translateZ(2px)' }}
                  className={`backface-hidden orbit-card-surface absolute inset-0 flex flex-col items-center justify-center rounded-2xl px-6 py-5 transition-[opacity,visibility] duration-75 ${
                    flipped
                      ? 'pointer-events-none invisible opacity-0 delay-[180ms]'
                      : 'pointer-events-auto visible opacity-100 delay-[180ms]'
                  }`}
                >
                  <label
                    htmlFor="auth-username-input"
                    className="absolute top-3.5 end-4 text-[11px] text-white/55"
                  >
                    {t.usernameLabel}
                  </label>

                  {/* Weighted centered input + sagging elastic SVG line underneath */}
                  <div className="relative flex w-full max-w-[290px] flex-col items-center pt-1">
                    <input
                      id="auth-username-input"
                      name="username"
                      type="text"
                      dir="ltr"
                      autoComplete="username"
                      autoCapitalize="off"
                      autoCorrect="off"
                      spellCheck={false}
                      readOnly={flipped}
                      tabIndex={flipped ? -1 : 0}
                      value={username}
                      onChange={(e) => handleUsernameChange(e.target.value)}
                      placeholder={t.usernameLabel}
                      style={{
                        transform: `translateY(${textDropY.toFixed(1)}px)`,
                      }}
                      className="relative z-10 w-full bg-transparent text-center text-lg font-medium tracking-wide text-white placeholder:text-white/40 focus:outline-none transition-transform duration-200 ease-[cubic-bezier(0.34,1.56,0.64,1)]"
                    />

                    <svg
                      viewBox="0 0 280 56"
                      className="pointer-events-none -mt-1 h-12 w-full overflow-visible"
                      aria-hidden="true"
                    >
                      <defs>
                        <linearGradient
                          id="weighted-wire-grad"
                          x1="0%"
                          y1="0%"
                          x2="100%"
                          y2="0%"
                        >
                          <stop offset="0%" stopColor="#fef08a" />
                          <stop
                            offset="50%"
                            stopColor={username.length > 7 ? '#f59e0b' : '#fde047'}
                          />
                          <stop offset="100%" stopColor="#ea580c" />
                        </linearGradient>
                      </defs>

                      {/* Soft glow trail under the sagging wire */}
                      <path
                        d={`M 10 8 Q 140 ${curveMidY.toFixed(1)} 270 8`}
                        fill="none"
                        stroke="url(#weighted-wire-grad)"
                        strokeWidth={username.length > 0 ? 5 : 2}
                        strokeLinecap="round"
                        opacity={username.length > 0 ? 0.28 : 0.12}
                        className="transition-all duration-200 ease-[cubic-bezier(0.34,1.56,0.64,1)]"
                      />

                      {/* Main taut-to-heavy bending elastic line */}
                      <path
                        d={`M 10 8 Q 140 ${curveMidY.toFixed(1)} 270 8`}
                        fill="none"
                        stroke="url(#weighted-wire-grad)"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        className="transition-all duration-200 ease-[cubic-bezier(0.34,1.56,0.64,1)]"
                      />

                      {/* Left & Right anchor pins */}
                      <circle cx="10" cy="8" r="2.5" fill="#fef08a" opacity="0.85" />
                      <circle cx="270" cy="8" r="2.5" fill="#f59e0b" opacity="0.85" />
                    </svg>
                  </div>

                  <button
                    type={flipped ? 'button' : 'submit'}
                    disabled={flipped}
                    tabIndex={flipped ? -1 : 0}
                    className="mt-2 inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-[#fef08a] via-[#facc15] to-[#f59e0b] px-6 py-2.5 text-sm font-bold text-black hover:brightness-105 active:scale-[0.98] transition-all cursor-pointer"
                  >
                    <span>{t.continueBtn}</span>
                    {isRtl ? (
                      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>

                {/* Back Face: Password with Character-by-Character Travelling Eye Blur */}
                <div
                  aria-hidden={!flipped}
                  style={{ transform: 'rotateY(180deg) translateZ(2px)' }}
                  className={`backface-hidden orbit-card-surface-active absolute inset-0 flex flex-col items-center justify-center rounded-2xl px-6 py-5 transition-[opacity,visibility] duration-75 ${
                    flipped
                      ? 'pointer-events-auto visible opacity-100 delay-[180ms]'
                      : 'pointer-events-none invisible opacity-0 delay-[180ms]'
                  }`}
                >
                  <label
                    htmlFor="auth-password-input"
                    className="absolute top-3.5 end-4 text-[11px] text-white/55"
                  >
                    {t.passwordLabel}
                  </label>

                  <div
                    ref={passwordFieldWrapRef}
                    dir="ltr"
                    className="relative flex w-full items-center rounded-xl border border-white/15 bg-black/40 px-3.5 py-2.5 focus-within:border-[#facc15]/75"
                  >
                    {/* Layered native input + per-character blur renderer */}
                    <div className="relative flex-1 overflow-hidden py-0.5">
                      {/* Visual character layer (hidden when native masked input is idle so password managers render cleanly) */}
                      <div
                        ref={visualLayerRef}
                        aria-hidden="true"
                        className={`pointer-events-none flex min-h-[24px] items-center overflow-hidden font-mono-nums text-[15px] tracking-[0.14em] whitespace-pre ${
                          isPasswordBlurred && !travellingEye.active && password.length > 0
                            ? 'opacity-0'
                            : 'opacity-100'
                        }`}
                      >
                        {password.length === 0 ? (
                          <span className="font-sans tracking-normal text-sm text-white/35">
                            {t.passwordLabel}
                          </span>
                        ) : (
                          password.split('').map((ch, idx) => {
                            const isCharBlurred = Boolean(blurredChars[idx]);
                            const isUnderEye = activeSweepIndex === idx;
                            return (
                              <span
                                key={idx}
                                ref={(el) => {
                                  charRefs.current[idx] = el;
                                }}
                                style={{
                                  filter: isCharBlurred ? 'blur(5.5px)' : 'blur(0px)',
                                  transform: isUnderEye
                                    ? 'scale(1.16) translateY(-1px)'
                                    : isCharBlurred
                                    ? 'scale(0.92)'
                                    : 'scale(1)',
                                }}
                                className={`inline-block transition-[filter,transform,color,opacity] duration-300 ${
                                  isUnderEye
                                    ? 'text-[#fef08a] opacity-100'
                                    : isCharBlurred
                                    ? 'text-[#7dd3fc]/85 opacity-80'
                                    : 'text-white opacity-100'
                                }`}
                              >
                                {ch}
                              </span>
                            );
                          })
                        )}
                      </div>

                      {/* Real interactive input stacked directly over visual chars */}
                      <input
                        id="auth-password-input"
                        name="password"
                        ref={passwordRef}
                        type={isPasswordBlurred && !travellingEye.active ? 'password' : 'text'}
                        dir="ltr"
                        readOnly={!flipped}
                        tabIndex={flipped ? 0 : -1}
                        spellCheck={false}
                        autoCapitalize="off"
                        autoCorrect="off"
                        autoComplete={
                          mode === 'signup' ? 'new-password' : 'current-password'
                        }
                        aria-label={t.passwordLabel}
                        value={password}
                        onFocus={() => setPasswordFocused(true)}
                        onBlur={() => setPasswordFocused(false)}
                        onScroll={(e) => {
                          if (visualLayerRef.current) {
                            visualLayerRef.current.scrollLeft =
                              e.currentTarget.scrollLeft;
                          }
                        }}
                        onChange={(e) => handlePasswordChange(e.target.value)}
                        className={`absolute inset-0 w-full bg-transparent font-mono-nums text-[15px] tracking-[0.14em] caret-[#fde047] selection:bg-[#38bdf8]/30 focus:outline-none ${
                          isPasswordBlurred && !travellingEye.active && password.length > 0
                            ? 'text-white'
                            : 'text-transparent'
                        }`}
                      />
                    </div>

                    {/* Eye Button Dock */}
                    <button
                      ref={eyeBtnRef}
                      type="button"
                      disabled={!flipped}
                      tabIndex={flipped ? 0 : -1}
                      onClick={handleEyeToggleClick}
                      aria-label={
                        isPasswordBlurred ? t.revealPasswordAria : t.blurPasswordAria
                      }
                      aria-pressed={isPasswordBlurred}
                      className={`ms-2 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-white/70 hover:bg-white/[0.08] hover:text-white transition-all cursor-pointer ${
                        travellingEye.active ? 'opacity-20 scale-90' : 'opacity-100 scale-100'
                      }`}
                    >
                      {isPasswordBlurred ? (
                        <EyeOff className="h-4 w-4 text-[#fde047]" aria-hidden="true" />
                      ) : (
                        <Eye className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>

                    {/* Travelling Luminous Eye that sweeps across password characters */}
                    {travellingEye.active && (
                      <span
                        aria-hidden="true"
                        style={{
                          left: `${travellingEye.x}px`,
                          top: `${travellingEye.y}px`,
                          transitionDuration: `${travellingEye.durationMs}ms`,
                        }}
                        className="pointer-events-none absolute z-30 -translate-x-1/2 -translate-y-1/2 flex h-7 w-7 items-center justify-center rounded-full border border-[#fde047]/80 bg-[#081224]/95 text-[#fef08a] shadow-[0_0_20px_rgba(250,204,21,0.75),0_0_12px_rgba(56,189,248,0.65)] transition-[left,top] ease-[cubic-bezier(0.22,1,0.36,1)]"
                      >
                        {travellingEye.targetBlur ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                      </span>
                    )}
                  </div>

                  <button
                    type={flipped ? 'submit' : 'button'}
                    disabled={!flipped || submitting}
                    tabIndex={flipped ? 0 : -1}
                    className="mt-4 inline-flex items-center justify-center rounded-full bg-gradient-to-r from-[#fef08a] via-[#facc15] to-[#f59e0b] px-6 py-2.5 text-sm font-bold text-black hover:brightness-105 disabled:opacity-50 active:scale-[0.98] transition-all cursor-pointer"
                  >
                    {submitting
                      ? '...'
                      : mode === 'login'
                      ? t.login
                      : t.createAccount}
                  </button>
                  <button
                    type="button"
                    disabled={!flipped}
                    tabIndex={flipped ? 0 : -1}
                    onClick={() => {
                      if (document.activeElement instanceof HTMLElement) {
                        document.activeElement.blur();
                      }
                      sweepRunIdRef.current += 1;
                      setTravellingEye((prev) => ({ ...prev, active: false }));
                      setActiveSweepIndex(null);
                      setFlipped(false);
                      setPasswordFocused(false);
                      setError(null);
                    }}
                    className="mt-3 text-xs text-white/60 underline underline-offset-4 hover:text-white cursor-pointer"
                  >
                    {t.editUsername}
                  </button>
                </div>
              </div>

              {/* Smooth conic loading transition ring */}
              {transitioning && (
                <div className="auth-ring-spin absolute inset-0 z-10 overflow-hidden rounded-2xl">
                  <div className="absolute inset-[3px] flex items-center justify-center rounded-[13px] bg-[#0b0d1b]">
                    <span className="text-xs text-white/70">{username}</span>
                  </div>
                </div>
              )}
            </form>

            <p className="mt-5 text-center text-[11px] font-medium tracking-[0.14em] text-white/55">
              LearN MorE
            </p>
          </div>
        </div>
      </div>
    </main>
  );
}
