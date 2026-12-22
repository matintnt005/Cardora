import { useEffect, useState } from 'react';
import { User } from 'lucide-react';
import { PORTRAIT_PATHS, type Gender } from '../types/vocab';

export type PortraitExpression = 'open' | 'closed' | 'smirk';

interface TransparentPortraitProps {
  gender: Gender;
  expression?: PortraitExpression;
  eyesClosed?: boolean;
  className?: string;
  alt?: string;
}

const CACHE_VERSION = 'v2-smirk-composite';

// Cache processed transparent PNG data URLs in memory so gender/blink/smirk switches are instant
const transparentCache = new Map<string, string>();
const inFlightCache = new Map<string, Promise<string>>();
const openCanvasCache = new Map<
  string,
  { data: Uint8ClampedArray; w: number; h: number }
>();

// Softly feathered mouth-and-lifted-cheek ellipse per portrait (keeps backdrop, hair, eyes, glasses 100% identical to open)
const SMIRK_ZONE: Record<
  Gender,
  { cx: number; cy: number; rx: number; ry: number }
> = {
  female: { cx: 0.535, cy: 0.518, rx: 0.135, ry: 0.072 },
  male: { cx: 0.52, cy: 0.59, rx: 0.135, ry: 0.072 },
};

function applyPortraitColorPolish(
  r: number,
  g: number,
  b: number,
  gender: Gender
): [number, number, number] {
  const contrastBoost = gender === 'female' ? 1.08 : 1.06;
  const satBoost = gender === 'female' ? 1.06 : 1.05;
  const blackFloor = 2;
  const applyContrast = (v: number): number => {
    const shifted = Math.max(0, ((v - blackFloor) / (255 - blackFloor)) * 255);
    const n = shifted / 255;
    const centered = (n - 0.46) * contrastBoost + 0.46;
    return Math.max(0, Math.min(255, centered * 255));
  };
  let pr = applyContrast(r);
  let pg = applyContrast(g);
  let pb = applyContrast(b);
  const lum = 0.299 * pr + 0.587 * pg + 0.114 * pb;
  pr = Math.max(0, Math.min(255, lum + (pr - lum) * satBoost));
  pg = Math.max(0, Math.min(255, lum + (pg - lum) * satBoost));
  pb = Math.max(0, Math.min(255, lum + (pb - lum) * satBoost));
  return [Math.round(pr), Math.round(pg), Math.round(pb)];
}

/**
 * Removes outer pure-black backdrop via BFS flood fill AND clears trapped black
 * void pockets between flowing hair strands (while strictly protecting the face oval
 * so eyes, lashes, and brows stay 100% opaque). Also applies subtle S-curve contrast
 * and gold/blue vibrancy polish so the portrait looks crisp and punchy.
 */
