"use client";

import { useRef, useState } from "react";

/**
 * Rubber-band resistance past the trigger boundary: continuous drag instead
 * of a hard stop at the commit distance.
 */
function rubberband(overshoot: number, dimension: number, constant = 0.55): number {
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
}

interface PointerSample {
  x: number;
  t: number;
}

const TRIGGER_PX = 84;
const FLICK_SPEED = 380; // px/s: a decisive flick commits without full travel
const VELOCITY_WINDOW_MS = 120;

/**
 * Room header with swipe actions: drag the header sideways on touch to
 * reach the next stranger. The header follows the finger 1:1 up to the
 * trigger, rubber-bands past it, and release velocity can commit the skip
 * on its own. Buttons stay plain and direct for pointer users.
 */
export function RoomHeader({
  name,
  meta,
  onSkip,
  onReport,
  onLeave,
}: {
  name: string;
  meta: string;
  onSkip: () => void;
  onReport: () => void;
  onLeave: () => void;
}) {
  const [dx, setDx] = useState(0);
  const dragRef = useRef<{ startX: number; samples: PointerSample[] } | null>(null);
  const armed = Math.abs(dx) > TRIGGER_PX;

  const onPointerDown = (event: React.PointerEvent<HTMLElement>) => {
    if ((event.target as HTMLElement).closest("button")) return;
    dragRef.current = {
      startX: event.clientX,
      samples: [{ x: event.clientX, t: performance.now() }],
    };
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLElement>) => {
    const state = dragRef.current;
    if (!state) return;
    const raw = event.clientX - state.startX;
    state.samples.push({ x: event.clientX, t: performance.now() });
    if (state.samples.length > 8) state.samples.shift();
    /* 1:1 until the trigger, then growing resistance past it. */
    const overshoot = Math.abs(raw) - TRIGGER_PX;
    setDx(overshoot > 0 ? Math.sign(raw) * (TRIGGER_PX + rubberband(overshoot, 120)) : raw);
  };

  const releaseVelocity = (samples: PointerSample[]): number => {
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

  const onPointerUp = () => {
    const state = dragRef.current;
    if (!state) return;
    dragRef.current = null;
    const velocity = Math.abs(releaseVelocity(state.samples));
    const fired = armed || velocity > FLICK_SPEED;
    setDx(0);
    if (fired) onSkip();
  };

  return (
    <header
      className="room-head"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        dragRef.current = null;
        setDx(0);
      }}
    >
      <div className="swipe-reveal" data-shown={Math.abs(dx) > 30} aria-hidden="true">
        {armed ? "Release for the next stranger" : "Keep dragging for the next stranger"}
      </div>
      <div className="room-head-drag" style={{ transform: `translateX(${dx}px)` }}>
        <div className="who">
          <div className="name">{name}</div>
          <div className="meta">{meta}</div>
        </div>
        <div className="room-head-actions">
          <button type="button" className="btn btn-danger btn-sm" onClick={onReport}>
            Report
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onSkip}>
            <span className="label-long">Next stranger</span>
            <span className="label-short">Next</span>
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onLeave}>
            <span className="label-long">Close</span>
            <span className="label-short">Exit</span>
          </button>
        </div>
      </div>
    </header>
  );
}
