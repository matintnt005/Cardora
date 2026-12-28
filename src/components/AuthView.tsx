import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight, Eye, EyeOff } from 'lucide-react';
import type { Gender, Lang } from '../types/vocab';
import { PREVIEW_ORBIT_WORDS, translations } from '../lib/i18n';
import {
  signInWithUsername,
  signUpWithUsername,
  type WorkspaceSnapshot,
} from '../lib/api';
import {
  TransparentPortrait,
  type PortraitExpression,
} from './TransparentPortrait';
import { AccountRecoveryModal, PostSignupKeyModal } from './AuthRecoveryModals';

const LOGIN_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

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

type SlingshotPhase = 'idle' | 'dropping' | 'stretching' | 'launching';

interface CradledLetter {
  char: string;
  x: number;
  y: number;
  tiltDeg: number;
  delayMs: number;
}

interface FlyingLetter {
  id: number;
  char: string;
  startX: number;
  startY: number;
  fontSize: number;
  startRot: number;
  tx: number;
  ty: number;
  scale: number;
  rot: number;
  delayMs: number;
  durationMs: number;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function hashSeed(str: string, index: number): number {
  let h = 2166136261 ^ index;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

function computeCurvePoint(
  t: number,
  ropeWidth: number,
  curveMidY: number
): { x: number; y: number; tiltDeg: number } {
  const x =
    (1 - t) * (1 - t) * 8 +
    2 * (1 - t) * t * (ropeWidth / 2) +
    t * t * (ropeWidth - 8);
  const y = 8 + 2 * t * (1 - t) * (curveMidY - 8);
  const dydt = 2 * (1 - 2 * t) * (curveMidY - 8);
  const dxdt = Math.max(1, ropeWidth - 16);
  const tiltDeg = clamp(
    Math.atan2(dydt, dxdt) * (180 / Math.PI) * 0.75,
    -28,
    28
  );
  return { x, y, tiltDeg };
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  );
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
  const [submitting, setSubmitting] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [passwordFocused, setPasswordFocused] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [pendingSignup, setPendingSignup] = useState<{
    workspace: WorkspaceSnapshot;
    recoveryKey: string;
    password: string;
  } | null>(null);

  // Slingshot transition state machine
  const [slingshotPhase, setSlingshotPhase] = useState<SlingshotPhase>('idle');
  const [cradledLetters, setCradledLetters] = useState<CradledLetter[]>([]);
  const [isTrembling, setIsTrembling] = useState(false);
  const [isTensionRed, setIsTensionRed] = useState(false);
  const [flyingLetters, setFlyingLetters] = useState<FlyingLetter[]>([]);
  const [ropeTension, setRopeTension] = useState(0); // 0 = golden, 1 = fiery orange

  // Weighted username spring bounce + dynamic rope width measurement
  const [weightBounce, setWeightBounce] = useState(0);
  const [containerWidth, setContainerWidth] = useState(320);
  const [measuredBaseTextWidth, setMeasuredBaseTextWidth] = useState(0);
  const prevUsernameLenRef = useRef(0);
  const bounceTimeoutRef = useRef<number | null>(null);
  const frontInnerRef = useRef<HTMLDivElement | null>(null);
  const textMirrorRef = useRef<HTMLSpanElement | null>(null);
  const ropeSvgRef = useRef<SVGSVGElement | null>(null);
  const mainPathRef = useRef<SVGPathElement | null>(null);
  const glowPathRef = useRef<SVGPathElement | null>(null);
  const ropeStopMidRef = useRef<SVGStopElement | null>(null);
  const ropeStopStartRef = useRef<SVGStopElement | null>(null);
  const cradledRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const slingshotTimersRef = useRef<number[]>([]);
  const ropeRafRef = useRef<number | null>(null);
  const currentMidYRef = useRef<number>(8);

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
  const focusPasswordTimerRef = useRef<number | null>(null);

  const previewRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const stageRef = useRef<HTMLDivElement | null>(null);

  // Expression priority: focus closes eyes, high-tension/launch smirks, flipped idle closes eyes
  const portraitExpression: PortraitExpression = passwordFocused
    ? 'closed'
    : isTensionRed || slingshotPhase === 'launching'
    ? 'smirk'
    : flipped
    ? 'closed'
    : 'open';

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

    const getDockCoords = () => {
      const wRect = wrapEl.getBoundingClientRect();
      const bRect = btnEl.getBoundingClientRect();
      const vRect = visualLayerRef.current?.getBoundingClientRect() ?? null;
      return {
        wrapRect: wRect,
        visualRect: vRect,
        dockX: bRect.left - wRect.left - wrapEl.clientLeft + bRect.width / 2,
        dockY: bRect.top - wRect.top - wrapEl.clientTop + bRect.height / 2,
      };
    };

    const wait = (ms: number) =>
      new Promise<void>((resolve) => {
        window.setTimeout(resolve, ms);
      });

    let vpDirty = false;
    const onViewportShift = () => {
      vpDirty = true;
    };
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (vv) {
      vv.addEventListener('resize', onViewportShift);
      vv.addEventListener('scroll', onViewportShift);
    }

    try {
      // Spawn travelling eye right at the eye button dock using fresh container-relative coordinates
      const startCoords = getDockCoords();
      setTravellingEye({
        active: true,
        x: startCoords.dockX,
        y: startCoords.dockY,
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
        if (vpDirty) {
          vpDirty = false;
          await new Promise<void>((r) => requestAnimationFrame(() => r()));
          if (sweepRunIdRef.current !== runId) return;
        }
        const charEl = charRefs.current[i];
        if (charEl) {
          const { wrapRect, visualRect } = getDockCoords();
          const minCx = visualRect
            ? visualRect.left - wrapRect.left - wrapEl.clientLeft + 14
            : 14;
          const maxCx = visualRect
            ? visualRect.right - wrapRect.left - wrapEl.clientLeft - 14
            : wrapEl.clientWidth - 14;
          const cRect = charEl.getBoundingClientRect();
          const rawCx =
            cRect.left - wrapRect.left - wrapEl.clientLeft + cRect.width / 2;
          const cx = Math.max(minCx, Math.min(maxCx, rawCx));
          const cy =
            cRect.top - wrapRect.top - wrapEl.clientTop + cRect.height / 2;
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

      // Glide smoothly back to fresh Eye button dock coordinates (even if keyboard shifted mid-sweep)
      const endCoords = getDockCoords();
      setTravellingEye({
        active: true,
        x: endCoords.dockX,
        y: endCoords.dockY,
        targetBlur: nextTargetBlur,
        durationMs: 250,
      });
      await wait(260);
      if (sweepRunIdRef.current !== runId) return;

      setTravellingEye((prev) => ({ ...prev, active: false }));
    } finally {
      if (vv) {
        vv.removeEventListener('resize', onViewportShift);
        vv.removeEventListener('scroll', onViewportShift);
      }
    }
  };

  // Track real inner width of auth card front face for dynamic rope scaling
  useEffect(() => {
    const el = frontInnerRef.current;
    if (!el) return;
    const updateWidth = () => {
      if (el.clientWidth > 0) {
        setContainerWidth(el.clientWidth);
      }
    };
    updateWidth();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateWidth);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, []);

  // Measure hidden mirror text width at base 18px on every username/language change
  useLayoutEffect(() => {
    const measure = () => {
      const w = textMirrorRef.current?.getBoundingClientRect().width ?? 0;
      setMeasuredBaseTextWidth(w);
    };
    measure();
    let cancelled = false;
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (!cancelled) measure();
      });
    }
    return () => {
      cancelled = true;
    };
  }, [username, t.usernameLabel, flipped, mode]);

