"use client";

import { useEffect, useRef, useState } from "react";

const GLYPHS = "ABCDEFGHKMNPRSTUVXYZ#%&/\\<>-";

/**
 * Text decode: characters scramble and resolve on mount. The server and
 * first client render both show the final text, so hydration is always
 * deterministic; the animation is purely a post-mount client effect.
 */
export function DecodeText({
  text,
  className,
  duration = 640,
}: {
  text: string;
  className?: string;
  duration?: number;
}) {
  const [scrambling, setScrambling] = useState(false);
  const [revealed, setRevealed] = useState(0);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    /* Reduced motion: skip the scramble entirely and leave the final text. */
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    setScrambling(true);
    let frame = 0;
    const frames = Math.ceil(duration / 28);
    const step = () => {
      frame += 1;
      setRevealed((text.length * frame) / frames);
      if (frame < frames) {
        timerRef.current = window.setTimeout(step, 28);
      }
    };
    timerRef.current = window.setTimeout(step, 120);
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, [text, duration]);

  if (!scrambling) {
    return (
      <span className={className} aria-label={text}>
        {text}
      </span>
    );
  }

  const chars = text.split("");
  return (
    <span className={className} aria-label={text}>
      {chars.map((char, index) => {
        if (index <= revealed) return char;
        if (char === " ") return " ";
        return GLYPHS[Math.floor(Math.random() * GLYPHS.length)];
      })}
    </span>
  );
}