function processPortraitToTransparentPng(
  src: string,
  gender: Gender,
  storeAsOpenBase = false
): Promise<string> {
  const cacheKey = `${CACHE_VERSION}:${gender}:${src}`;
  const cached = transparentCache.get(cacheKey);
  if (cached && (!storeAsOpenBase || openCanvasCache.has(cacheKey))) {
    return Promise.resolve(cached);
  }

  const pending = inFlightCache.get(cacheKey);
  if (pending) return pending;

  const promise = new Promise<string>((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => {
      try {
        const maxH = 760;
        const scale = img.naturalHeight > maxH ? maxH / img.naturalHeight : 1;
        const w = Math.max(1, Math.round(img.naturalWidth * scale));
        const h = Math.max(1, Math.round(img.naturalHeight * scale));

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          resolve(src);
          return;
        }

        ctx.drawImage(img, 0, 0, w, h);
        const imageData = ctx.getImageData(0, 0, w, h);
        const data = imageData.data;

        const total = w * h;
        const isBg = new Uint8Array(total);
        const visited = new Uint8Array(total);
        const queue = new Int32Array(total);
        let qHead = 0;
        let qTail = 0;

        const isDarkOuterVoid = (idx: number): boolean => {
          const p = idx * 4;
          const r = data[p];
          const g = data[p + 1];
          const b = data[p + 2];
          const maxCh = r > g ? (r > b ? r : b) : g > b ? g : b;
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          return maxCh < 38 && lum < 27;
        };

        const enqueue = (x: number, y: number) => {
          const idx = y * w + x;
          if (visited[idx]) return;
          visited[idx] = 1;
          if (isDarkOuterVoid(idx)) {
            isBg[idx] = 1;
            queue[qTail++] = idx;
          }
        };

        // Seed flood fill along top border and upper 86% of left/right borders
        for (let x = 0; x < w; x++) {
          enqueue(x, 0);
          enqueue(x, 1);
        }
        const sideLimit = Math.floor(h * 0.86);
        for (let y = 0; y < sideLimit; y++) {
          enqueue(0, y);
          enqueue(1, y);
          enqueue(w - 1, y);
          enqueue(w - 2, y);
        }

        // 4-neighbor BFS for connected exterior dark void
        while (qHead < qTail) {
          const idx = queue[qHead++];
          const x = idx % w;
          const y = (idx - x) / w;

          if (x > 0) {
            const n = idx - 1;
            if (!visited[n]) {
              visited[n] = 1;
              if (isDarkOuterVoid(n)) {
                isBg[n] = 1;
                queue[qTail++] = n;
              }
            }
          }
          if (x < w - 1) {
            const n = idx + 1;
            if (!visited[n]) {
              visited[n] = 1;
              if (isDarkOuterVoid(n)) {
                isBg[n] = 1;
                queue[qTail++] = n;
              }
            }
          }
          if (y > 0) {
            const n = idx - w;
            if (!visited[n]) {
              visited[n] = 1;
              if (isDarkOuterVoid(n)) {
                isBg[n] = 1;
                queue[qTail++] = n;
              }
            }
          }
          if (y < h - 1) {
            const n = idx + w;
            if (!visited[n]) {
              visited[n] = 1;
              if (isDarkOuterVoid(n)) {
                isBg[n] = 1;
                queue[qTail++] = n;
              }
            }
          }
        }

        // Clear trapped pure-black background pockets between loose hair strands & neck/shoulders
        // Strictly protect the central face & lower torso/clothing so eyes/brows/shirt remain 100% solid
        const faceCx = w * 0.5;
        const faceCy = h * 0.44;
        const faceRx = w * 0.21;
        const faceRy = h * 0.24;

        for (let y = Math.floor(h * 0.16); y < Math.floor(h * 0.78); y++) {
          const row = y * w;
          for (let x = Math.floor(w * 0.08); x < Math.floor(w * 0.92); x++) {
            const idx = row + x;
            if (isBg[idx]) continue;

            // Never touch inside the protected face oval or central neck core
            const dx = (x - faceCx) / faceRx;
            const dy = (y - faceCy) / faceRy;
            if (dx * dx + dy * dy < 1.0) continue;
            if (y > h * 0.58 && Math.abs(x - faceCx) < w * 0.14) continue;

            const p = idx * 4;
            const r = data[p];
            const g = data[p + 1];
            const b = data[p + 2];
            const maxCh = r > g ? (r > b ? r : b) : g > b ? g : b;
            const lum = 0.299 * r + 0.587 * g + 0.114 * b;

            // Remove near-black trapped background pockets nestled between hair strands
            if (maxCh < 20 && lum < 14) {
              isBg[idx] = 1;
            }
          }
        }

        // Compute float alpha mask (0 for bg, 1 for subject)
        const alpha = new Float32Array(total);
        for (let i = 0; i < total; i++) {
          alpha[i] = isBg[i] ? 0 : 1;
        }

        // Soft 2-pass edge feathering along silhouette & hair-strand boundaries
        const temp = new Float32Array(total);
        for (let pass = 0; pass < 2; pass++) {
          temp.set(alpha);
          for (let y = 1; y < h - 1; y++) {
            const row = y * w;
            for (let x = 1; x < w - 1; x++) {
              const i = row + x;
              const sum =
                alpha[i - w - 1] +
                alpha[i - w] * 2 +
                alpha[i - w + 1] +
                alpha[i - 1] * 2 +
                alpha[i] * 4 +
                alpha[i + 1] * 2 +
                alpha[i + w - 1] +
                alpha[i + w] * 2 +
                alpha[i + w + 1];
              const avg = sum / 16;
              if (avg < 0.985) {
                temp[i] = avg;
              }
            }
          }
          alpha.set(temp);
        }

        // Gentle contrast & vibrancy polish tailored to the already high-contrast portraits
        const contrastBoost = gender === 'female' ? 1.08 : 1.06;
        const satBoost = gender === 'female' ? 1.06 : 1.05;
        const blackFloor = 2;

        const applyContrast = (v: number): number => {
          const shifted = Math.max(0, ((v - blackFloor) / (255 - blackFloor)) * 255);
          const n = shifted / 255;
          // Gentle S-curve centered at 0.46 to deepen shadows & pop golden/blue highlights cleanly
          const centered = (n - 0.46) * contrastBoost + 0.46;
          return Math.max(0, Math.min(255, centered * 255));
        };

        // Smooth bottom shoulder dissolve & gentle lateral edge fade + fringe decontamination
        const fadeStartY = h * 0.78;
        const fadeSpanY = h - fadeStartY;

        for (let y = 0; y < h; y++) {
          let rowBottomFade = 1;
          if (y > fadeStartY) {
            const t = (y - fadeStartY) / fadeSpanY;
            rowBottomFade = Math.max(0, 1 - t * t * (3 - 2 * t));
          }

          const row = y * w;
          for (let x = 0; x < w; x++) {
            const i = row + x;
            let a = alpha[i] * rowBottomFade;

            if (y > h * 0.7) {
              const edgeDist = Math.min(x, w - 1 - x) / (w * 0.08);
              if (edgeDist < 1) {
                a *= Math.max(0, edgeDist);
              }
            }

            const p = i * 4;
            if (a > 0.01) {
              // Apply crisp contrast & rich color vibrancy on visible subject pixels
              let r = applyContrast(data[p]);
              let g = applyContrast(data[p + 1]);
              let b = applyContrast(data[p + 2]);

              const lum = 0.299 * r + 0.587 * g + 0.114 * b;
              r = Math.max(0, Math.min(255, lum + (r - lum) * satBoost));
              g = Math.max(0, Math.min(255, lum + (g - lum) * satBoost));
              b = Math.max(0, Math.min(255, lum + (b - lum) * satBoost));

              data[p] = Math.round(r);
              data[p + 1] = Math.round(g);
              data[p + 2] = Math.round(b);

              // Decontaminate dark fringe halo along feathered hair edges
              if (a < 0.88) {
                const maxCh = r > g ? (r > b ? r : b) : g > b ? g : b;
                if (maxCh < 44) {
                  a *= maxCh / 44;
                }
              }
            }

            data[p + 3] = Math.round(Math.max(0, Math.min(1, a)) * 255);
          }
        }

        ctx.putImageData(imageData, 0, 0);
        if (storeAsOpenBase) {
          openCanvasCache.set(cacheKey, {
            data: new Uint8ClampedArray(imageData.data),
            w,
            h,
          });
        }
        const dataUrl = canvas.toDataURL('image/png');
        transparentCache.set(cacheKey, dataUrl);
        resolve(dataUrl);
      } catch (err) {
        reject(err);
      } finally {
        inFlightCache.delete(cacheKey);
      }
    };
    img.onerror = (err) => {
      inFlightCache.delete(cacheKey);
      reject(err);
    };
    img.src = src;
  });

  inFlightCache.set(cacheKey, promise);
  return promise;
}

