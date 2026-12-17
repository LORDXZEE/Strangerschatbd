"use client";

import { useRef, useState } from "react";
import type { ChatMessage } from "@/lib/types";

/**
 * Rubber-band keeps the follow continuous past the commit distance instead
 * of a hard cap, so the lift reads as physical resistance.
 */
function rubberband(overshoot: number, dimension: number, constant = 0.55): number {
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
}

interface PointerSample {
  y: number;
  t: number;
}

const ACTIVATE_PX = 8; // dead zone before the bubble starts following
const COMMIT_PX = 26; // where "Release to reply" arms
const MAX_LIFT_PX = 44;
const FLICK_SPEED = 180; // px/s upward: a quick flick commits from a short drag
const VELOCITY_WINDOW_MS = 120;

/**
 * Message bubble with the drag-lift reply gesture: press a bubble and drag
 * upward; it follows the finger 1:1 with rubber-band resistance, gains a
 * shadow past the commit distance, and releasing (or a quick upward flick)
 * sets it as the reply target. A Reply control appears on hover for pointer
 * users.
 */
export function MessageBubble({
  message,
  pending,
  onReply,
}: {
  message: ChatMessage;
  pending?: boolean;
  onReply: (message: ChatMessage) => void;
}) {
  const [liftPx, setLiftPx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ startY: number; samples: PointerSample[] } | null>(null);
  const lifted = liftPx >= COMMIT_PX;

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("button")) return;
    dragRef.current = {
      startY: event.clientY,
      samples: [{ y: event.clientY, t: performance.now() }],
    };
    setDragging(true);
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const state = dragRef.current;
    if (!state) return;
    const dy = state.startY - event.clientY;
    state.samples.push({ y: event.clientY, t: performance.now() });
    if (state.samples.length > 8) state.samples.shift();
    /* 1:1 follow through the dead zone, then rubber-band resistance so the
       bubble can never be dragged away, only resisted. */
    const overshoot = dy - ACTIVATE_PX;
    setLiftPx(overshoot > 0 ? rubberband(overshoot, MAX_LIFT_PX) : 0);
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
    /* Negative velocity means the finger moved up the screen. */
    return (first.y - last.y) / seconds;
  };

  const onPointerUp = () => {
    const state = dragRef.current;
    if (!state) return;
    dragRef.current = null;
    const flick = releaseVelocity(state.samples);
    const fired = lifted || flick > FLICK_SPEED;
    setDragging(false);
    setLiftPx(0);
    if (fired) onReply(message);
  };

  const time = new Date(message.sentAt).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
  const progress = Math.min(liftPx / MAX_LIFT_PX, 1);

  return (
    <div
      className="bubble"
      data-lift={lifted}
      data-dragging={dragging}
      style={{
        transform: `translateY(${-liftPx}px) scale(${1 + progress * 0.02})`,
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        dragRef.current = null;
        setDragging(false);
        setLiftPx(0);
      }}
    >
      <span className="lift-hint" aria-hidden="true">
        Release to reply
      </span>
      {message.text}
      <span className="time" data-pending={pending}>
        {pending ? "Sending" : time}
        {!pending && (
          <button
            type="button"
            className="reply-hover"
            aria-label={`Reply to this message`}
            onClick={() => onReply(message)}
            style={{
              border: 0,
              background: "none",
              color: "var(--ink-faint)",
              fontSize: 10,
              padding: "0 0 0 8px",
              fontFamily: "var(--font-mono)",
              cursor: "pointer",
            }}
          >
            Reply
          </button>
        )}
      </span>
    </div>
  );
}
