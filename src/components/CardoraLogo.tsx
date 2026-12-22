import { useId } from 'react';

interface CardoraLogoProps {
  className?: string;
  active?: boolean;
  theme?: 'dark' | 'light';
}

const CARD_PATH =
  'M 14 3 L 19.3 3 A 3.2 3.2 0 0 1 22.5 6.2 L 22.5 21.8 A 3.2 3.2 0 0 1 19.3 25 L 8.7 25 A 3.2 3.2 0 0 1 5.5 21.8 L 5.5 6.2 A 3.2 3.2 0 0 1 8.7 3 Z';

const STAR_PATH =
  'M 14 8.2 Q 14.6 13.4 19.2 14 Q 14.6 14.6 14 19.8 Q 13.4 14.6 8.8 14 Q 13.4 13.4 14 8.2 Z';

export function CardoraLogo({
  className = 'h-6 w-6 sm:h-7 sm:w-7 shrink-0',
  active = false,
  theme = 'dark',
}: CardoraLogoProps) {
  const uid = useId().replace(/:/g, '');
  const borderGradId = `cardora-border-${uid}`;
  const starGradId = `cardora-star-fill-${uid}`;
  const riseMaskId = `cardora-rise-mask-${uid}`;
  const maskFadeGradId = `cardora-mask-fade-${uid}`;

  return (
    <svg
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
      data-active={active ? 'true' : 'false'}
      className={`cardora-logo relative z-10 overflow-visible ${className}`}
    >
      <defs>
        <linearGradient
          id={borderGradId}
          x1="14"
          y1="25"
          x2="14"
          y2="3"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor={theme === 'light' ? '#B45309' : '#f59e0b'} />
          <stop offset="52%" stopColor={theme === 'light' ? '#D97706' : '#facc15'} />
          <stop offset="100%" stopColor={theme === 'light' ? '#F59E0B' : '#fef08a'} />
        </linearGradient>

        {/* Rich molten-gold fill for the 4-pointed star */}
        <linearGradient
          id={starGradId}
          x1="14"
          y1="20"
          x2="14"
          y2="8"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor={theme === 'light' ? '#B45309' : '#f59e0b'} />
          <stop offset="50%" stopColor={theme === 'light' ? '#D97706' : '#facc15'} />
          <stop offset="100%" stopColor={theme === 'light' ? '#F59E0B' : '#fef08a'} />
        </linearGradient>

        {/* Soft luminous feathered top edge for the bottom-to-top liquid rise */}
        <linearGradient id={maskFadeGradId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0" />
          <stop offset="14%" stopColor="#ffffff" stopOpacity="1" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="1" />
        </linearGradient>

        <mask
          id={riseMaskId}
          maskUnits="userSpaceOnUse"
          x="-2"
          y="-4"
          width="32"
          height="36"
        >
          <g className="cardora-logo-rise-mask">
            <rect
              x="0"
              y="-4"
              width="28"
              height="34"
              fill={`url(#${maskFadeGradId})`}
            />
          </g>
        </mask>
      </defs>

      {/* Resting hollow card outline (interior strictly transparent) */}
      <path
        d={CARD_PATH}
        fill="none"
        strokeWidth="1.5"
        strokeLinejoin="round"
        className="cardora-logo-base-stroke"
      />

      {/* Resting hollow 4-pointed star outline */}
      <path
        d={STAR_PATH}
        fill="none"
        strokeWidth="1.35"
        strokeLinejoin="round"
        className="cardora-logo-star-outline"
      />

      {/* Unified golden overlay rising linearly from bottom to top; space between card and star stays strictly hollow */}
      <g mask={`url(#${riseMaskId})`} className="cardora-logo-glow">
        <path
          d={CARD_PATH}
          fill="none"
          stroke={`url(#${borderGradId})`}
          strokeWidth="1.75"
          strokeLinejoin="round"
        />
        <path
          d={STAR_PATH}
          fill={`url(#${starGradId})`}
          stroke={`url(#${borderGradId})`}
          strokeWidth="1.35"
          strokeLinejoin="round"
        />
      </g>
    </svg>
  );
}