/**
 * Builds the smirk cutout by cloning the exact processed `open` canvas (guaranteeing
 * 100% identical alpha mask, hair halo, glasses, eyes, lighting, and transparent backdrop)
 * and compositing ONLY the softly feathered mouth-and-lifted-cheek zone from `smirk`.
 */
function buildSmirkCompositePng(
  smirkSrc: string,
  openSrc: string,
  gender: Gender
): Promise<string> {
  const compositeKey = `${CACHE_VERSION}:smirk-comp:${gender}:${smirkSrc}`;
  const cached = transparentCache.get(compositeKey);
  if (cached) return Promise.resolve(cached);

  const pending = inFlightCache.get(compositeKey);
  if (pending) return pending;

  const promise = (async (): Promise<string> => {
    const openKey = `${CACHE_VERSION}:${gender}:${openSrc}`;
    if (!openCanvasCache.has(openKey)) {
      await processPortraitToTransparentPng(openSrc, gender, true);
    }
    const base = openCanvasCache.get(openKey);
    if (!base) {
      return processPortraitToTransparentPng(smirkSrc, gender, false);
    }

    const smirkImg = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.referrerPolicy = 'no-referrer';
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = smirkSrc;
    });

    const { w, h } = base;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return transparentCache.get(openKey) || openSrc;

    // Draw smirk scaled to exact open dimensions to extract mouth-and-cheek pixels
    ctx.drawImage(smirkImg, 0, 0, w, h);
    const smirkRawData = ctx.getImageData(0, 0, w, h).data;

    // Start from an exact byte-for-byte clone of the processed open canvas
    const outBytes = new Uint8ClampedArray(base.data);
    const zone = SMIRK_ZONE[gender];
    const cx = w * zone.cx;
    const cy = h * zone.cy;
    const rx = w * zone.rx;
    const ry = h * zone.ry;

    const minY = Math.max(0, Math.floor(cy - ry));
    const maxY = Math.min(h - 1, Math.ceil(cy + ry));
    const minX = Math.max(0, Math.floor(cx - rx));
    const maxX = Math.min(w - 1, Math.ceil(cx + rx));

    for (let y = minY; y <= maxY; y++) {
      const ny = (y - cy) / ry;
      const row = y * w;
      for (let x = minX; x <= maxX; x++) {
        const nx = (x - cx) / rx;
        const dist = Math.sqrt(nx * nx + ny * ny);
        if (dist >= 1) continue;

        // Smoothstep feather from inner solid core (0.58) out to 1.0 (zero seam)
        const featherStart = 0.58;
        const weight =
          dist <= featherStart
            ? 1
            : (() => {
                const t = (dist - featherStart) / (1 - featherStart);
                return 1 - t * t * (3 - 2 * t);
              })();

        const p = (row + x) * 4;
        const [sr, sg, sb] = applyPortraitColorPolish(
          smirkRawData[p],
          smirkRawData[p + 1],
          smirkRawData[p + 2],
          gender
        );

        outBytes[p] = Math.round(outBytes[p] * (1 - weight) + sr * weight);
        outBytes[p + 1] = Math.round(outBytes[p + 1] * (1 - weight) + sg * weight);
        outBytes[p + 2] = Math.round(outBytes[p + 2] * (1 - weight) + sb * weight);
        // Keep open's exact alpha channel untouched
      }
    }

    const outImageData = new ImageData(outBytes, w, h);
    ctx.putImageData(outImageData, 0, 0);
    const dataUrl = canvas.toDataURL('image/png');
    transparentCache.set(compositeKey, dataUrl);
    return dataUrl;
  })().finally(() => {
    inFlightCache.delete(compositeKey);
  });

  inFlightCache.set(compositeKey, promise);
  return promise;
}

