"use client";

import { useEffect, useState } from "react";

/**
 * Avatar fan-out: the match moment. Two anonymous marks spring apart from a
 * shared center, hold briefly, then hand off to the room.
 */
export function AvatarFan({
  partnerLabel,
  onDone,
}: {
  partnerLabel: string;
  onDone: () => void;
}) {
  const [fanned, setFanned] = useState(false);
  const [gone, setGone] = useState(false);

  useEffect(() => {
    const fanTimer = window.setTimeout(() => setFanned(true), 60);
    const fadeTimer = window.setTimeout(() => setGone(true), 1_150);
    const doneTimer = window.setTimeout(onDone, 1_400);
    return () => {
      window.clearTimeout(fanTimer);
      window.clearTimeout(fadeTimer);
      window.clearTimeout(doneTimer);
    };
  }, [onDone]);

  const spread = fanned ? 54 : 0;

  return (
    <div className="fan-overlay" data-gone={gone} aria-live="assertive">
      <p className="wait-status" style={{ margin: 0 }}>Matched</p>
      <div className="fan-pair">
        <div
          className="fan-avatar you"
          style={{
            transform: `translateX(${-spread}px) rotate(-4deg)`,
            opacity: fanned ? 1 : 0.2,
          }}
        >
          You
        </div>
        <div
          className="fan-avatar partner"
          style={{
            transform: `translateX(${spread}px) rotate(4deg)`,
            opacity: fanned ? 1 : 0.2,
            marginLeft: fanned ? 22 : 64,
          }}
        >
          {partnerLabel === "Scripted partner" ? "Demo" : "Stranger"}
        </div>
      </div>
      <div className="fan-caption" style={{ opacity: fanned ? 1 : 0 }}>
        <span>You</span>
        <span>{partnerLabel}</span>
      </div>
    </div>
  );
}
