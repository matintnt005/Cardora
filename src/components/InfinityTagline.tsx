import { useCallback, useEffect, useMemo, useRef, type CSSProperties } from 'react';

interface InfinityTaglineProps {
  startText?: string;
  highlightWord?: string;
  endText?: string;
  playOnceKey?: string;
  variant?: 'stage' | 'auth';
  replayHint?: string;
}

interface WordToken {
  text: string;
  kind: 'normal' | 'words' | 'mind';
  startCharOffset: number;
}

const PERSIAN_ARABIC_REGEX = /[\u0600-\u06FF]/;

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  );
}

function buildTokens(startText: string, highlightWord: string, endText: string): WordToken[] {
  const tokens: WordToken[] = [];
  let charOffset = 0;

  const pushSegment = (segment: string, kindOverride?: 'mind') => {
    const words = segment.trim().split(/\s+/).filter(Boolean);
    for (const w of words) {
      const kind: WordToken['kind'] = kindOverride
        ? kindOverride
        : w === 'WORDS'
        ? 'words'
        : 'normal';
      tokens.push({
        text: w,
        kind,
        startCharOffset: charOffset,
      });
      charOffset += w.length;
    }
  };

  pushSegment(startText);
  if (highlightWord.trim()) {
    pushSegment(highlightWord, 'mind');
  }
  pushSegment(endText);
  return tokens;
}