  const clearSlingshotTimers = useCallback(() => {
    slingshotTimersRef.current.forEach((id) => window.clearTimeout(id));
    slingshotTimersRef.current = [];
    if (ropeRafRef.current !== null) {
      window.cancelAnimationFrame(ropeRafRef.current);
      ropeRafRef.current = null;
    }
    if (focusPasswordTimerRef.current) {
      window.clearTimeout(focusPasswordTimerRef.current);
      focusPasswordTimerRef.current = null;
    }
  }, []);

  const scheduleSlingshotTimeout = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(fn, ms);
    slingshotTimersRef.current.push(id);
    return id;
  }, []);

  const applyRopeMidY = useCallback((width: number, midY: number, tension = 0) => {
    currentMidYRef.current = midY;
    const d = `M 8 8 Q ${(width / 2).toFixed(1)} ${midY.toFixed(1)} ${(width - 8).toFixed(1)} 8`;
    mainPathRef.current?.setAttribute('d', d);
    if (glowPathRef.current) {
      glowPathRef.current.setAttribute('d', d);
      glowPathRef.current.setAttribute('stroke-width', (5 + tension * 4.5).toFixed(2));
      glowPathRef.current.setAttribute('opacity', (0.28 + tension * 0.34).toFixed(3));
    }
    if (ropeStopStartRef.current && ropeStopMidRef.current) {
      // Shift from golden (#fef08a / #fde047) to fiery amber/orange (#f59e0b / #ea580c) under tension
      ropeStopStartRef.current.setAttribute(
        'stop-color',
        tension > 0.45 ? '#fde047' : '#fef08a'
      );
      ropeStopMidRef.current.setAttribute(
        'stop-color',
        tension > 0.72 ? '#ea580c' : tension > 0.3 ? '#f59e0b' : '#fde047'
      );
    }
  }, []);

  const cancelSlingshot = useCallback(() => {
    clearSlingshotTimers();
    setSlingshotPhase('idle');
    setCradledLetters([]);
    setIsTrembling(false);
    setIsTensionRed(false);
    setFlyingLetters([]);
    setRopeTension(0);
    cradledRefs.current = [];
  }, [clearSlingshotTimers]);

  // Cleanup timeouts/sweeps/slingshot on unmount
  useEffect(() => {
    return () => {
      sweepRunIdRef.current += 1;
      clearSlingshotTimers();
      if (bounceTimeoutRef.current) window.clearTimeout(bounceTimeoutRef.current);
    };
  }, [clearSlingshotTimers]);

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
      const stageH = stageRef.current?.clientHeight || 380;
      const safeHalfX = Math.max(70, stageW / 2 - 62 * 0.96 - 16);
      const rx = Math.min(safeHalfX / 1.05, 195);
      const maxY = Math.max(75, stageH / 2 - 36);
      const count = PREVIEW_ORBIT_WORDS.length;

      PREVIEW_ORBIT_WORDS.forEach((item, i) => {
        const el = previewRefs.current.get(item.id);
        if (!el) return;
        const layer = i % 3;
        const theta = angle + (i / count) * Math.PI * 2;
        const cosT = Math.cos(theta);
        const sinT = Math.sin(theta);

        const x = cosT * rx * (layer === 1 ? 1.05 : 0.92);
        const bandY =
          layer === 0 ? -0.24 * stageH : layer === 1 ? -0.03 * stageH : 0.19 * stageH;
        const centerPush =
          Math.max(0, sinT) *
          Math.max(0, 1 - Math.abs(cosT) * 1.45) *
          Math.min(46, stageH * 0.11);
        const rawY = bandY + sinT * Math.min(20, stageH * 0.05) + centerPush;
        const y = Math.max(-maxY, Math.min(maxY, rawY));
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

  const switchMode = (next: 'login' | 'signup') => {
    cancelSlingshot();
    sweepRunIdRef.current += 1;
    setMode(next);
    setError(null);
    setFlipped(false);
    setPassword('');
    setBlurredChars([]);
    setIsPasswordBlurred(true);
    setTravellingEye((prev) => ({ ...prev, active: false }));
    setActiveSweepIndex(null);
  };

  // Dynamic rope width + adaptive font size so long usernames (up to 30 chars) stay strictly between circular pins
  const maxRopeWidth =
    containerWidth >= 200 ? Math.max(200, containerWidth - 28) : containerWidth;
  const minRopeWidth = Math.min(180, maxRopeWidth);
  const availableTextWidth = Math.max(120, maxRopeWidth - 40);
  const scaleRatio =
    measuredBaseTextWidth > availableTextWidth && measuredBaseTextWidth > 0
      ? availableTextWidth / measuredBaseTextWidth
      : 1;
  const adaptiveFontSize = Math.max(12.5, Math.min(18, 18 * scaleRatio));
  const effectiveTextWidth = measuredBaseTextWidth * (adaptiveFontSize / 18);
  const ropeWidth = Math.round(
    Math.min(maxRopeWidth, Math.max(minRopeWidth, Math.ceil(effectiveTextWidth) + 42))
  );
  const inputWidth = Math.max(120, ropeWidth - 28);

  // Weight physics for username underline: gently capped sag keeps curve cleanly above Continue button
  const baseSag = Math.min(18, username.length * 0.85);
  const totalSag = Math.max(0, baseSag + weightBounce);
  const restingMidY = Math.min(44, 8 + totalSag * 1.65);
  const textDropY = totalSag * 0.36;

  // Keep SVG rope aligned to restingMidY when idle
  useEffect(() => {
    if (slingshotPhase === 'idle') {
      applyRopeMidY(ropeWidth, restingMidY, username.length > 7 ? 0.25 : 0);
    }
  }, [slingshotPhase, ropeWidth, restingMidY, username.length, applyRopeMidY]);

  const handleToPassword = () => {
    if (slingshotPhase !== 'idle' || flipped) return;
    setError(null);
    const trimmed = username.trim();
    if (!trimmed) {
      setError(t.needUsername);
      return;
    }
    if (mode === 'login') {
      const validEmail = trimmed.includes('@') && trimmed.length <= 120 && LOGIN_EMAIL_REGEX.test(trimmed);
      const validUser = /^[a-zA-Z0-9_.-]{3,30}$/.test(trimmed);
      if (!validEmail && !validUser) {
        setError(t.invalidUsername);
        return;
      }
    } else if (!/^[a-zA-Z0-9_.-]{3,30}$/.test(trimmed)) {
      setError(t.invalidUsername);
      return;
    }
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }

    clearSlingshotTimers();

    if (prefersReducedMotion()) {
      setFlipped(true);
      focusPasswordTimerRef.current = window.setTimeout(() => {
        focusPasswordTimerRef.current = null;
        passwordRef.current?.focus();
      }, 280);
      return;
    }

    const activeRopeWidth = ropeWidth;
    const chars = trimmed.split('');
    const N = chars.length;
    const span = Math.min(0.84, Math.max(0.28, N * 0.06));
    const startMidY = restingMidY;
    const dropMidY = 44 + Math.min(10, Math.round(N * 0.35)); // ~45..54px
    const stretchMidY = 74 + Math.min(16, Math.round(N * 0.55)); // ~75..90px

    // Initial flat positions centered above the rope (matching the input line baseline)
    const flatSpanPx = Math.min(activeRopeWidth - 36, Math.max(24, effectiveTextWidth));
    const initialLetters: CradledLetter[] = chars.map((ch, i) => {
      const frac = N === 1 ? 0.5 : i / (N - 1);
      const flatX = activeRopeWidth / 2 - flatSpanPx / 2 + frac * flatSpanPx;
      const centerDist = Math.abs(frac - 0.5) * 2;
      return {
        char: ch,
        x: flatX,
        y: -14 + textDropY,
        tiltDeg: 0,
        delayMs: Math.round(centerDist * 26),
      };
    });

    cradledRefs.current = new Array(N).fill(null);
    setCradledLetters(initialLetters);
    setSlingshotPhase('dropping');
    setIsTrembling(false);
    setIsTensionRed(false);
    setRopeTension(0.15);

    // Animate Phase 1 ('dropping' 0 -> 380ms) + Phase 2 ('stretching' 380 -> 1150ms) smoothly via rAF
    const phaseStart = performance.now();

    const updateCradledDOM = (midY: number, progressToCurve: number, pullInFactor: number) => {
      for (let i = 0; i < N; i++) {
        const el = cradledRefs.current[i];
        if (!el) continue;
        const frac = N === 1 ? 0.5 : i / (N - 1);
        const effSpan = span * pullInFactor;
        const tCurve = N === 1 ? 0.5 : 0.5 - effSpan / 2 + frac * effSpan;
        const curvePt = computeCurvePoint(tCurve, activeRopeWidth, midY);

        const flatX = activeRopeWidth / 2 - flatSpanPx / 2 + frac * flatSpanPx;
        const flatY = -14 + textDropY;

        const targetX = curvePt.x;
        // Rest letter baseline just slightly above the curve line inside the slingshot bowl
        const targetY = curvePt.y - 11;

        const x = lerp(flatX, targetX, progressToCurve);
        const y = lerp(flatY, targetY, progressToCurve);
        const tilt = lerp(0, curvePt.tiltDeg, progressToCurve);

        el.style.transform = `translate3d(${(x - activeRopeWidth / 2).toFixed(1)}px, ${y.toFixed(1)}px, 0) translateX(-50%) rotate(${tilt.toFixed(1)}deg)`;
        el.dataset.tilt = tilt.toFixed(2);
      }
    };

    const tickSlingshot = (now: number) => {
      const elapsed = now - phaseStart;

      if (elapsed <= 380) {
        // Phase 1: letters accelerate downward onto the curved rope pouch + tiny impact catch wobble
        const p = clamp(elapsed / 380, 0, 1);
        // cubic-bezier(0.32, 0, 0.67, 0)-like gravity drop
        const easeDrop = p < 0.78 ? Math.pow(p / 0.78, 1.9) : 1 + Math.sin(((p - 0.78) / 0.22) * Math.PI) * 0.08;
        const ropeMid = lerp(startMidY, dropMidY, easeDrop);
        const tension = lerp(0.12, 0.42, clamp(p, 0, 1));
        applyRopeMidY(activeRopeWidth, ropeMid, tension);
        updateCradledDOM(ropeMid, clamp(easeDrop, 0, 1), lerp(1, 0.96, p));
        ropeRafRef.current = window.requestAnimationFrame(tickSlingshot);
        return;
      }

      if (elapsed <= 1150) {
        // Phase 2: progressive slingshot pull-back from 380 -> 1150ms
        const p = clamp((elapsed - 380) / 770, 0, 1);
        const easePull = 1 - Math.pow(1 - p, 1.85);
        const ropeMid = lerp(dropMidY, stretchMidY, easePull);
        const tension = lerp(0.42, 1, easePull);
        applyRopeMidY(activeRopeWidth, ropeMid, tension);
        updateCradledDOM(ropeMid, 1, lerp(0.96, 0.86, easePull));
        ropeRafRef.current = window.requestAnimationFrame(tickSlingshot);
        return;
      }

      ropeRafRef.current = null;
    };

    ropeRafRef.current = window.requestAnimationFrame(tickSlingshot);

    // Transition to 'stretching' at 380ms
    scheduleSlingshotTimeout(() => {
      setSlingshotPhase('stretching');
      setRopeTension(0.65);
    }, 380);

    // High-frequency tension tremble & orange-red smirk during final ~380ms (770ms -> 1150ms)
    scheduleSlingshotTimeout(() => {
      setIsTrembling(true);
      setIsTensionRed(true);
      setRopeTension(1);
    }, 770);

    // Phase 3: Snap release + Portal face-launch + Simultaneous Option A Card Flip at 1150ms
    scheduleSlingshotTimeout(() => {
      if (ropeRafRef.current !== null) {
        window.cancelAnimationFrame(ropeRafRef.current);
        ropeRafRef.current = null;
      }
      setIsTrembling(false);

      // Measure live viewport bounding rect of every cradled letter right before hiding them
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const isLong = N > 16;
      const launched: FlyingLetter[] = [];

      for (let i = 0; i < N; i++) {
        const el = cradledRefs.current[i];
        const norm = N === 1 ? 0 : (i / (N - 1)) * 2 - 1; // -1..+1
        const r1 = hashSeed(trimmed, i * 3 + 1);
        const r2 = hashSeed(trimmed, i * 3 + 2);
        const r3 = hashSeed(trimmed, i * 5 + 3);
        const r4 = hashSeed(trimmed, i * 7 + 4);
        const rect = el?.getBoundingClientRect();
        const startX = rect ? rect.left + rect.width / 2 : vw / 2 + norm * 60;
        const startY = rect ? rect.top + rect.height / 2 : vh / 2;
        const startRot = el ? Number(el.dataset.tilt || '0') : 0;

        // Radial cone blasting outward toward the viewer's face
        const centerBoost = norm === 0 ? (r1 > 0.5 ? 0.25 : -0.25) : 0;
        const tx =
          (norm + centerBoost) * (vw * 0.42) + (r1 - 0.5) * (vw * 0.16);
        const ty =
          (r2 - 0.56) * (vh * 0.62) - (1 - Math.abs(norm)) * (vh * 0.14);
        const scale = isLong ? 3.8 + r3 * 2.4 : 4.5 + r3 * 4.0;
        const rotSign = norm >= 0 ? 1 : -1;
        const rot = rotSign * (25 + r4 * 70);
        const delayMs = Math.min(55, Math.round(Math.abs(norm) * 42 + r2 * 13));
        const durationMs = 840 + Math.round(r3 * 80);

        launched.push({
          id: i,
          char: chars[i],
          startX,
          startY,
          fontSize: adaptiveFontSize,
          startRot,
          tx,
          ty,
          scale,
          rot,
          delayMs,
          durationMs,
        });
      }

      setFlyingLetters(launched);
      setCradledLetters([]);
      setSlingshotPhase('launching');
      setRopeTension(0);

      // Simultaneous Option A card flip to Password face
      setFlipped(true);

      // Springy damped elastic rope snap-back upward past y=8 then settle flat (~480ms)
      const releaseStart = performance.now();
      const releaseFromMidY = currentMidYRef.current;
      const tickSnapBack = (now: number) => {
        const p = clamp((now - releaseStart) / 480, 0, 1);
        const damped = Math.exp(-6.2 * p) * Math.cos(p * Math.PI * 3.6);
        const midY = 8 + (releaseFromMidY - 8) * damped;
        applyRopeMidY(activeRopeWidth, midY, Math.max(0, (1 - p) * 0.5));
        if (p < 1) {
          ropeRafRef.current = window.requestAnimationFrame(tickSnapBack);
        } else {
          applyRopeMidY(activeRopeWidth, 8, 0);
          ropeRafRef.current = null;
        }
      };
      ropeRafRef.current = window.requestAnimationFrame(tickSnapBack);

      // Focus password input once flip lands & incoming letters mostly clear
      focusPasswordTimerRef.current = window.setTimeout(() => {
        focusPasswordTimerRef.current = null;
        passwordRef.current?.focus();
      }, 520);

      // Clear portal burst and return phase to 'idle' (keeping flipped === true)
      scheduleSlingshotTimeout(() => {
        setFlyingLetters([]);
        setIsTensionRed(false);
        setSlingshotPhase('idle');
      }, 980);
    }, 1150);
  };

  const handleSubmit = async () => {
    setError(null);
    const trimmed = username.trim();
    if (!trimmed || !password) {
      setError(t.needBothAuth);
      return;
    }
    if (mode === 'login') {
      const validEmail = trimmed.includes('@') && trimmed.length <= 120 && LOGIN_EMAIL_REGEX.test(trimmed);
      const validUser = /^[a-zA-Z0-9_.-]{3,30}$/.test(trimmed);
      if (!validEmail && !validUser) {
        setError(t.invalidUsername);
        return;
      }
    } else if (!/^[a-zA-Z0-9_.-]{3,30}$/.test(trimmed)) {
      setError(t.invalidUsername);
      return;
    }
    if (mode === 'signup' && password.length < 6) {
      setError(t.passwordTooShort);
      return;
    }

    setSubmitting(true);
    try {
      const result =
        mode === 'signup'
          ? await signUpWithUsername(trimmed, password, gender)
          : await signInWithUsername(trimmed, password);
      const recoveryKey =
        mode === 'signup' && 'recoveryKey' in result && typeof result.recoveryKey === 'string'
          ? result.recoveryKey
          : null;
      const workspace: WorkspaceSnapshot = {
        user: result.user,
        cards: result.cards,
        studyDailyHistory: result.studyDailyHistory,
        studyPrefs: result.studyPrefs,
      };
      const usedPassword = password;
      setUsername('');
      prevUsernameLenRef.current = 0;
      setPassword('');
      setBlurredChars([]);
      setIsPasswordBlurred(true);
      setFlipped(false);

      if (recoveryKey) {
        setPendingSignup({
          workspace,
          recoveryKey,
          password: usedPassword,
        });
      } else {
        onAuthenticated(workspace);
      }
    } catch (err: unknown) {
      const firebaseErr = err as { code?: string; message?: string };
      const code = firebaseErr?.code || '';
      if (code === 'auth/email-already-in-use') {
        setError(t.usernameTaken);
      } else if (code === 'auth/email-already-taken') {
        setError(t.emailAlreadyTakenErr);
      } else if (code === 'auth/invalid-email') {
        setError(t.invalidEmailErr);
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
  const slingshotActive = slingshotPhase === 'dropping' || slingshotPhase === 'stretching';

  return (
    <main className="relative min-h-screen overflow-hidden bg-[#F7F4EE] pt-[calc(6rem+env(safe-area-inset-top))] pb-[calc(2.5rem+env(safe-area-inset-bottom))] sm:pt-[calc(7rem+env(safe-area-inset-top))] sm:pb-[calc(3.5rem+env(safe-area-inset-bottom))] dark:bg-black">
      {/* Subtle warm antique-gold wash in Light Mode */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-[55%] bg-[radial-gradient(ellipse_60%_55%_at_32%_96%,rgba(217,119,6,0.09)_0%,transparent_70%),radial-gradient(ellipse_55%_50%_at_72%_96%,rgba(3,105,161,0.06)_0%,transparent_72%)] dark:hidden"
      />
      {/* Celestial golden-yellow & deep starry-blue atmospheric glow (Dark Mode) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 hidden h-[62%] bg-[radial-gradient(ellipse_55%_55%_at_34%_96%,rgba(250,204,21,0.22)_0%,transparent_70%),radial-gradient(ellipse_60%_55%_at_68%_96%,rgba(14,116,144,0.28)_0%,rgba(29,78,216,0.14)_45%,transparent_76%)] dark:block"
      />

      <div className="relative z-10 mx-auto grid max-w-6xl grid-cols-1 items-center gap-10 px-5 sm:px-8 lg:grid-cols-12 lg:gap-12">
        {/* Left/Visual Showcase: Gold-and-Blue Transparent Cutout Portrait (closes eyes on password!) + Preview Orbit */}
        <div className="flex flex-col items-center lg:col-span-7">
          <div className="mx-auto max-w-xl text-center">
            <h1
              dir="ltr"
              className="font-instrument text-balance text-4xl leading-[1.06] tracking-tight text-[#1A1715] sm:text-5xl md:text-6xl dark:text-white"
            >
              Keep WORDS in here and in your{' '}
              <em className="italic text-[#B45309] dark:text-[#fef08a]">mind</em>
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-[#625B54] dark:text-white/60">
              {t.authHeroSubtitle}
            </p>
          </div>

          <div
            ref={stageRef}
            className="dark-gallery-frame relative mt-5 flex h-[340px] w-full max-w-[560px] items-center justify-center overflow-hidden rounded-[32px] bg-[#05070e] shadow-[0_24px_60px_rgba(26,23,21,0.18)] ring-1 ring-[#1A1715]/10 sm:h-[400px] dark:mt-4 dark:overflow-hidden dark:rounded-none dark:bg-transparent dark:shadow-none dark:ring-0"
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
                expression={portraitExpression}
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
          <div className="mt-3 flex items-center gap-3 text-xs text-[#625B54] dark:mt-2 dark:text-white/65">
            <span>{t.genderLabel}</span>
            <div
              role="group"
              aria-label={t.genderLabel}
              className="inline-flex items-center rounded-lg border border-[#1A1715]/12 bg-[#1A1715]/[0.04] p-0.5 dark:border-white/10 dark:bg-white/[0.04]"
            >
              <button
                type="button"
                onClick={() => onChangeGender('female')}
                aria-pressed={gender === 'female'}
                className={`tactile-btn-sm rounded-md px-3.5 py-1.5 text-xs font-medium cursor-pointer ${
                  gender === 'female'
                    ? 'bg-[#1A1715] text-[#FFFDF9] shadow-sm dark:bg-white dark:text-[#070812]'
                    : 'text-[#625B54] hover:text-[#1A1715] dark:text-white/65 dark:hover:text-white'
                }`}
              >
                {t.genderFemale}
              </button>
              <button
                type="button"
                onClick={() => onChangeGender('male')}
                aria-pressed={gender === 'male'}
                className={`tactile-btn-sm rounded-md px-3.5 py-1.5 text-xs font-medium cursor-pointer ${
                  gender === 'male'
                    ? 'bg-[#1A1715] text-[#FFFDF9] shadow-sm dark:bg-white dark:text-[#070812]'
                    : 'text-[#625B54] hover:text-[#1A1715] dark:text-white/65 dark:hover:text-white'
                }`}
              >
                {t.genderMale}
              </button>
            </div>
          </div>
        </div>

        {/* Right Column: 3D Flip Auth Card (Weighted Username -> Eye-Sweep Password) */}
        <div className="mx-auto w-full max-w-md lg:col-span-5">
          <div className="liquid-glass rounded-3xl bg-[#FFFDF9]/95 p-6 backdrop-blur-xl sm:p-7 dark:bg-[#07090e]/85">
            <h2 className="text-lg font-semibold text-[#1A1715] dark:text-white">{t.appTitle}</h2>
            <p className="mt-1 text-xs text-[#625B54] dark:text-white/55">{t.authSub}</p>

            {/* Login / Sign Up segmented tabs */}
            <div className="mt-5 grid grid-cols-2 gap-1.5 rounded-xl border border-[#1A1715]/10 bg-[#1A1715]/[0.04] p-1 dark:border-white/[0.06] dark:bg-white/[0.04]">
              <button
                type="button"
                onClick={() => switchMode('login')}
                className={`tactile-btn-sm rounded-lg py-2 text-sm font-medium cursor-pointer ${
                  mode === 'login'
                    ? 'bg-[#1A1715] text-[#FFFDF9] shadow-sm dark:bg-white dark:text-[#070812]'
                    : 'text-[#625B54] hover:text-[#1A1715] dark:text-white/60 dark:hover:text-white'
                }`}
              >
                {t.login}
              </button>
              <button
                type="button"
                onClick={() => switchMode('signup')}
                className={`tactile-btn-sm rounded-lg py-2 text-sm font-medium cursor-pointer ${
                  mode === 'signup'
                    ? 'bg-[#1A1715] text-[#FFFDF9] shadow-sm dark:bg-white dark:text-[#070812]'
                    : 'text-[#625B54] hover:text-[#1A1715] dark:text-white/60 dark:hover:text-white'
                }`}
              >
                {t.signup}
              </button>
            </div>

            {error && (
              <div
                role="alert"
                className="mt-4 rounded-xl border border-[#dc2626]/30 bg-[#fef2f2] px-3.5 py-2.5 text-xs leading-relaxed text-[#991b1b] dark:border-[#eb6052]/40 dark:bg-[#eb6052]/10 dark:text-[#fca5a5]"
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
              className="perspective-1400 relative mt-5 h-[252px]"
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
                    className="absolute top-3.5 end-4 text-[11px] text-[#8A8177] dark:text-white/55"
                  >
                    {mode === 'login' ? t.usernameOrEmailLabel : t.usernameLabel}
                  </label>

                  {/* Weighted centered input + dynamically growing sagging elastic SVG rope */}
                  <div
                    ref={frontInnerRef}
                    className="relative flex w-full flex-col items-center overflow-visible pt-1"
                  >
                    {/* Hidden mirror span at fixed 18px base size for exact monotonic text measurement */}
                    <span
                      ref={textMirrorRef}
                      aria-hidden="true"
                      dir="ltr"
                      className="invisible pointer-events-none absolute top-0 left-0 whitespace-pre text-[18px] font-medium tracking-wide"
                    >
                      {username || (mode === 'login' ? t.usernameOrEmailLabel : t.usernameLabel)}
                    </span>

                    <input
                      id="auth-username-input"
                      name="username"
                      type="text"
                      dir="ltr"
                      maxLength={mode === 'login' ? 120 : 30}
                      autoComplete="username"
                      autoCapitalize="off"
                      autoCorrect="off"
                      spellCheck={false}
                      readOnly={flipped || slingshotPhase !== 'idle'}
                      tabIndex={flipped || slingshotPhase !== 'idle' ? -1 : 0}
                      value={username}
                      onChange={(e) => handleUsernameChange(e.target.value)}
                      placeholder={mode === 'login' ? t.usernameOrEmailPlaceholder : t.usernameLabel}
                      style={{
                        width: `${inputWidth}px`,
                        fontSize: `${adaptiveFontSize.toFixed(2)}px`,
                        transform: `translateY(${textDropY.toFixed(1)}px)`,
                      }}
                      className={`auth-autofill-transparent relative z-10 max-w-full bg-transparent text-center font-medium leading-tight tracking-wide text-[#1A1715] placeholder:text-[#8A8177]/75 caret-[#B45309] focus:outline-none transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.34,1.56,0.64,1)] dark:text-white dark:placeholder:text-white/40 dark:caret-[#fde047] ${
                        slingshotPhase !== 'idle'
                          ? 'opacity-0 pointer-events-none'
                          : 'opacity-100'
                      }`}
                    />

                    {/* Dynamic SVG Slingshot Rope + Cradled Per-Letter Layer */}
                    <div
                      className={`pointer-events-none relative -mt-1 overflow-visible ${
                        isTrembling ? 'slingshot-tremble' : ''
                      }`}
                      style={{ width: `${ropeWidth}px`, height: '48px' }}
                    >
                      {slingshotActive && cradledLetters.length > 0 && (
                        <div
                          aria-hidden="true"
                          dir="ltr"
                          className="pointer-events-none absolute inset-0 z-20 overflow-visible"
                        >
                          {cradledLetters.map((item, idx) => (
                            <span
                              key={idx}
                              ref={(el) => {
                                cradledRefs.current[idx] = el;
                              }}
                              style={{
                                left: '50%',
                                top: '0px',
                                fontSize: `${adaptiveFontSize.toFixed(2)}px`,
                                transform: `translate3d(${(item.x - ropeWidth / 2).toFixed(1)}px, ${item.y.toFixed(1)}px, 0) translateX(-50%) rotate(0deg)`,
                              }}
                              className={`absolute font-medium leading-none tracking-wide whitespace-pre transition-colors duration-200 will-change-transform ${
                                ropeTension > 0.72
                                  ? 'text-[#B45309] drop-shadow-[0_0_8px_rgba(234,88,12,0.55)] dark:text-[#fef08a] dark:drop-shadow-[0_0_10px_rgba(249,115,22,0.85)]'
                                  : 'text-[#1A1715] dark:text-white'
                              }`}
                            >
                              {item.char}
                            </span>
                          ))}
                        </div>
                      )}

                      <svg
                        ref={ropeSvgRef}
                        viewBox={`0 0 ${ropeWidth} 48`}
                        style={{ width: `${ropeWidth}px`, height: '48px' }}
                        className="pointer-events-none max-w-full overflow-visible transition-[width] duration-200 ease-out"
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
                            <stop
                              ref={ropeStopStartRef}
                              offset="0%"
                              stopColor="#fef08a"
                            />
                            <stop
                              ref={ropeStopMidRef}
                              offset="50%"
                              stopColor={username.length > 7 ? '#f59e0b' : '#fde047'}
                            />
                            <stop offset="100%" stopColor="#ea580c" />
                          </linearGradient>
                        </defs>

                        {/* Soft glow trail under the sagging wire */}
                        <path
                          ref={glowPathRef}
                          d={`M 8 8 Q ${(ropeWidth / 2).toFixed(1)} ${restingMidY.toFixed(1)} ${(ropeWidth - 8).toFixed(1)} 8`}
                          fill="none"
                          stroke="url(#weighted-wire-grad)"
                          strokeWidth={username.length > 0 ? 5 : 2}
                          strokeLinecap="round"
                          opacity={username.length > 0 ? 0.34 : 0.18}
                        />

                        {/* Main taut-to-heavy bending elastic line */}
                        <path
                          ref={mainPathRef}
                          d={`M 8 8 Q ${(ropeWidth / 2).toFixed(1)} ${restingMidY.toFixed(1)} ${(ropeWidth - 8).toFixed(1)} 8`}
                          fill="none"
                          stroke="url(#weighted-wire-grad)"
                          strokeWidth="2.4"
                          strokeLinecap="round"
                        />

                        {/* Left & Right circular anchor pins */}
                        <circle cx={8} cy={8} r={2.5} fill="#d97706" opacity="0.9" />
                        <circle
                          cx={ropeWidth - 8}
                          cy={8}
                          r={2.5}
                          fill="#ea580c"
                          opacity="0.9"
                        />
                      </svg>
                    </div>
                  </div>

                  <button
                    type={flipped ? 'button' : 'submit'}
                    disabled={flipped || slingshotPhase !== 'idle'}
                    tabIndex={flipped || slingshotPhase !== 'idle' ? -1 : 0}
                    className={`tactile-btn mt-2 inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-[#F59E0B] via-[#D97706] to-[#B45309] px-6 py-2.5 text-sm font-bold text-[#FFFDF9] hover:brightness-105 cursor-pointer dark:from-[#fef08a] dark:via-[#facc15] dark:to-[#f59e0b] dark:text-black ${
                      slingshotActive
                        ? 'opacity-20 translate-y-4 pointer-events-none'
                        : 'opacity-100 translate-y-0'
                    }`}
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
                    className="absolute top-3.5 end-4 text-[11px] text-[#8A8177] dark:text-white/55"
                  >
                    {t.passwordLabel}
                  </label>

                  <div
                    ref={passwordFieldWrapRef}
                    dir="ltr"
                    className="relative flex w-full items-center rounded-xl border border-[#1A1715]/15 bg-[#F1ECE1]/70 px-3.5 py-2.5 focus-within:border-[#B45309]/70 dark:border-white/15 dark:bg-black/40 dark:focus-within:border-[#facc15]/75"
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
                          <span className="font-sans tracking-normal text-sm text-[#8A8177]/75 dark:text-white/35">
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
                                    ? 'scale(1.12)'
                                    : isCharBlurred
                                    ? 'scale(0.92)'
                                    : 'scale(1)',
                                }}
                                className={`inline-block transition-[filter,transform,color,opacity] duration-300 ${
                                  isUnderEye
                                    ? 'text-[#B45309] opacity-100 dark:text-[#fef08a]'
                                    : isCharBlurred
                                    ? 'text-[#0369A1]/80 opacity-80 dark:text-[#7dd3fc]/85'
                                    : 'text-[#1A1715] opacity-100 dark:text-white'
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
                        onFocus={() => {
                          setPasswordFocused(true);
                          setIsTensionRed(false);
                        }}
                        onBlur={() => setPasswordFocused(false)}
                        onScroll={(e) => {
                          if (visualLayerRef.current) {
                            visualLayerRef.current.scrollLeft =
                              e.currentTarget.scrollLeft;
                          }
                        }}
                        onChange={(e) => handlePasswordChange(e.target.value)}
                        className={`absolute inset-0 w-full bg-transparent font-mono-nums text-[15px] tracking-[0.14em] caret-[#B45309] selection:bg-[#0369A1]/20 focus:outline-none dark:caret-[#fde047] dark:selection:bg-[#38bdf8]/30 ${
                          isPasswordBlurred && !travellingEye.active && password.length > 0
                            ? 'auth-autofill-password-masked text-[#1A1715] dark:text-white'
                            : 'auth-autofill-password-overlay text-transparent'
                        }`}
                      />
                    </div>

                    {/* Eye Button Dock */}
                    <button
                      ref={eyeBtnRef}
                      type="button"
                      disabled={!flipped}
                      tabIndex={flipped ? 0 : -1}
                      onPointerDown={(e) => e.preventDefault()}
                      onClick={handleEyeToggleClick}
                      aria-label={
                        isPasswordBlurred ? t.revealPasswordAria : t.blurPasswordAria
                      }
                      aria-pressed={isPasswordBlurred}
                      className={`tactile-btn-sm ms-2 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#625B54] hover:bg-[#1A1715]/[0.08] hover:text-[#1A1715] cursor-pointer dark:text-white/70 dark:hover:bg-white/[0.08] dark:hover:text-white ${
                        travellingEye.active ? 'opacity-20 scale-90' : 'opacity-100 scale-100'
                      }`}
                    >
                      {isPasswordBlurred ? (
                        <EyeOff className="h-4 w-4 text-[#B45309] dark:text-[#fde047]" aria-hidden="true" />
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
                        className="pointer-events-none absolute z-30 -translate-x-1/2 -translate-y-1/2 flex h-7 w-7 items-center justify-center rounded-full border border-[#B45309]/70 bg-[#FFFDF9] text-[#B45309] shadow-[0_0_16px_rgba(217,119,6,0.45),0_0_10px_rgba(3,105,161,0.28)] transition-[left,top] ease-[cubic-bezier(0.22,1,0.36,1)] dark:border-[#fde047]/80 dark:bg-[#081224]/95 dark:text-[#fef08a] dark:shadow-[0_0_20px_rgba(250,204,21,0.75),0_0_12px_rgba(56,189,248,0.65)]"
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
                    className="tactile-btn mt-4 inline-flex items-center justify-center rounded-full bg-gradient-to-r from-[#F59E0B] via-[#D97706] to-[#B45309] px-6 py-2.5 text-sm font-bold text-[#FFFDF9] hover:brightness-105 disabled:opacity-50 cursor-pointer dark:from-[#fef08a] dark:via-[#facc15] dark:to-[#f59e0b] dark:text-black"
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
                      cancelSlingshot();
                      sweepRunIdRef.current += 1;
                      setTravellingEye((prev) => ({ ...prev, active: false }));
                      setActiveSweepIndex(null);
                      setFlipped(false);
                      setPasswordFocused(false);
                      setError(null);
                    }}
                    className="mt-3 text-xs text-[#625B54] underline underline-offset-4 hover:text-[#1A1715] cursor-pointer dark:text-white/60 dark:hover:text-white"
                  >
                    {t.editUsername}
                  </button>
                </div>
              </div>
            </form>

            <div className="mt-4 text-center">
              <button
                type="button"
                onClick={() => setRecoveryOpen(true)}
                className="min-h-[36px] inline-flex items-center justify-center rounded-full px-3 text-xs text-[#625B54] hover:text-[#B45309] transition-colors underline decoration-[#1A1715]/20 underline-offset-4 hover:decoration-[#B45309]/60 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] dark:text-white/55 dark:hover:text-[#fef08a] dark:decoration-white/20 dark:hover:decoration-[#fef08a]/60 dark:focus-visible:ring-[#facc15]"
              >
                {t.forgotCredentialsLink}
              </button>
            </div>

            <p className="mt-3 text-center text-[11px] font-medium tracking-[0.14em] text-[#8A8177] dark:text-white/55">
              LearN MorE
            </p>
          </div>
        </div>
      </div>

      <AccountRecoveryModal
        open={recoveryOpen}
        onClose={() => setRecoveryOpen(false)}
        lang={lang}
        onFillUsername={(recoveredUsername) => {
          setMode('login');
          cancelSlingshot();
          setFlipped(false);
          setPassword('');
          setBlurredChars([]);
          setIsPasswordBlurred(true);
          setError(null);
          handleUsernameChange(recoveredUsername);
        }}
      />

      {pendingSignup && (
        <PostSignupKeyModal
          open={Boolean(pendingSignup)}
          lang={lang}
          username={pendingSignup.workspace.user.username}
          recoveryKey={pendingSignup.recoveryKey}
          accountPassword={pendingSignup.password}
          onEmailLinked={(linkedEmail) => {
            setPendingSignup((prev) =>
              prev
                ? {
                    ...prev,
                    workspace: {
                      ...prev.workspace,
                      user: { ...prev.workspace.user, email: linkedEmail },
                    },
                  }
                : null
            );
          }}
          onContinue={() => {
            const ws = pendingSignup.workspace;
            setPendingSignup(null);
            onAuthenticated(ws);
          }}
        />
      )}

      {/* Viewport Portal Overlay for unclipped 3D slingshot face-launch letters */}
      {typeof document !== 'undefined' &&
        flyingLetters.length > 0 &&
        createPortal(
          <div
            aria-hidden="true"
            className="pointer-events-none fixed inset-0 z-[100] overflow-hidden"
          >
            {flyingLetters.map((letter) => (
              <span
                key={letter.id}
                style={
                  {
                    left: `${letter.startX.toFixed(1)}px`,
                    top: `${letter.startY.toFixed(1)}px`,
                    fontSize: `${letter.fontSize.toFixed(2)}px`,
                    fontWeight: 500,
                    letterSpacing: '0.025em',
                    '--sl-start-rot': `${letter.startRot.toFixed(1)}deg`,
                    '--sl-tx': `${letter.tx.toFixed(1)}px`,
                    '--sl-ty': `${letter.ty.toFixed(1)}px`,
                    '--sl-scale': letter.scale.toFixed(2),
                    '--sl-rot': `${letter.rot.toFixed(1)}deg`,
                    '--sl-delay': `${letter.delayMs}ms`,
                    '--sl-dur': `${letter.durationMs}ms`,
                  } as CSSProperties
                }
                className="slingshot-flying-letter"
              >
                {letter.char}
              </span>
            ))}
          </div>,
          document.body
        )}
    </main>
  );
}