export function TransparentPortrait({
  gender,
  expression,
  eyesClosed = false,
  className = '',
  alt,
}: TransparentPortraitProps) {
  const openRaw = PORTRAIT_PATHS[gender].open;
  const closedRaw = PORTRAIT_PATHS[gender].closed;
  const smirkRaw = PORTRAIT_PATHS[gender].smirk;

  const activeExpression: PortraitExpression =
    expression ?? (eyesClosed ? 'closed' : 'open');

  const openKey = `${CACHE_VERSION}:${gender}:${openRaw}`;
  const closedKey = `${CACHE_VERSION}:${gender}:${closedRaw}`;
  const smirkKey = smirkRaw
    ? `${CACHE_VERSION}:smirk-comp:${gender}:${smirkRaw}`
    : null;

  const [openSrc, setOpenSrc] = useState<string | null>(
    () => transparentCache.get(openKey) || null
  );
  const [closedSrc, setClosedSrc] = useState<string | null>(
    () => transparentCache.get(closedKey) || null
  );
  const [smirkSrc, setSmirkSrc] = useState<string | null>(() =>
    smirkKey ? transparentCache.get(smirkKey) || null : null
  );
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);

    const cachedOpen = transparentCache.get(openKey);
    const cachedClosed = transparentCache.get(closedKey);
    const cachedSmirk = smirkKey ? transparentCache.get(smirkKey) : undefined;
    setOpenSrc(cachedOpen || null);
    setClosedSrc(cachedClosed || null);
    setSmirkSrc(cachedSmirk || null);

    processPortraitToTransparentPng(openRaw, gender, true)
      .then((url) => {
        if (!cancelled) setOpenSrc(url);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });

    processPortraitToTransparentPng(closedRaw, gender, false)
      .then((url) => {
        if (!cancelled) setClosedSrc(url);
      })
      .catch(() => {
        // Non-fatal if closed variant fails; open variant still works
      });

    if (smirkRaw) {
      buildSmirkCompositePng(smirkRaw, openRaw, gender)
        .then((url) => {
          if (!cancelled) setSmirkSrc(url);
        })
        .catch(() => {
          // Non-fatal if smirk variant fails; open variant still works
        });
    }

    return () => {
      cancelled = true;
    };
  }, [gender, openRaw, closedRaw, smirkRaw, openKey, closedKey, smirkKey]);

  if (failed) {
    return (
      <div
        className={`flex items-center justify-center rounded-full bg-[radial-gradient(circle_at_50%_40%,rgba(250,204,21,0.22),rgba(56,189,248,0.16),transparent_72%)] text-white/40 ${className}`}
      >
        <User className="h-24 w-24 stroke-[1.2]" aria-hidden="true" />
      </div>
    );
  }

  const label =
    alt ||
    (gender === 'female' ? 'Luminous female portrait' : 'Luminous male portrait');

  const showClosed = activeExpression === 'closed' && Boolean(closedSrc);
  const showSmirk = activeExpression === 'smirk' && Boolean(smirkSrc);

  return (
    <div className={`relative inline-flex items-end justify-center select-none ${className}`}>
      {/* Base open-eye transparent cutout — stays solid opacity-100 during smirk to prevent transparency dip */}
      <img
        src={openSrc || openRaw}
        alt={label}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        className={`h-full w-auto object-contain transition-opacity duration-300 ${
          openSrc ? '' : 'mix-blend-lighten opacity-80'
        } ${showClosed ? 'opacity-0' : 'opacity-100'}`}
      />

      {/* Pixel-aligned closed-eye transparent cutout for seamless eye-closing */}
      {closedSrc && (
        <img
          src={closedSrc}
          alt=""
          aria-hidden="true"
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className={`pointer-events-none absolute inset-0 mx-auto h-full w-auto object-contain transition-opacity duration-300 ${
            showClosed ? 'opacity-100' : 'opacity-0'
          }`}
        />
      )}

      {/* Pixel-aligned smirk composite layer (identical open backdrop/alpha, feathered mouth/cheek only) */}
      {smirkSrc && (
        <img
          src={smirkSrc}
          alt=""
          aria-hidden="true"
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className={`pointer-events-none absolute inset-0 mx-auto h-full w-auto object-contain transition-opacity duration-200 ${
            showSmirk ? 'opacity-100' : 'opacity-0'
          }`}
        />
      )}
    </div>
  );
}
