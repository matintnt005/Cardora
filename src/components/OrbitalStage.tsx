import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  GraduationCap,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react';
import {
  MASTERY_THRESHOLD,
  type Lang,
  type VocabCard,
} from '../types/vocab';
import { formatCategoryName, translations } from '../lib/i18n';
import { MeaningDisplay } from './MeaningPills';
import { highlightWordInExample, sanitizePhonetic, speakWord } from '../lib/speechAndUtils';
import heroArtworkSrc from '../assets/images/hero_mind_remaster_hd_1797351350653.jpg';

// Faithful 8K photographic remaster of the user's original hero artwork (zero extra objects added)
const HERO_IMG_ASPECT = 16 / 9;

// Exact normalized coordinates on the faithful 16:9 remaster artwork
const CROWN_IMG_X = 0.515;
const CROWN_IMG_Y = 0.505;
const EYE_IMG_X = 0.478;
const EYE_IMG_Y = 0.548;

// Map normalized image coordinates (0..1) to exact pixel coords inside an object-cover stage
function mapImagePoint(
  ix: number,
  iy: number,
  stageW: number,
  stageH: number,
  posX: number,
  posY: number
) {
  const stageAspect = stageW / Math.max(1, stageH);
  let drawW: number;
  let drawH: number;
  if (stageAspect > HERO_IMG_ASPECT) {
    drawW = stageW;
    drawH = stageW / HERO_IMG_ASPECT;
  } else {
    drawH = stageH;
    drawW = stageH * HERO_IMG_ASPECT;
  }
  const offsetX = (stageW - drawW) * posX;
  const offsetY = (stageH - drawH) * posY;
  return {
    x: offsetX + ix * drawW,
    y: offsetY + iy * drawH,
    drawW,
    drawH,
  };
}

// 5 unmistakable, richly luminous shades of yellow/gold/amber corresponding to reviewCount 0..4
export const YELLOW_STAGE_STYLES = [
  {
    stage: 0,
    core: '#fefce8',
    mid: '#fef9c3',
    outer: '#fde047',
    glow: 'rgba(254, 249, 195, 0.52)',
    ring: 'rgba(254, 249, 195, 0.65)',
    trail: 'rgba(254, 249, 195, 0.36)',
    size: 10,
    starFlare: false,
  },
  {
    stage: 1,
    core: '#fef08a',
    mid: '#fde047',
    outer: '#eab308',
    glow: 'rgba(253, 224, 71, 0.85)',
    ring: 'rgba(253, 224, 71, 0.82)',
    trail: 'rgba(253, 224, 71, 0.58)',
    size: 12,
    starFlare: false,
  },
  {
    stage: 2,
    core: '#fde047',
    mid: '#eab308',
    outer: '#a16207',
    glow: 'rgba(234, 179, 8, 0.94)',
    ring: 'rgba(234, 179, 8, 0.9)',
    trail: 'rgba(234, 179, 8, 0.72)',
    size: 14,
    starFlare: true,
  },
  {
    stage: 3,
    core: '#facc15',
    mid: '#f59e0b',
    outer: '#b45309',
    glow: 'rgba(245, 158, 11, 0.98)',
    ring: 'rgba(245, 158, 11, 0.96)',
    trail: 'rgba(245, 158, 11, 0.82)',
    size: 16,
    starFlare: true,
  },
  {
    stage: 4,
    core: '#fbbf24',
    mid: '#ea580c',
    outer: '#9a3412',
    glow: 'rgba(234, 88, 12, 1)',
    ring: 'rgba(251, 146, 60, 0.98)',
    trail: 'rgba(234, 88, 12, 0.9)',
    size: 18,
    starFlare: true,
  },
] as const;

export function getYellowStageStyle(reviewCount: number) {
  const idx = Math.max(0, Math.min(4, Math.floor(reviewCount || 0)));
  return YELLOW_STAGE_STYLES[idx];
}

