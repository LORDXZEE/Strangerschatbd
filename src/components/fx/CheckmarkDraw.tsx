"use client";

/**
 * Checkmark draw: a stroke-drawn confirmation mark used the moment a report
 * or appeal lands. Pure currentColor, no fill effects.
 */
export function CheckmarkDraw({ className }: { className?: string }) {
  return (
    <svg
      className={`checkdraw${className ? ` ${className}` : ""}`}
      viewBox="0 0 44 44"
      role="img"
      aria-label="Confirmed"
    >
      <circle cx="22" cy="22" r="19" pathLength={1} />
      <path d="M14 22.5 L19.5 28 L30 16.5" pathLength={1} />
    </svg>
  );
}
