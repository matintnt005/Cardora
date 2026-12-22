import { memo, useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import type { Lang } from '../types/vocab';
import { translations } from '../lib/i18n';

interface CelebrationOverlayProps {
  visible: boolean;
  lang: Lang;
  onDone: () => void;
}

interface ConfettiDot {
  id: number;
  tx: number;
  ty: number;
  rot: number;
  color: string;
  delay: number;
}

const COLORS = ['#fefce8', '#fef08a', '#fde047', '#facc15', '#f59e0b', '#ea580c'];

export const CelebrationOverlay = memo(function CelebrationOverlay({ visible, lang, onDone }: CelebrationOverlayProps) {
  const t = translations[lang];
  const [phase, setPhase] = useState<'normal' | 'fast'>('normal');
  const [confetti, setConfetti] = useState<ConfettiDot[]>([]);

  useEffect(() => {
    if (!visible) return;
    setPhase('normal');
    setConfetti([]);

    const fastTimer = setTimeout(() => {
      setPhase('fast');
      const pieces: ConfettiDot[] = Array.from({ length: 28 }, (_, i) => {
        const angle = Math.random() * 2 * Math.PI;
        const dist = 75 + Math.random() * 115;
        return {
          id: i,
          tx: Math.cos(angle) * dist,
          ty: Math.sin(angle) * dist - 28,
          rot: Math.random() * 720 - 360,
          color: COLORS[Math.floor(Math.random() * COLORS.length)],
          delay: Math.random() * 0.12,
        };
      });
      setConfetti(pieces);
    }, 1500);

    const endTimer = setTimeout(() => {
      onDone();
    }, 2600);

    return () => {
      clearTimeout(fastTimer);
      clearTimeout(endTimer);
    };
  }, [visible, onDone]);

  if (!visible) return null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#F7F4EE]/82 dark:bg-black/80 backdrop-blur-sm">
      <div className="relative flex h-48 w-48 items-center justify-center perspective-1400">
        <div
          className={`orbit-card-surface-active preserve-3d flex h-36 w-28 items-center justify-center rounded-2xl text-[#1A1715] dark:text-white ${
            phase === 'normal' ? 'animate-spin-normal' : 'animate-spin-fast'
          }`}
        >
          <Sparkles className="h-10 w-10 text-[#D97706] dark:text-[#fde047]" aria-hidden="true" />
        </div>

        {confetti.map((piece) => (
          <span
            key={piece.id}
            className="confetti-piece"
            style={
              {
                '--tx': `${piece.tx}px`,
                '--ty': `${piece.ty}px`,
                '--rot': `${piece.rot}deg`,
                backgroundColor: piece.color,
                animationDelay: `${piece.delay}s`,
              } as React.CSSProperties
            }
          />
        ))}
      </div>
      <p className="mt-2 text-sm font-semibold text-[#1A1715] dark:text-white">{t.deckCompleted}</p>
    </div>
  );
});
