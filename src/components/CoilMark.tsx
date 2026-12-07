/** Coil's mark: swings that tighten around one level (the coil), then a breakout up. Same drawing as public/favicon.svg. */
export function CoilMark({ size = 19, strokeWidth = 2.2, className }: { size?: number; strokeWidth?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <polyline points="2,12 4.3,4 6.6,20 8.9,7 11,17 12.9,9.6 14.6,14.4 16,11 17,12.8 21.5,4.5" />
      <polyline points="17.8,4.2 21.5,4.5 21.7,8.2" />
    </svg>
  );
}