function hashSeed(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

/**
 * Computes a deterministic permanent home strictly in the BLUE starry sky zones
 * of the hero image (left & right cerulean-blue sky flanks, cleanly avoiding the
 * dark upper-center cloud AND the person's head/shoulders!).
 */
function getBlueSkyStarImageCoords(cardId: string, idx: number): { ix: number; iy: number } {
  const s1 = hashSeed(cardId + '_sky_x');
  const s2 = hashSeed(cardId + '_sky_y');
  const side = idx % 2 === 0 ? 'left' : 'right';

  if (side === 'left') {
    // Left deep-blue starry sky zone (clear of the dark cloud on top & clear of person at center)
    const ix = 0.06 + s1 * 0.28; // 0.06 .. 0.34
    const iy = 0.48 + s2 * 0.38; // 0.48 .. 0.86
    return { ix, iy };
  }
  // Right deep-blue starry sky zone (clear of the dark cloud & person)
  const ix = 0.66 + s1 * 0.28; // 0.66 .. 0.94
  const iy = 0.44 + s2 * 0.42; // 0.44 .. 0.86
  return { ix, iy };
}

interface OrbitPathParams {
  orbitOffsetX: number;
  orbitLiftY: number;
  rxFactor: number;
  ryFactor: number;
  tilt: number;
  startAngle: number;
  turns: number;
  dir: number;
  crownJitterX: number;
  arcPullX: number;
  arcLiftY: number;
}

interface ParticleSeed extends OrbitPathParams {
  card: VocabCard;
  initialProgress: number;
  speed: number;
}

interface BgStar {
  x: number;
  y: number;
  radius: number;
  baseAlpha: number;
  twinkleSpeed: number;
  twinklePhase: number;
  tint: string;
}

// Smooth cubic Bezier point evaluator
function cubicBezier(
  t: number,
  p0: number,
  p1: number,
  p2: number,
  p3: number
): number {
  const u = 1 - t;
  return (
    u * u * u * p0 +
    3 * u * u * t * p1 +
    3 * u * t * t * p2 +
    t * t * t * p3
  );
}

/**
 * Evaluates a real word particle's 3-phase neural loop:
 *   Phase 1 [0.00 -> 0.22]: Emerges from inside the glowing brain crown up into the cosmic cloud
 *   Phase 2 [0.22 -> 0.72]: Swirls/orbits gracefully around the starry cloud above the head
 *   Phase 3 [0.72 -> 1.00]: Curves smoothly forward in front of their gaze and enters back through the EYE!
 */
function evaluateBrainToEyePath(
  p: number,
  params: OrbitPathParams,
  crownX: number,
  crownY: number,
  eyeX: number,
  eyeY: number,
  stageW: number,
  stageH: number
) {
  const maxSpanX = Math.min(stageW * 0.36, 390);
  const maxSpanY = Math.min(stageH * 0.28, 225);

  const cx = crownX + params.orbitOffsetX * maxSpanX;
  const cy = crownY - params.orbitLiftY * maxSpanY;
  const rx = params.rxFactor * maxSpanX;
  const ry = params.ryFactor * maxSpanY;
  const cosTilt = Math.cos(params.tilt);
  const sinTilt = Math.sin(params.tilt);

  const orbitPoint = (angle: number) => {
    const lx = Math.cos(angle) * rx;
    const ly = Math.sin(angle) * ry;
    return {
      x: cx + lx * cosTilt - ly * sinTilt,
      y: cy + lx * sinTilt + ly * cosTilt,
    };
  };

  const orbitTangent = (angle: number) => {
    const dlx = -Math.sin(angle) * rx * params.dir;
    const dly = Math.cos(angle) * ry * params.dir;
    return {
      x: dlx * cosTilt - dly * sinTilt,
      y: dlx * sinTilt + dly * cosTilt,
    };
  };

  const startX = crownX + params.crownJitterX * Math.min(stageW * 0.035, 24);
  const startY = crownY + 2;

  const entryPt = orbitPoint(params.startAngle);
  const entryTan = orbitTangent(params.startAngle);

  const totalAngle = params.turns * Math.PI * 2 * params.dir;
  const exitAngle = params.startAngle + totalAngle;
  const exitPt = orbitPoint(exitAngle);
  const exitTan = orbitTangent(exitAngle);

  let x = startX;
  let y = startY;
  let alpha = 1;
  let scaleFactor = 1;

  if (p < 0.22) {
    // Phase 1: Eruption out of the glowing brain crown into the orbital swirl
    const t = p / 0.22;
    const ease = 1 - Math.pow(1 - t, 2.2);
    const c1x = startX + (entryPt.x - startX) * 0.25;
    const c1y = startY - maxSpanY * 0.42;
    const c2x = entryPt.x - entryTan.x * 0.22;
    const c2y = entryPt.y - entryTan.y * 0.22;

    x = cubicBezier(ease, startX, c1x, c2x, entryPt.x);
    y = cubicBezier(ease, startY, c1y, c2y, entryPt.y);
    alpha = Math.min(1, t / 0.25);
    scaleFactor = 0.62 + ease * 0.42;
  } else if (p < 0.72) {
    // Phase 2: Swirling gracefully through the starry dark cloud
    const t = (p - 0.22) / 0.5;
    const angle = params.startAngle + t * totalAngle;
    const pt = orbitPoint(angle);
    x = pt.x;
    y = pt.y;
    alpha = 1;
    scaleFactor = 0.96 + 0.18 * Math.sin(angle + Math.PI * 0.5);
  } else {
    // Phase 3: Swoop smoothly in front of the left-facing gaze and absorb straight into the EYE
    const t = (p - 0.72) / 0.28;
    const ease = t * t * (3 - 2 * t);

    const c1x = exitPt.x + exitTan.x * 0.28;
    const c1y = exitPt.y + exitTan.y * 0.28;
    const pull = Math.min(stageW * 0.14, 125) * params.arcPullX;
    const lift = Math.min(stageH * 0.08, 55) * params.arcLiftY;
    const c2x = eyeX - pull;
    const c2y = eyeY - lift;

    x = cubicBezier(ease, exitPt.x, c1x, c2x, eyeX);
    y = cubicBezier(ease, exitPt.y, c1y, c2y, eyeY);

    scaleFactor = 1.0 - ease * 0.55;
    alpha = t > 0.85 ? Math.max(0, (1 - t) / 0.15) : 1;
  }

  return { x, y, alpha, scaleFactor };
}

interface OrbitalStageProps {
  lang: Lang;
  onToggleLang: () => void;
  username: string;
  activeCards: VocabCard[];
  masteredCards: VocabCard[];
  masteredCount: number;
  scheduledDueCount: number;
  remainingNewTodayCount: number;
  heroDismissedToday: boolean;
  selectedCardId: string | null;
  onSelectCard: (cardId: string) => void;
  onMarkReviewed: (card: VocabCard) => Promise<void>;
  onUnmaster: (cardId: string) => Promise<void>;
  onOpenMastered: () => void;
  onStartDueReview: () => void;
  onAddStarterPack: () => Promise<void>;
  addingStarter: boolean;
}

const MAX_PARTICLES = 42;
const MASTERED_WAVE_SIZE = 12;

export const OrbitalStage = memo(function OrbitalStage({
  lang,
  onToggleLang,
  username,
  activeCards,
  masteredCards,
  masteredCount,
  scheduledDueCount,
  remainingNewTodayCount,
  heroDismissedToday,
  selectedCardId,
  onSelectCard,
  onMarkReviewed,
  onUnmaster,
  onOpenMastered,
  onStartDueReview,
  onAddStarterPack,
  addingStarter,
}: OrbitalStageProps) {
  const t = translations[lang];
  const vistaRef = useRef<HTMLDivElement | null>(null);
  const skyCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const particleRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const progressMapRef = useRef<Map<string, number>>(new Map());
  const pausedRef = useRef<boolean>(false);
  const hoveredIdRef = useRef<string | null>(null);
  const expandedIdRef = useRef<string | null>(null);
  const selectedCardIdRef = useRef<string | null>(selectedCardId);
  const stageFilterRef = useRef<number | null>(null);

  // Strictly event-driven eye flash (0 at rest -> spikes to 1 ONLY when a real word particle enters the eye!)
  const eyeFlashRef = useRef<number>(0);

  const [vistaSize, setVistaSize] = useState<{ w: number; h: number }>({
    w: 1200,
    h: 720,
  });
  const [isPaused, setIsPaused] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [expandedCardId, setExpandedCardId] = useState<string | null>(null);
  const [expandedFlipped, setExpandedFlipped] = useState(false);
  const [stageFilter, setStageFilter] = useState<number | null>(null);
  const [reviewingBusy, setReviewingBusy] = useState(false);
  const [graduatingCard, setGraduatingCard] = useState(false);
  const [ctaExiting, setCtaExiting] = useState(false);
  const [masteredWaveIndex, setMasteredWaveIndex] = useState(0);
  const ctaTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (ctaTimerRef.current !== null) {
        window.clearTimeout(ctaTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    pausedRef.current = isPaused;
  }, [isPaused]);

  useEffect(() => {
    hoveredIdRef.current = hoveredId;
  }, [hoveredId]);

  useEffect(() => {
    expandedIdRef.current = expandedCardId;
  }, [expandedCardId]);

  useEffect(() => {
    selectedCardIdRef.current = selectedCardId;
  }, [selectedCardId]);

  useEffect(() => {
    stageFilterRef.current = stageFilter;
  }, [stageFilter]);

  // Track vista container dimensions so stationary mastered stars align exactly in the blue sky
  useEffect(() => {
    const el = vistaRef.current;
    if (!el) return;
    const update = () => {
      setVistaSize({ w: el.clientWidth || 1200, h: el.clientHeight || 720 });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Close expanded stationary card on Escape
  useEffect(() => {
    if (!expandedCardId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setExpandedCardId(null);
        setExpandedFlipped(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [expandedCardId]);

  // Build deterministic Brain -> Swirl -> Eye trajectories for every active word
  const particles = useMemo<ParticleSeed[]>(() => {
    const visible = activeCards.slice(0, MAX_PARTICLES);
    const total = visible.length;
    return visible.map((card, idx) => {
      const s1 = hashSeed(card.id + '_a');
      const s2 = hashSeed(card.id + '_b');
      const s3 = hashSeed(card.id + '_c');
      const s4 = hashSeed(card.id + '_d');

      const lane = total > 1 ? (idx / (total - 1)) * 2 - 1 : 0;

      return {
        card,
        initialProgress: (idx / Math.max(1, total) + s2 * 0.11) % 1,
        speed: 0.036 + s3 * 0.017, // unhurried, clickable swirling orbit then swoop into eye
        orbitOffsetX: -0.14 + lane * 0.36 + (s1 - 0.5) * 0.22,
        orbitLiftY: 0.64 + s2 * 0.56,
        rxFactor: 0.36 + s1 * 0.46,
        ryFactor: 0.2 + s3 * 0.26,
        tilt: (s4 - 0.5) * 0.42,
        startAngle: s1 * Math.PI * 2,
        turns: 1.05 + s4 * 0.55,
        dir: idx % 2 === 0 ? -1 : 1,
        crownJitterX: (s2 - 0.5) * 1.6,
        arcPullX: 0.8 + s3 * 0.85,
        arcLiftY: 0.35 + s4 * 0.85,
      };
    });
  }, [activeCards]);

  const totalMasteredWaves = Math.max(1, Math.ceil(masteredCards.length / MASTERED_WAVE_SIZE));

  // Auto-cycle through the full masteredCards pool when more than 12 words are mastered
  useEffect(() => {
    if (masteredCards.length <= MASTERED_WAVE_SIZE || isPaused || expandedCardId || hoveredId) {
      return;
    }
    const timer = window.setInterval(() => {
      setMasteredWaveIndex((prev) => (prev + 1) % totalMasteredWaves);
    }, 8500);
    return () => window.clearInterval(timer);
  }, [masteredCards.length, totalMasteredWaves, isPaused, expandedCardId, hoveredId]);

  const visibleMasteredWave = useMemo(() => {
    if (masteredCards.length <= MASTERED_WAVE_SIZE) return masteredCards;
    const safeWave = masteredWaveIndex % totalMasteredWaves;
    const start = safeWave * MASTERED_WAVE_SIZE;
    const slice = masteredCards.slice(start, start + MASTERED_WAVE_SIZE);
    if (slice.length < MASTERED_WAVE_SIZE) {
      return slice.concat(masteredCards.slice(0, MASTERED_WAVE_SIZE - slice.length));
    }
    return slice;
  }, [masteredCards, masteredWaveIndex, totalMasteredWaves]);

  // Compute permanent fixed screen positions in the BLUE starry sky for the active wave of Mastered (5/5) words
  const blueSkyMasteredStars = useMemo(() => {
    const { w, h } = vistaSize;
    const isCompact = w < 640;
    const posX = 0.5;
    const posY = isCompact ? 0.62 : 0.65;

    return visibleMasteredWave.map((card, idx) => {
      const { ix, iy } = getBlueSkyStarImageCoords(card.id, idx);
      const mapped = mapImagePoint(ix, iy, w, h, posX, posY);

      // Keep every mastered star safely inside the visible blue sky flanks even on narrow portrait phones
      let x = mapped.x;
      let y = mapped.y;
      if (isCompact) {
        const s1 = hashSeed(card.id + '_mob_x');
        const s2 = hashSeed(card.id + '_mob_y');
        const isLeft = idx % 2 === 0;
        x = isLeft ? w * (0.08 + s1 * 0.22) : w * (0.70 + s1 * 0.22);
        y = h * (0.46 + s2 * 0.40);
      } else {
        x = Math.max(26, Math.min(w - 26, x));
        y = Math.max(96, Math.min(h - 32, y));
      }

      const twinkleDelay = (hashSeed(card.id + '_tw') * 3.2).toFixed(2);
      return { card, x, y, twinkleDelay };
    });
  }, [visibleMasteredWave, vistaSize]);

  // Unified 60fps Retina engine:
  // 1) Crisp twinkling background stars + subtle crown radiance
  // 2) Prominent luminous comet trails behind EVERY real word particle
  // 3) Real word particle DOM positioning (Brain -> Swirl -> Eye-Entry)
  // 4) Eye-entry flash ONLY when a real word particle actually enters the eye (0 glow at rest!)
  useEffect(() => {
    const canvas = skyCanvasRef.current;
    const container = vistaRef.current;
    if (!canvas || !container) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Seed initial progress only for newly added cards so existing ones keep smooth motion
    particles.forEach((p) => {
      if (!progressMapRef.current.has(p.card.id)) {
        progressMapRef.current.set(p.card.id, p.initialProgress);
      }
    });

    let width = container.clientWidth || 1200;
    let height = container.clientHeight || 720;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = container.clientWidth || 1200;
      height = container.clientHeight || 720;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    // Subtle crisp background stars in the deep blue sky
    const starTints = ['#ffffff', '#e0f2fe', '#bae6fd'];
    const stars: BgStar[] = Array.from({ length: 95 }, (_, i) => {
      const a = hashSeed(`star_a_${i}`);
      const b = hashSeed(`star_b_${i}`);
      const c = hashSeed(`star_c_${i}`);
      return {
        x: a,
        y: b * 0.92,
        radius: 0.45 + Math.pow(c, 2.5) * 1.05,
        baseAlpha: 0.16 + b * 0.45,
        twinkleSpeed: 0.8 + c * 1.9,
        twinklePhase: a * Math.PI * 2,
        tint: starTints[i % starTints.length],
      };
    });

    let rafId = 0;
    let isVisible = true;
    let lastTime = performance.now();
    let elapsed = 0;

    const frame = (now: number) => {
      if (!isVisible) {
        rafId = 0;
        return;
      }
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const globallyPaused = pausedRef.current || expandedIdRef.current !== null;
      if (!globallyPaused) {
        elapsed += dt;
      }

      ctx.clearRect(0, 0, width, height);

      const isCompact = width < 640;
      const posX = 0.5;
      const posY = isCompact ? 0.62 : 0.65;

      const crown = mapImagePoint(CROWN_IMG_X, CROWN_IMG_Y, width, height, posX, posY);
      const eye = mapImagePoint(EYE_IMG_X, EYE_IMG_Y, width, height, posX, posY);

      // 1. Subtle pin-sharp twinkling stars across the sky
      for (let i = 0; i < stars.length; i++) {
        const s = stars[i];
        const sx = s.x * width;
        const sy = s.y * height;
        const twinkle =
          0.5 + 0.5 * Math.sin(elapsed * s.twinkleSpeed + s.twinklePhase);
        ctx.globalAlpha = s.baseAlpha * twinkle;
        ctx.fillStyle = s.tint;
        ctx.beginPath();
        ctx.arc(sx, sy, s.radius, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';

      // 2. Softly breathing golden radiance right over the open brain crown
      const crownPulse = 0.85 + 0.15 * Math.sin(elapsed * 1.4);
      const crownRadius = Math.min(width * 0.21, 210) * crownPulse;
      const crownGrad = ctx.createRadialGradient(
        crown.x,
        crown.y - 6,
        2,
        crown.x,
        crown.y - crownRadius * 0.24,
        crownRadius
      );
      crownGrad.addColorStop(0, `rgba(254, 249, 195, ${(0.18 * crownPulse).toFixed(3)})`);
      crownGrad.addColorStop(0.35, `rgba(250, 204, 21, ${(0.08 * crownPulse).toFixed(3)})`);
      crownGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.globalAlpha = 1;
      ctx.fillStyle = crownGrad;
      ctx.beginPath();
      ctx.arc(crown.x, crown.y - crownRadius * 0.2, crownRadius, 0, Math.PI * 2);
      ctx.fill();

      // 3. Advance EVERY real word particle, paint its silky golden comet trail, and detect exact EYE ENTRY!
      particles.forEach((p) => {
        const el = particleRefs.current.get(p.card.id);
        const isHovered = hoveredIdRef.current === p.card.id;
        const prevProg = progressMapRef.current.get(p.card.id) ?? p.initialProgress;
        let prog = prevProg;

        if (!globallyPaused && !isHovered) {
          prog += p.speed * dt;
          // Trigger the golden eye flash ONLY at the exact moment this real word particle enters the eye!
          if (prevProg < 0.965 && prog >= 0.965) {
            eyeFlashRef.current = 1.0;
          }
          if (prog >= 1) {
            prog -= 1;
          }
          progressMapRef.current.set(p.card.id, prog);
        }

        const pos = evaluateBrainToEyePath(
          prog,
          p,
          crown.x,
          crown.y,
          eye.x,
          eye.y,
          width,
          height
        );

        const cardStage = Math.max(0, Math.min(4, Math.floor(p.card.reviewCount || 0)));
        const stageStyle = YELLOW_STAGE_STYLES[cardStage];
        let alpha = pos.alpha;
        const activeFilter = stageFilterRef.current;
        if (activeFilter !== null && cardStage !== activeFilter) {
          alpha *= 0.14;
        }

        // Draw luminous comet ribbon trail directly behind this real word particle so it's unmistakably visible!
        if (alpha > 0.08 && prog > 0.02) {
          const trailSteps = 9;
          const trailSpan = 0.048;
          let lastX = pos.x;
          let lastY = pos.y;

          for (let s = 1; s <= trailSteps; s++) {
            const tp = prog - (s / trailSteps) * trailSpan;
            if (tp < 0.005) break;
            const tPos = evaluateBrainToEyePath(
              tp,
              p,
              crown.x,
              crown.y,
              eye.x,
              eye.y,
              width,
              height
            );
            const segFrac = 1 - s / (trailSteps + 1);
            ctx.globalAlpha = alpha * segFrac * segFrac * 0.65;
            ctx.strokeStyle = stageStyle.mid;
            ctx.lineWidth = Math.max(0.9, stageStyle.size * 0.24 * segFrac);
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(lastX, lastY);
            ctx.lineTo(tPos.x, tPos.y);
            ctx.stroke();
            lastX = tPos.x;
            lastY = tPos.y;
          }
        }

        // Position the clickable particle button cleanly
        if (el) {
          const isSelected = selectedCardIdRef.current === p.card.id;
          const scale = isHovered
            ? 1.55
            : isSelected
            ? Math.max(0.7, pos.scaleFactor * 1.25)
            : pos.scaleFactor;

          el.style.transform = `translate3d(${pos.x.toFixed(1)}px, ${pos.y.toFixed(1)}px, 0) translate(-50%, -50%) scale(${scale.toFixed(3)})`;
          el.style.opacity = Math.max(0.04, Math.min(1, alpha)).toFixed(3);
          el.style.zIndex = isHovered ? '36' : '24';
        }
      });

      // 4. Event-driven EYE FLASH: strictly ZERO glow at rest; flashes brightly ONLY right after a word particle enters the eye!
      if (!globallyPaused && eyeFlashRef.current > 0.004) {
        eyeFlashRef.current *= Math.pow(0.018, dt); // crisp ~0.55s golden absorption decay back to 0
        if (eyeFlashRef.current < 0.005) eyeFlashRef.current = 0;
      }

      if (eyeFlashRef.current > 0.005) {
        const f = eyeFlashRef.current;
        const flareR = 12 + f * 24;
        const eyeGrad = ctx.createRadialGradient(
          eye.x,
          eye.y,
          0.5,
          eye.x,
          eye.y,
          flareR
        );
        eyeGrad.addColorStop(0, `rgba(255, 255, 255, ${(0.98 * f).toFixed(3)})`);
        eyeGrad.addColorStop(0.28, `rgba(254, 240, 138, ${(0.78 * f).toFixed(3)})`);
        eyeGrad.addColorStop(0.65, `rgba(245, 158, 11, ${(0.34 * f).toFixed(3)})`);
        eyeGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.globalAlpha = 1;
        ctx.fillStyle = eyeGrad;
        ctx.beginPath();
        ctx.arc(eye.x, eye.y, flareR, 0, Math.PI * 2);
        ctx.fill();

        // Crisp 4-point star glint right at the pupil when a particle is absorbed
        const rayLen = 8 + f * 18;
        ctx.globalAlpha = f * 0.92;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(eye.x - rayLen, eye.y - 0.65, rayLen * 2, 1.3);
        ctx.fillRect(eye.x - 0.65, eye.y - rayLen, 1.3, rayLen * 2);
      }

      ctx.restore();
      ctx.globalAlpha = 1;

      if (isVisible) {
        rafId = requestAnimationFrame(frame);
      } else {
        rafId = 0;
      }
    };

    const startLoop = () => {
      if (!rafId && isVisible) {
        lastTime = performance.now();
        rafId = requestAnimationFrame(frame);
      }
    };

    const io =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              const entry = entries[0];
              if (!entry) return;
              isVisible = entry.isIntersecting;
              if (isVisible) {
                startLoop();
              } else if (rafId) {
                cancelAnimationFrame(rafId);
                rafId = 0;
              }
            },
            { threshold: 0 }
          )
        : null;
    io?.observe(container);

    rafId = requestAnimationFrame(frame);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      io?.disconnect();
      ro.disconnect();
    };
  }, [particles]);

  // Allow clicking either an active mind particle OR a stationary mastered star in the blue sky!
  const expandedCard = useMemo(
    () =>
      activeCards.find((c) => c.id === expandedCardId) ||
      masteredCards.find((c) => c.id === expandedCardId) ||
      null,
    [activeCards, masteredCards, expandedCardId]
  );

  // Close expanded card only if deleted completely from both active and mastered lists
  useEffect(() => {
    if (expandedCardId && !expandedCard) {
      setExpandedCardId(null);
      setExpandedFlipped(false);
    }
  }, [expandedCardId, expandedCard]);

  const handleExpandedMarkReviewed = async () => {
    if (!expandedCard || reviewingBusy) return;
    const willMaster = (expandedCard.reviewCount || 0) + 1 >= MASTERY_THRESHOLD;
    setReviewingBusy(true);
    if (willMaster) {
      setGraduatingCard(true);
      await new Promise((r) => setTimeout(r, 560));
      setGraduatingCard(false);
    }
    try {
      await onMarkReviewed(expandedCard);
      if (willMaster) {
        // Close card so the user immediately watches it shine permanently as a fixed star in the blue sky!
        setExpandedCardId(null);
        setExpandedFlipped(false);
      }
    } finally {
      setReviewingBusy(false);
    }
  };

  const handleExpandedUnmaster = async () => {
    if (!expandedCard || reviewingBusy) return;
    setReviewingBusy(true);
    try {
      await onUnmaster(expandedCard.id);
      setExpandedCardId(null);
      setExpandedFlipped(false);
    } finally {
      setReviewingBusy(false);
    }
  };

  return (
    <section id="orbit-stage" className="relative flex w-full flex-col bg-[#F7F4EE] dark:bg-black">
      {/* Editorial Inscription: on ivory above framed gallery in Light Mode, overlaid inside hero sky in Dark Mode */}
      <div className="pointer-events-none relative z-30 flex flex-col items-center px-5 pt-[calc(5.1rem+env(safe-area-inset-top))] pb-4 text-center sm:pt-[calc(5.65rem+env(safe-area-inset-top))] sm:pb-5 dark:absolute dark:inset-x-0 dark:top-0 dark:pb-0 dark:sm:pt-[calc(5.85rem+env(safe-area-inset-top))]">
        <h1
          dir="ltr"
          className="font-instrument text-balance text-[1.5rem] leading-tight tracking-[0.015em] text-[#1A1715] sm:text-3xl md:text-[2.2rem] dark:text-white/80 dark:drop-shadow-[0_2px_18px_rgba(0,0,0,0.85)]"
        >
          Keep WORDS in here and in your{' '}
          <em className="italic text-[#B45309] dark:text-[#fef08a]/95">mind</em>
        </h1>

        {/* Quick-Start Study Access: calm daily count, dismisses for the rest of today on first click */}
        {!heroDismissedToday &&
          (scheduledDueCount > 0 || remainingNewTodayCount > 0) &&
          (activeCards.length > 0 || masteredCards.length > 0) && (
            <div
              className={`mt-3.5 flex flex-wrap items-center justify-center gap-2 transition-all duration-300 ${
                ctaExiting
                  ? 'pointer-events-none -translate-y-2 opacity-0'
                  : 'pointer-events-auto translate-y-0 opacity-100'
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  if (ctaExiting) return;
                  setCtaExiting(true);
                  if (ctaTimerRef.current !== null) {
                    window.clearTimeout(ctaTimerRef.current);
                  }
                  ctaTimerRef.current = window.setTimeout(() => {
                    onStartDueReview();
                  }, 260);
                }}
                className="tactile-btn inline-flex min-h-[42px] items-center gap-2 rounded-full bg-gradient-to-r from-[#F59E0B] via-[#D97706] to-[#B45309] px-5 py-2 text-xs font-bold text-[#FFFDF9] shadow-[0_8px_24px_rgba(180,83,9,0.28)] hover:brightness-105 cursor-pointer sm:text-[13px] dark:from-[#fef08a] dark:via-[#facc15] dark:to-[#f59e0b] dark:text-black dark:shadow-[0_8px_28px_rgba(250,204,21,0.35)]"
              >
                <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                <span className="font-mono-nums">
                  {t.startTodaysReviewSmart(scheduledDueCount, remainingNewTodayCount)}
                </span>
              </button>
            </div>
          )}

        {/* Compact Empty State CTA kept high above the head when user has 0 active & 0 mastered cards */}
        {activeCards.length === 0 && masteredCards.length === 0 && (
          <div className="liquid-glass pointer-events-auto mt-4 w-full max-w-sm rounded-2xl bg-[#FFFDF9]/92 px-4 py-3.5 text-center dark:bg-black/60">
            <p className="text-xs font-semibold text-[#1A1715] dark:text-white">{t.orbitEmptyTitle}</p>
            <p className="mt-1 text-[11px] leading-relaxed text-[#625B54] dark:text-white/70">
              {t.orbitEmptySub}
            </p>
            <button
              type="button"
              disabled={addingStarter}
              onClick={onAddStarterPack}
              className="tactile-btn mt-3 inline-flex min-h-[40px] items-center gap-2 rounded-full bg-[#1A1715] px-4 py-2 text-xs font-semibold text-[#FFFDF9] hover:bg-[#2F2924] disabled:opacity-50 cursor-pointer dark:bg-white dark:text-black dark:hover:bg-white/90"
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{addingStarter ? t.addingStarterPack : t.addStarterPack}</span>
            </button>
          </div>
        )}
      </div>

      {/* PART A: Framed night-gallery container in Light Mode, full-bleed faithful 8K hero vista in Dark Mode */}
      <div className="mx-3 mb-4 sm:mx-6 sm:mb-5 dark:mx-0 dark:mb-0">
      <div
        ref={vistaRef}
        className="dark-gallery-frame relative h-[60vh] min-h-[420px] max-h-[680px] w-full overflow-hidden rounded-[28px] bg-black shadow-[0_24px_60px_rgba(26,23,21,0.18)] ring-1 ring-[#1A1715]/10 sm:h-[68vh] sm:min-h-[520px] sm:rounded-[36px] dark:h-[78vh] dark:min-h-[540px] dark:max-h-[860px] dark:rounded-none dark:shadow-none dark:ring-0 dark:sm:h-[86vh] dark:sm:min-h-[660px]"
      >
        {/* Faithful 8K remaster of the exact original poster artwork */}
        <img
          src={heroArtworkSrc}
          alt=""
          aria-hidden="true"
          referrerPolicy="no-referrer"
          decoding="async"
          fetchPriority="high"
          className="pointer-events-none absolute inset-0 h-full w-full select-none object-cover object-[50%_62%] sm:object-[50%_65%]"
        />

        {/* Crisp Retina 60fps canvas: stars, crown glow, word comet trails & event-driven eye-entry flash */}
        <canvas
          ref={skyCanvasRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10 h-full w-full"
        />

        {/* Gentle top & bottom edge scrims only — leaves face, eye, brain glow, and starry sky crystal clear */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 z-10 h-28 bg-gradient-to-b from-black/55 via-black/15 to-transparent"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-16 bg-gradient-to-t from-black via-black/30 to-transparent"
        />

        {/* Stationary Mastered Stars (5/5 completed words) fixed permanently in the BLUE sky! */}
        <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
          {blueSkyMasteredStars.map(({ card, x, y, twinkleDelay }) => {
            const isHovered = hoveredId === card.id;
            const isExpanded = expandedCardId === card.id;

            return (
              <button
                key={card.id}
                type="button"
                style={{
                  transform: `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%) scale(${
                    isHovered || isExpanded ? 1.4 : 1
                  })`,
                }}
                onMouseEnter={() => setHoveredId(card.id)}
                onMouseLeave={() =>
                  setHoveredId((prev) => (prev === card.id ? null : prev))
                }
                onFocus={() => setHoveredId(card.id)}
                onBlur={() =>
                  setHoveredId((prev) => (prev === card.id ? null : prev))
                }
                onClick={() => {
                  setExpandedCardId(card.id);
                  setExpandedFlipped(false);
                }}
                aria-label={`${card.word} (${MASTERY_THRESHOLD}/${MASTERY_THRESHOLD} ${t.masteredLabel})`}
                className="pointer-events-auto absolute left-0 top-0 flex h-10 w-10 items-center justify-center rounded-full cursor-pointer transition-transform duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#fef08a]"
              >
                {/* Celestial blue-gold radiant halo */}
                <span
                  aria-hidden="true"
                  style={{
                    animationDelay: `${twinkleDelay}s`,
                    background:
                      'radial-gradient(circle, rgba(254,249,195,0.75) 0%, rgba(125,211,252,0.45) 45%, transparent 74%)',
                  }}
                  className="pointer-events-none absolute h-8 w-8 rounded-full animate-particle-shimmer"
                />

                {/* Crisp 4-point celestial star rays */}
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute h-[1.5px] w-7 bg-gradient-to-r from-transparent via-[#fefce8] to-transparent opacity-95"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute h-7 w-[1.5px] bg-gradient-to-b from-transparent via-[#fefce8] to-transparent opacity-95"
                />

                {/* Brilliant permanent pure-white & gold star core */}
                <span
                  aria-hidden="true"
                  style={{
                    background:
                      'radial-gradient(circle at 38% 38%, #ffffff 0%, #fef08a 58%, #38bdf8 100%)',
                    boxShadow:
                      '0 0 14px rgba(254, 240, 138, 0.95), 0 0 24px rgba(56, 189, 248, 0.7)',
                  }}
                  className="pointer-events-none relative h-3 w-3 rounded-full"
                />

                {/* Subtle ring when hovered or open */}
                {(isHovered || isExpanded) && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute h-8 w-8 rounded-full border border-[#fef08a]/85"
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* Interactive Layer: Prominent PURE Golden Word Particles (Brain -> Swirl -> Eye) */}
        <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
          {particles.map(({ card }) => {
            const style = getYellowStageStyle(card.reviewCount);
            const isHovered = hoveredId === card.id;
            const isExpanded = expandedCardId === card.id;

            return (
              <button
                key={card.id}
                type="button"
                ref={(el) => {
                  if (el) particleRefs.current.set(card.id, el);
                  else particleRefs.current.delete(card.id);
                }}
                onMouseEnter={() => setHoveredId(card.id)}
                onMouseLeave={() =>
                  setHoveredId((prev) => (prev === card.id ? null : prev))
                }
                onFocus={() => setHoveredId(card.id)}
                onBlur={() =>
                  setHoveredId((prev) => (prev === card.id ? null : prev))
                }
                onClick={() => {
                  onSelectCard(card.id);
                  setExpandedCardId(card.id);
                  setExpandedFlipped(false);
                }}
                aria-label={`${card.word} (${card.reviewCount || 0}/${MASTERY_THRESHOLD})`}
                className="pointer-events-auto absolute left-0 top-0 flex h-11 w-11 items-center justify-center rounded-full cursor-pointer will-change-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#fde047]"
              >
                {/* Wide glowing golden aura so every word orb stands out unmistakably */}
                <span
                  aria-hidden="true"
                  style={{
                    width: `${style.size * 2.8}px`,
                    height: `${style.size * 2.8}px`,
                    background: `radial-gradient(circle, ${style.glow} 0%, transparent 70%)`,
                  }}
                  className="pointer-events-none absolute rounded-full animate-particle-shimmer"
                />

                {/* Subtle delicate luminous orbit ring around the particle */}
                <span
                  aria-hidden="true"
                  style={{
                    width: `${style.size + 7}px`,
                    height: `${style.size + 7}px`,
                    borderColor: style.ring,
                  }}
                  className="pointer-events-none absolute rounded-full border opacity-55"
                />

                {/* Crisp 4-point star flare for stages 2, 3, and 4 */}
                {style.starFlare && (
                  <>
                    <span
                      aria-hidden="true"
                      style={{
                        width: `${style.size * 2.35}px`,
                        height: '1.5px',
                        background: `linear-gradient(90deg, transparent, ${style.core}, transparent)`,
                      }}
                      className="pointer-events-none absolute opacity-95"
                    />
                    <span
                      aria-hidden="true"
                      style={{
                        height: `${style.size * 2.35}px`,
                        width: '1.5px',
                        background: `linear-gradient(180deg, transparent, ${style.core}, transparent)`,
                      }}
                      className="pointer-events-none absolute opacity-95"
                    />
                  </>
                )}

                {/* Crisp radiant luminous particle core (distinct color per review stage) */}
                <span
                  aria-hidden="true"
                  style={{
                    width: `${style.size}px`,
                    height: `${style.size}px`,
                    background: `radial-gradient(circle at 35% 35%, ${style.core} 0%, ${style.mid} 55%, ${style.outer} 100%)`,
                    boxShadow: `0 0 ${style.size * 1.45}px ${style.glow}, 0 0 ${style.size * 0.5}px ${style.mid}`,
                  }}
                  className="pointer-events-none relative rounded-full transition-[width,height,background,box-shadow,transform] duration-300"
                />

                {/* Crisp active target ring on hover/focus */}
                {(isHovered || isExpanded) && (
                  <span
                    aria-hidden="true"
                    style={{ borderColor: style.ring }}
                    className="pointer-events-none absolute h-9 w-9 rounded-full border-2 transition-all duration-200"
                  />
                )}
              </button>
            );
          })}
        </div>

      </div>
      </div>

      {/* PART B: Workspace & 5-Stage Yellow Legend Docked Cleanly BELOW the Hero Vista */}
      <div className="relative z-10 w-full border-t border-[#1A1715]/10 bg-[#F7F4EE] px-3 py-4 sm:px-6 sm:py-5 dark:border-white/[0.08] dark:bg-black">
        <div className="mx-auto w-full max-w-5xl">
          <div className="liquid-glass flex flex-col gap-3 rounded-2xl bg-[#FFFDF9]/85 px-4 py-3 text-xs sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:rounded-full sm:px-5 dark:bg-white/[0.02]">
            {/* Account & Deck Unboxed Metadata */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-[#625B54] sm:justify-start dark:text-white/75">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-[#1A1715] dark:text-white">
                  {t.hello}
                  {username}
                </span>
                <span aria-hidden="true" className="text-[#1A1715]/25 dark:text-white/25">
                  ·
                </span>
                <span className="font-mono-nums text-[#625B54] dark:text-white/65">
                  {activeCards.length} {t.activeLabel}
                </span>
                <span aria-hidden="true" className="text-[#1A1715]/25 dark:text-white/25">
                  ·
                </span>
                <button
                  type="button"
                  onClick={onOpenMastered}
                  className="inline-flex items-center gap-1.5 font-medium text-[#B45309] hover:text-[#1A1715] transition-colors cursor-pointer whitespace-nowrap dark:font-normal dark:text-[#fde047] dark:hover:text-white"
                >
                  <GraduationCap className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="font-mono-nums">
                    {t.skyMasteredCount(masteredCount)}
                  </span>
                </button>
                {masteredCards.length > MASTERED_WAVE_SIZE && (
                  <button
                    type="button"
                    onClick={() =>
                      setMasteredWaveIndex((prev) => (prev + 1) % totalMasteredWaves)
                    }
                    className="tactile-btn-sm inline-flex items-center gap-1 rounded-full border border-[#0369A1]/25 bg-[#E0F2FE]/80 px-2 py-0.5 text-[10px] font-medium text-[#0369A1] hover:bg-[#BAE6FD]/80 dark:border-sky-400/35 dark:bg-sky-400/12 dark:text-sky-200 dark:hover:bg-sky-400/22 cursor-pointer whitespace-nowrap"
                  >
                    <RotateCw className="h-2.5 w-2.5" aria-hidden="true" />
                    <span>{t.skyNextWave}</span>
                    <span className="font-mono-nums opacity-75">
                      {(masteredWaveIndex % totalMasteredWaves) + 1}/{totalMasteredWaves}
                    </span>
                  </button>
                )}
              </div>
            </div>

            {/* 5-Stage Yellow Intensity Legend (clickable filter!) */}
            <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-center">
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] text-[#8A8177] dark:text-white/50">
                  {t.stageLegendLabel}
                </span>
                <div className="flex items-center gap-1">
                  {YELLOW_STAGE_STYLES.map((st) => {
                    const isSelected = stageFilter === st.stage;
                    return (
                      <button
                        key={st.stage}
                        type="button"
                        onClick={() =>
                          setStageFilter((prev) =>
                            prev === st.stage ? null : st.stage
                          )
                        }
                        title={`${t.stageLabel(st.stage)} (${st.stage}/${MASTERY_THRESHOLD})`}
                        aria-label={`${t.stageLabel(st.stage)} (${st.stage}/${MASTERY_THRESHOLD})`}
                        aria-pressed={isSelected}
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[10px] font-mono-nums transition-all cursor-pointer ${
                          isSelected
                            ? 'bg-[#FEF3C7] text-[#92400E] ring-1 ring-[#B45309] dark:bg-white/15 dark:text-white dark:ring-[#fde047]'
                            : 'text-[#625B54] hover:bg-[#1A1715]/[0.06] hover:text-[#1A1715] dark:text-white/60 dark:hover:bg-white/[0.07] dark:hover:text-white'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          style={{
                            width: `${Math.max(8, st.size * 0.62)}px`,
                            height: `${Math.max(8, st.size * 0.62)}px`,
                            background: `radial-gradient(circle at 35% 35%, ${st.core}, ${st.mid})`,
                            boxShadow: `0 0 8px ${st.glow}`,
                          }}
                          className="rounded-full ring-1 ring-[#1A1715]/15 dark:ring-0"
                        />
                        <span>{st.stage}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Stream Pause/Resume + 3D Language Flip */}
              <div className="flex items-center gap-2 sm:ms-3">
                {activeCards.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setIsPaused((p) => !p)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#1A1715]/15 bg-[#1A1715]/[0.04] px-3 py-1.5 text-[11px] font-medium text-[#1A1715] hover:bg-[#1A1715]/[0.09] transition-colors whitespace-nowrap cursor-pointer dark:border-white/12 dark:bg-white/[0.04] dark:text-white/80 dark:hover:bg-white/[0.1] dark:hover:text-white"
                  >
                    {isPaused ? (
                      <>
                        <Play className="h-3 w-3" aria-hidden="true" />
                        <span>{t.orbitResume}</span>
                      </>
                    ) : (
                      <>
                        <Pause className="h-3 w-3" aria-hidden="true" />
                        <span>{t.orbitPause}</span>
                      </>
                    )}
                  </button>
                )}

                <button
                  type="button"
                  onClick={onToggleLang}
                  aria-label="Toggle language (EN / FA)"
                  className="perspective-800 h-[28px] w-[50px] shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] dark:focus-visible:ring-[#fde047] rounded-full"
                >
                  <div
                    className={`relative h-full w-full preserve-3d transition-transform duration-500 ${
                      lang === 'fa' ? 'rotate-y-180' : ''
                    }`}
                  >
                    <span
                      style={{ transform: 'translateZ(1px)' }}
                      className={`backface-hidden absolute inset-0 flex items-center justify-center rounded-full border border-[#1A1715]/15 bg-[#1A1715]/[0.05] text-[10px] font-semibold tracking-wider text-[#1A1715] transition-[opacity] duration-75 dark:border-white/15 dark:bg-white/[0.06] dark:text-white ${
                        lang === 'fa' ? 'opacity-0 delay-[180ms]' : 'opacity-100 delay-[180ms]'
                      }`}
                    >
                      EN
                    </span>
                    <span
                      style={{ transform: 'rotateY(180deg) translateZ(1px)' }}
                      className={`backface-hidden absolute inset-0 flex items-center justify-center rounded-full border border-[#B45309]/35 bg-[#FEF3C7] text-[10px] font-semibold tracking-wider text-[#92400E] transition-[opacity] duration-75 dark:border-[#fde047]/35 dark:bg-white/[0.08] dark:text-[#fef08a] ${
                        lang === 'fa' ? 'opacity-100 delay-[180ms]' : 'opacity-0 delay-[180ms]'
                      }`}
                    >
                      FA
                    </span>
                  </div>
                </button>
              </div>
            </div>
          </div>

          {(activeCards.length > 0 || masteredCards.length > 0) && (
            <p className="mt-2.5 text-center text-[11px] text-[#8A8177] dark:text-white/45">
              {t.orbitClickHint}
            </p>
          )}
        </div>
      </div>

      {/* Stationary Expanded Card Overlay when an active golden particle OR a blue-sky mastered star is clicked */}
      {expandedCard && (() => {
        const isMastered = Boolean(expandedCard.mastered);
        const stageStyle = getYellowStageStyle(expandedCard.reviewCount);
        const reviewCount = isMastered
          ? MASTERY_THRESHOLD
          : expandedCard.reviewCount || 0;
        const progressPct = Math.min(100, (reviewCount / MASTERY_THRESHOLD) * 100);

        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={expandedCard.word}
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setExpandedCardId(null);
                setExpandedFlipped(false);
              }
            }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#1A1715]/45 p-4 backdrop-blur-[4px] dark:bg-black/60 dark:backdrop-blur-[3px]"
          >
            <div
              className={`w-full max-w-md ${
                graduatingCard ? 'animate-graduate' : ''
              }`}
            >
              {/* Stationary Liquid-Glass Word Card */}
              <div className="liquid-glass rounded-3xl bg-[#FFFDF9]/98 p-5 sm:p-6 shadow-[0_24px_64px_rgba(26,23,21,0.22)] dark:bg-[#07090e]/92 dark:shadow-[0_24px_80px_rgba(0,0,0,0.85)]">
                {/* Top metadata row */}
                <div className="mb-4 flex items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2 text-[#625B54] min-w-0 dark:text-white/75">
                    <span
                      aria-hidden="true"
                      style={{
                        backgroundColor: isMastered ? '#38bdf8' : stageStyle.mid,
                        boxShadow: isMastered
                          ? '0 0 10px rgba(3, 105, 161, 0.5)'
                          : `0 0 10px ${stageStyle.glow}`,
                      }}
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                    />
                    <span className="truncate font-medium text-[#1A1715] dark:text-white">
                      {expandedCard.category
                        ? formatCategoryName(expandedCard.category, lang)
                        : t.noCategory}
                    </span>
                    <span aria-hidden="true" className="text-[#1A1715]/30 dark:text-white/30">
                      ·
                    </span>
                    <span
                      className={`font-mono-nums shrink-0 ${
                        isMastered ? 'text-[#0369A1] dark:text-[#7dd3fc]' : 'text-[#B45309] dark:text-[#fde047]'
                      }`}
                    >
                      {reviewCount}/{MASTERY_THRESHOLD}
                      {isMastered ? ` · ${t.masteredLabel}` : ''}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setExpandedCardId(null);
                      setExpandedFlipped(false);
                    }}
                    aria-label={t.closeCard}
                    className="rounded-full p-1.5 text-[#625B54] hover:bg-[#1A1715]/[0.08] hover:text-[#1A1715] transition-colors cursor-pointer dark:text-white/60 dark:hover:bg-white/10 dark:hover:text-white"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                {/* Clickable Stationary 3D Flip Surface */}
                <div className="perspective-1400 relative h-[228px]">
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => setExpandedFlipped((f) => !f)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setExpandedFlipped((f) => !f);
                      }
                    }}
                    className={`preserve-3d relative h-full w-full cursor-pointer transition-transform duration-500 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] dark:focus-visible:ring-[#facc15] ${
                      expandedFlipped ? 'rotate-y-180' : ''
                    }`}
                  >
                    {/* Front: English Word */}
                    <div
                      aria-hidden={expandedFlipped}
                      style={{ transform: 'translateZ(2px)' }}
                      className={`backface-hidden absolute inset-0 flex flex-col items-center justify-center rounded-2xl border p-5 text-center transition-[opacity,visibility] duration-75 ${
                        expandedFlipped
                          ? 'pointer-events-none invisible opacity-0 delay-[180ms]'
                          : 'pointer-events-auto visible opacity-100 delay-[180ms]'
                      } ${
                        isMastered
                          ? 'border-[#0369A1]/35 bg-[radial-gradient(110%_90%_at_50%_0%,rgba(3,105,161,0.12),transparent_65%),#FAF6EE] dark:border-[#7dd3fc]/55 dark:bg-[radial-gradient(110%_90%_at_50%_0%,rgba(56,189,248,0.18),transparent_65%),rgba(6,12,22,0.94)]'
                          : 'border-[#B45309]/30 bg-[radial-gradient(110%_90%_at_50%_0%,rgba(245,158,11,0.12),transparent_65%),#FAF6EE] dark:border-[#fde047]/45 dark:bg-[radial-gradient(110%_90%_at_50%_0%,rgba(250,204,21,0.16),transparent_65%),rgba(8,10,16,0.92)]'
                      }`}
                    >
                      <span className="absolute top-3 end-4 text-[10px] text-[#8A8177] dark:text-white/55">
                        {expandedCard.partOfSpeech || t.wordLabel}
                      </span>
                      <span
                        dir="ltr"
                        className="max-w-full break-words text-3xl font-semibold tracking-tight text-[#1A1715] dark:text-white"
                      >
                        {expandedCard.word}
                      </span>
                      {sanitizePhonetic(expandedCard.phonetic) && (
                        <span
                          dir="ltr"
                          className="font-phonetic mt-1 text-xs text-[#B45309] dark:text-[#fde047]/85"
                        >
                          {sanitizePhonetic(expandedCard.phonetic)}
                        </span>
                      )}
                      <span className="mt-3 inline-flex items-center gap-1.5 text-[11px] text-[#8A8177] dark:text-white/55">
                        <RotateCw className="h-3 w-3" aria-hidden="true" />
                        <span>{t.tapToFlipCard}</span>
                      </span>
                    </div>

                    {/* Back: Rich Meaning + Example + Synonyms + Antonyms + Notes */}
                    <div
                      aria-hidden={!expandedFlipped}
                      style={{ transform: 'rotateY(180deg) translateZ(2px)' }}
                      className={`backface-hidden absolute inset-0 flex flex-col justify-center overflow-y-auto rounded-2xl border border-[#B45309]/35 bg-[radial-gradient(110%_90%_at_50%_100%,rgba(217,119,6,0.12),transparent_65%),#FAF6EE] p-5 text-center transition-[opacity,visibility] duration-75 dark:border-[#f59e0b]/45 dark:bg-[radial-gradient(110%_90%_at_50%_100%,rgba(245,158,11,0.22),transparent_65%),rgba(12,10,8,0.95)] ${
                        expandedFlipped
                          ? 'pointer-events-auto visible opacity-100 delay-[180ms]'
                          : 'pointer-events-none invisible opacity-0 delay-[180ms]'
                      }`}
                    >
                      <span className="mb-1 text-[10px] uppercase tracking-wider text-[#8A8177] dark:text-white/50">
                        {expandedCard.partOfSpeech
                          ? `${t.meaningLabel} · ${expandedCard.partOfSpeech}`
                          : t.meaningLabel}
                      </span>
                      <MeaningDisplay
                        meaning={expandedCard.meaning}
                        variant="card"
                        className="max-w-full break-words text-xl font-semibold leading-relaxed text-[#1A1715] sm:text-2xl dark:text-[#fefce8]"
                      />
                      {expandedCard.example && (
                        <p
                          dir="auto"
                          className="mt-2.5 text-xs leading-relaxed text-[#625B54] italic dark:text-white/80"
                        >
                          “
                          {highlightWordInExample(
                            expandedCard.example,
                            expandedCard.word
                          ).map((chunk, i) =>
                            chunk.match ? (
                              <span
                                key={i}
                                className="font-semibold not-italic text-[#92400E] underline decoration-[#D97706]/60 underline-offset-2 dark:text-[#fef08a] dark:decoration-[#facc15]/60"
                              >
                                {chunk.text}
                              </span>
                            ) : (
                              <span key={i}>{chunk.text}</span>
                            )
                          )}
                          ”
                        </p>
                      )}
                      {expandedCard.synonyms && expandedCard.synonyms.length > 0 && (
                        <p dir="ltr" className="mt-2 text-[11px] text-[#92400E] dark:text-[#fde047]/85">
                          <span className="text-[#8A8177] dark:text-white/50">{t.synonyms}: </span>
                          {expandedCard.synonyms.slice(0, 6).join(', ')}
                        </p>
                      )}
                      {expandedCard.antonyms && expandedCard.antonyms.length > 0 && (
                        <p dir="ltr" className="mt-1 text-[11px] text-[#0369A1] dark:text-sky-300/85">
                          <span className="text-[#8A8177] dark:text-white/50">{t.antonymsLabel}: </span>
                          {expandedCard.antonyms.slice(0, 4).join(', ')}
                        </p>
                      )}
                      {expandedCard.notes && (
                        <p
                          dir="auto"
                          className="mt-2 rounded-lg bg-[#1A1715]/[0.05] px-2.5 py-1.5 text-[11px] text-[#625B54] dark:bg-white/[0.04] dark:text-white/75"
                        >
                          {expandedCard.notes}
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                {/* Progress Bar */}
                <div className="mt-4 h-1 w-full overflow-hidden rounded-full bg-[#1A1715]/10 dark:bg-white/10">
                  <div
                    className="h-full transition-all duration-300"
                    style={{
                      width: `${Math.max(8, progressPct)}%`,
                      background: isMastered
                        ? 'linear-gradient(90deg, #F59E0B, #0369A1)'
                        : `linear-gradient(90deg, #F59E0B, ${stageStyle.mid})`,
                    }}
                  />
                </div>

                {/* Actions */}
                <div className="mt-4 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => speakWord(expandedCard.word)}
                    aria-label={t.pronounceAria}
                    className="tactile-btn-sm liquid-glass inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#1A1715]/[0.05] text-[#1A1715] hover:bg-[#1A1715]/[0.1] cursor-pointer dark:bg-white/[0.04] dark:text-white/85 dark:hover:bg-white/[0.12]"
                  >
                    <Volume2 className="h-4 w-4" aria-hidden="true" />
                  </button>

                  {isMastered ? (
                    <button
                      type="button"
                      disabled={reviewingBusy}
                      onClick={handleExpandedUnmaster}
                      className="tactile-btn inline-flex flex-1 items-center justify-center gap-2 rounded-full border border-[#0369A1]/35 bg-[#E0F2FE] px-4 py-2.5 text-xs font-semibold text-[#0369A1] hover:bg-[#BAE6FD]/70 disabled:opacity-50 cursor-pointer dark:border-[#7dd3fc]/40 dark:bg-[#38bdf8]/15 dark:text-[#e0f2fe] dark:hover:bg-[#38bdf8]/25"
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{t.unmasterAria}</span>
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={reviewingBusy}
                        onClick={handleExpandedMarkReviewed}
                        className="tactile-btn inline-flex flex-1 items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#F59E0B] via-[#D97706] to-[#B45309] px-4 py-2.5 text-xs font-bold text-[#FFFDF9] hover:brightness-105 disabled:opacity-50 cursor-pointer dark:from-[#fde047] dark:via-[#facc15] dark:to-[#f59e0b] dark:text-black"
                      >
                        <Check className="h-4 w-4 stroke-[2.5]" aria-hidden="true" />
                        <span>
                          {t.markReviewedLabel(reviewCount, MASTERY_THRESHOLD)}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          onSelectCard(expandedCard.id);
                          setExpandedCardId(null);
                          setExpandedFlipped(false);
                          document
                            .getElementById('study-section')
                            ?.scrollIntoView({ behavior: 'smooth' });
                        }}
                        className="tactile-btn-sm liquid-glass inline-flex shrink-0 items-center justify-center rounded-full bg-[#1A1715]/[0.05] px-3.5 py-2.5 text-xs font-medium text-[#1A1715] hover:bg-[#1A1715]/[0.1] whitespace-nowrap cursor-pointer dark:bg-white/[0.04] dark:text-white/85 dark:hover:bg-white/[0.12]"
                      >
                        {t.openInDeck}
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </section>
  );
});