export function InfinityTagline({
  startText = 'Keep WORDS in here and in your ',
  highlightWord = 'mind',
  endText = '',
  playOnceKey = 'cardora_infinity_tagline_played',
  variant = 'stage',
  replayHint = 'Click to replay animation',
}: InfinityTaglineProps) {
  const fullText = `${startText}${highlightWord}${endText}`.replace(/\s+/g, ' ').trim();
  const isRtlScript = PERSIAN_ARABIC_REGEX.test(fullText);

  const tokens = useMemo(
    () => buildTokens(startText, highlightWord, endText),
    [startText, highlightWord, endText]
  );

  const containerRef = useRef<HTMLHeadingElement | null>(null);
  const tokenRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const rafRef = useRef<number>(0);
  const runningRef = useRef<boolean>(false);

  const clearInlineTransforms = useCallback(() => {
    for (const el of tokenRefs.current) {
      if (!el) continue;
      el.style.transform = '';
      el.style.willChange = '';
      el.style.zIndex = '';
    }
  }, []);

  const stopAnimation = useCallback(() => {
    if (rafRef.current) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    runningRef.current = false;
    clearInlineTransforms();
  }, [clearInlineTransforms]);

  const startOrbit = useCallback(() => {
    if (runningRef.current || prefersReducedMotion()) return;
    const container = containerRef.current;
    if (!container) return;

    const activeEls = tokenRefs.current.filter((el): el is HTMLSpanElement => Boolean(el));
    if (activeEls.length === 0) return;

    // Clear any stale transforms before measuring exact resting positions
    clearInlineTransforms();

    const cRect = container.getBoundingClientRect();
    if (cRect.width < 40) return;

    const centerX = cRect.left + cRect.width / 2;
    const centerY = cRect.top + cRect.height / 2;

    const restOffsets = activeEls.map((el) => {
      const r = el.getBoundingClientRect();
      return {
        el,
        rx: r.left + r.width / 2 - centerX,
        ry: r.top + r.height / 2 - centerY,
      };
    });

    // Responsive lemniscate half-width clamped cleanly so mobile never overflows
    const a = Math.max(58, Math.min(cRect.width * 0.34, variant === 'auth' ? 150 : 142));
    const maxSafeX = Math.max(64, (window.innerWidth - 36) / 2);

    const count = restOffsets.length;
    const totalStagger = Math.min(820, Math.max(0, count - 1) * (isRtlScript ? 72 : 28));
    const stepMs = count > 1 ? totalStagger / (count - 1) : 0;
    const tokenDurationMs = 2150;
    const totalDurationMs = totalStagger + tokenDurationMs;

    const startTime = performance.now();
    runningRef.current = true;

    for (const item of restOffsets) {
      item.el.style.willChange = 'transform';
    }

    const tick = (now: number) => {
      const elapsed = now - startTime;
      let anyActive = false;

      for (let i = 0; i < count; i++) {
        const { el, rx, ry } = restOffsets[i];
        const localTime = elapsed - i * stepMs;

        if (localTime <= 0) {
          el.style.transform = '';
          el.style.zIndex = '';
          anyActive = true;
          continue;
        }

        if (localTime >= tokenDurationMs) {
          el.style.transform = '';
          el.style.willChange = '';
          el.style.zIndex = '';
          continue;
        }

        anyActive = true;
        const u = localTime / tokenDurationMs;

        // Smooth lift (0..0.22), full crisp ∞ loop (0.22..0.78), smooth settle (0.78..1.0)
        let blend: number;
        if (u < 0.22) {
          blend = easeInOutCubic(u / 0.22);
        } else if (u > 0.78) {
          blend = 1 - easeInOutCubic((u - 0.78) / 0.22);
        } else {
          blend = 1;
        }

        // Lemniscate of Bernoulli with staggered phase so tokens form a continuous ∞ ribbon
        const t = u * Math.PI * 2 - i * (isRtlScript ? 0.28 : 0.125);
        const sinT = Math.sin(t);
        const cosT = Math.cos(t);
        const denom = 1 + sinT * sinT;
        const rawOx = (a * cosT) / denom;
        const ox = Math.max(-maxSafeX, Math.min(maxSafeX, rawOx));
        const oy = (a * sinT * cosT) / denom;

        // Forward derivative sample for subtle ribbon tangent tilt
        const tNext = t + 0.04;
        const sN = Math.sin(tNext);
        const cN = Math.cos(tNext);
        const dN = 1 + sN * sN;
        const nx = (a * cN) / dN;
        const ny = (a * sN * cN) / dN;
        const tangentRad = Math.atan2(ny - oy, nx - rawOx);
        const tiltDeg = Math.max(-14, Math.min(14, (tangentRad * 180) / Math.PI * 0.22));

        // Gentle crossing depth scale (0.92 .. 1.10)
        const depthScale = 1.01 + 0.09 * Math.sin(t);

        const tx = (ox - rx) * blend;
        const ty = (oy - ry) * blend;
        const rot = tiltDeg * blend;
        const scale = 1 + (depthScale - 1) * blend;

        el.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) rotate(${rot.toFixed(2)}deg) scale(${scale.toFixed(3)})`;
        el.style.zIndex = depthScale >= 1.01 ? '2' : '1';
      }

      if (anyActive && elapsed < totalDurationMs + 80) {
        rafRef.current = window.requestAnimationFrame(tick);
      } else {
        rafRef.current = 0;
        runningRef.current = false;
        clearInlineTransforms();
      }
    };

    rafRef.current = window.requestAnimationFrame(tick);
  }, [clearInlineTransforms, isRtlScript, variant]);

  // Run once per browser session on mount (if not reduced-motion)
  useEffect(() => {
    if (prefersReducedMotion()) return;
    let alreadyPlayed = false;
    try {
      alreadyPlayed = window.sessionStorage.getItem(playOnceKey) === '1';
    } catch {
      alreadyPlayed = false;
    }
    if (alreadyPlayed) return;

    // Small settle frame so webfont metrics & layout are ready before measuring resting rects.
    // Set sessionStorage flag only when the animation actually launches (React StrictMode safe).
    let cancelled = false;
    const launch = () => {
      if (cancelled) return;
      try {
        window.sessionStorage.setItem(playOnceKey, '1');
      } catch {
        // Ignore storage restrictions
      }
      startOrbit();
    };

    const timer = window.setTimeout(() => {
      if (document.fonts?.ready) {
        void document.fonts.ready.then(() => {
          if (!cancelled) {
            window.requestAnimationFrame(launch);
          }
        });
      } else {
        window.requestAnimationFrame(launch);
      }
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      stopAnimation();
    };
  }, [playOnceKey, startOrbit, stopAnimation]);

  // Assign contiguous ref slots deterministically during render
  tokenRefs.current = [];
  let refIdx = 0;
  let mindCharIdx = 0;

  const sizeClass =
    variant === 'auth'
      ? 'text-[2.15rem] leading-[1.08] sm:text-[2.85rem] md:text-[3.35rem]'
      : 'text-[1.45rem] leading-[1.18] sm:text-[1.85rem] md:text-[2.25rem]';

  const colorClass =
    variant === 'auth'
      ? 'text-[#1A1715] dark:text-white'
      : 'text-[#1A1715] dark:text-white/90 dark:drop-shadow-[0_2px_18px_rgba(0,0,0,0.85)]';

  return (
    <h1
      ref={containerRef}
      dir={isRtlScript ? 'rtl' : 'ltr'}
      aria-label={fullText}
      className={`cardora-tagline relative text-balance ${sizeClass} ${colorClass}`}
    >
      <button
        type="button"
        onClick={startOrbit}
        title={replayHint}
        aria-label={fullText}
        className="pointer-events-auto inline cursor-pointer appearance-none border-0 bg-transparent p-0 font-[inherit] text-[inherit] leading-[inherit] tracking-[inherit] text-inherit focus:outline-none focus-visible:rounded-md focus-visible:ring-2 focus-visible:ring-[#D97706]/50 dark:focus-visible:ring-[#facc15]/50"
      >
        <span aria-hidden="true">
          {tokens.map((tok, wIdx) => {
            const isLast = wIdx === tokens.length - 1;

            // Keep Persian/Arabic words intact so connected cursive script never breaks
            if (isRtlScript) {
              const slot = refIdx++;
              const isMind = tok.kind === 'mind';
              return (
                <span key={`${wIdx}-${tok.text}`}>
                  <span
                    ref={(el) => {
                      tokenRefs.current[slot] = el;
                    }}
                    className={`inline-block ${
                      isMind ? 'cardora-mind-spiral-char' : tok.kind === 'words' ? 'cardora-tagline-words' : ''
                    }`}
                  >
                    {tok.text}
                  </span>
                  {!isLast ? ' ' : null}
                </span>
              );
            }

            // English LTR: preserve word wrapping while animating individual characters
            const chars = Array.from(tok.text);
            return (
              <span key={`${wIdx}-${tok.text}`}>
                <span
                  className={`inline-block whitespace-nowrap ${
                    tok.kind === 'mind'
                      ? 'cardora-mind-spiral'
                      : tok.kind === 'words'
                      ? 'cardora-tagline-words'
                      : ''
                  }`}
                >
                  {chars.map((ch, cIdx) => {
                    const slot = refIdx++;
                    const isMind = tok.kind === 'mind';
                    const localMindIdx = isMind ? mindCharIdx++ : 0;
                    const style: CSSProperties | undefined = isMind
                      ? ({
                          ['--mind-px-offset' as string]: `${localMindIdx * -12}px`,
                        } as CSSProperties)
                      : undefined;

                    return (
                      <span
                        key={`${wIdx}-${cIdx}`}
                        ref={(el) => {
                          tokenRefs.current[slot] = el;
                        }}
                        style={style}
                        className={`inline-block ${isMind ? 'cardora-mind-spiral-char' : ''}`}
                      >
                        {ch}
                      </span>
                    );
                  })}
                </span>
                {!isLast ? ' ' : null}
              </span>
            );
          })}
        </span>
      </button>
    </h1>
  );
}
