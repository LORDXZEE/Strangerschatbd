"use client";

import { useEffect, useRef } from "react";

/**
 * Point light that follows the pointer across the hero glass: the frosted
 * chips and panels refract it in real time, so the surface reads as actual
 * material with light moving behind it. rAF-driven and transform-only;
 * dormant for coarse pointers and under prefers-reduced-motion.
 */
export function LiquidLight() {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = ref.current;
    const host = el?.parentElement;
    if (!el || !host) return;

    const fine = window.matchMedia("(hover: hover) and (pointer: fine)");
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (!fine.matches || reduced.matches) return;

    let raf = 0;

    const track = (event: PointerEvent) => {
      if (raf) return;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        const rect = host.getBoundingClientRect();
        const x = event.clientX - rect.left - 180;
        const y = event.clientY - rect.top - 180;
        el.style.transform = `translate3d(${x}px, ${y}px, 0)`;
        el.style.opacity = "1";
      });
    };

    const fade = () => {
      el.style.opacity = "0";
    };

    host.addEventListener("pointermove", track);
    host.addEventListener("pointerleave", fade);
    return () => {
      host.removeEventListener("pointermove", track);
      host.removeEventListener("pointerleave", fade);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, []);

  return <div ref={ref} className="liquid-light" aria-hidden="true" />;
}
