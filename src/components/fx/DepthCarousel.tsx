"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Apple-style momentum projection (Designing Fluid Interfaces): an
 * exponential decay, not the textbook v²/(2·decel).
 */
function project(velocityPxPerSec: number, rate = 0.998): number {
  return (velocityPxPerSec / 1000) * (rate / (1 - rate));
}

/**
 * Rubber-band resistance past an edge: the further you pull, the less the
 * content follows — continuous resistance instead of a hard stop.
 */
function rubberband(overshoot: number, dimension: number, constant = 0.55): number {
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
}

interface PointerSample {
  x: number;
  t: number;
}

interface DragState {
  startX: number;
  samples: PointerSample[];
  moved: boolean;
}

const FLICK_SPEED = 320; // px/s: a clean flick commits even from a short drag
const TAP_SLOP = 10; // px: movement below this still counts as a tap
const VELOCITY_WINDOW_MS = 120;

/**
 * Depth carousel: a perspective coverflow for icebreaker prompts. Dragging
 * tracks the finger 1:1 (transform transitions are suppressed while the
 * pointer is live), edges rubber-band, and release velocity is projected
 * onto the snap targets so a flick travels further than a slow pull. Tap a
 * side card to center it, arrow keys to page, auto-advances unless engaged —
 * and stands completely still under prefers-reduced-motion.
 */
export function DepthCarousel({ items }: { items: string[] }) {
  const [index, setIndex] = useState(0);
  const [drag, setDrag] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [step, setStep] = useState(360);
  const dragRef = useRef<DragState | null>(null);
  const tapGuardRef = useRef(false);
  const pausedRef = useRef(false);
  const reduceMotionRef = useRef(false);
  const directionRef = useRef(1);

  /* Spacing derives from the card width, not the narrow wrap container,
     so side cards always clear the centered card with clear space. */
  useEffect(() => {
    const measure = () => {
      const cardWidth = Math.min(400, window.innerWidth * 0.86);
      setStep(Math.round(cardWidth + 60));
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  /* Reduced motion: pause the auto-advance entirely; taps and keys still work. */
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => {
      reduceMotionRef.current = query.matches;
    };
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);

  const go = useCallback(
    (next: number) => {
      setIndex(Math.min(items.length - 1, Math.max(0, next)));
    },
    [items.length],
  );

  /* Ping-pong auto-advance: cards leave and return along one axis instead of
     wrapping from the last card back to the first (spatial consistency). */
  useEffect(() => {
    const advance = window.setInterval(() => {
      if (pausedRef.current || dragRef.current || reduceMotionRef.current) return;
      setIndex((current) => {
        if (current >= items.length - 1) directionRef.current = -1;
        else if (current <= 0) directionRef.current = 1;
        return current + directionRef.current;
      });
    }, 5_400);
    return () => window.clearInterval(advance);
  }, [items.length]);

  /** Pointer velocity over the trailing ~120ms window, in px/s. */
  const velocityOf = (samples: PointerSample[]): number => {
    if (samples.length < 2) return 0;
    const last = samples[samples.length - 1];
    let first = samples[0];
    for (const sample of samples) {
      if (last.t - sample.t <= VELOCITY_WINDOW_MS) {
        first = sample;
        break;
      }
    }
    const seconds = (last.t - first.t) / 1000;
    if (seconds <= 0) return 0;
    return (last.x - first.x) / seconds;
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    dragRef.current = {
      startX: event.clientX,
      samples: [{ x: event.clientX, t: performance.now() }],
      moved: false,
    };
    setDragging(true);
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const state = dragRef.current;
    if (!state) return;
    const dx = event.clientX - state.startX;
    if (Math.abs(dx) > TAP_SLOP) state.moved = true;
    state.samples.push({ x: event.clientX, t: performance.now() });
    if (state.samples.length > 8) state.samples.shift();
    /* Inside the deck the cards follow the finger 1:1; past the first or
       last card they meet continuous rubber-band resistance instead. */
    const atStart = index === 0 && dx > 0;
    const atEnd = index === items.length - 1 && dx < 0;
    const span = Math.max(1, step * 0.6);
    const applied = atStart || atEnd ? Math.sign(dx) * rubberband(Math.abs(dx), span) : dx;
    setDrag(applied);
  };

  const finishDrag = (event: React.PointerEvent<HTMLDivElement>, commit: boolean) => {
    const state = dragRef.current;
    if (!state) return;
    dragRef.current = null;
    setDragging(false);
    setDrag(0);
    if (!commit || !state.moved) {
      tapGuardRef.current = false;
      return;
    }
    tapGuardRef.current = true;
    const velocity = velocityOf(state.samples);
    const dx = event.clientX - state.startX;
    /* Momentum projection picks the landing card, so a flick travels further
       than a slow pull of the same distance. */
    const projected = dx + project(velocity);
    const target = Math.round(index - projected / Math.max(1, step * 0.6));
    if (target !== index) {
      go(target);
      return;
    }
    /* Decide commit vs revert by velocity direction, not just position. */
    const flicked = Math.abs(velocity) > FLICK_SPEED;
    const flickTarget = index + (velocity < 0 ? 1 : -1);
    if (flicked && flickTarget >= 0 && flickTarget <= items.length - 1) {
      go(flickTarget);
    }
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowRight") go(index + 1);
    else if (event.key === "ArrowLeft") go(index - 1);
  };

  const visible = items.map((label, i) => ({ label, i })).filter(({ i }) => Math.abs(i - index) <= 2);

  return (
    <div
      className="carousel"
      role="region"
      aria-label="Conversation starters"
      tabIndex={0}
      data-dragging={dragging}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(event) => finishDrag(event, true)}
      onPointerCancel={(event) => finishDrag(event, false)}
      onKeyDown={onKeyDown}
      onPointerEnter={() => (pausedRef.current = true)}
      onPointerLeave={() => (pausedRef.current = false)}
    >
      {visible.map(({ label, i }) => {
        const offset = i - index + drag / Math.max(1, step * 0.6);
        const abs = Math.abs(offset);
        const x = offset * step;
        const style: React.CSSProperties = {
          transform: `translateX(calc(-50% + ${x}px)) translateZ(${-abs * 150}px) scale(${1 - abs * 0.2})`,
          opacity: abs <= 0.5 ? 1 : Math.max(0, 0.42 - abs * 0.1),
          zIndex: 10 - Math.round(abs * 2),
          pointerEvents: abs < 0.5 ? "none" : "auto",
        };
        return (
          <div className="carousel-slot" key={label} style={style}>
            <button
              type="button"
              className="icebreaker"
              style={{ cursor: "default" }}
              tabIndex={-1}
              onClick={() => {
                /* A real drag must never land as a tap on a side card. */
                if (tapGuardRef.current) {
                  tapGuardRef.current = false;
                  return;
                }
                go(i);
              }}
              aria-hidden={abs >= 0.5}
            >
              {label}
            </button>
          </div>
        );
      })}
      <div className="carousel-dots" aria-hidden="true">
        {items.map((item, i) => (
          <button key={item} type="button" data-on={i === index} tabIndex={-1} onClick={() => go(i)} aria-label="" />
        ))}
      </div>
    </div>
  );
}
