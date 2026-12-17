"use client";

import { useEffect, useState } from "react";
import { Odometer } from "@/components/fx/Odometer";
import { DepthCarousel } from "@/components/fx/DepthCarousel";

const ICEBREAKERS = [
  "What song have you had on repeat this week?",
  "If you could visit any city tomorrow, where would you go?",
  "What is something small that made you smile today?",
  "Coffee or cha, and how seriously do you take it?",
  "Which app do you open first in the morning?",
  "আজকে তোমার দিনটা কেমন যাচ্ছে?",
  "What are you learning at the moment?",
  "সবশেষ কোন সিনেমা বা সিরিজ দেখেছিল, কেমন লেগেছিল?",
  "What is the best thing that happened to you this month?",
  "Mountains or the sea, for a week off?",
];

function clock(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
}

/**
 * Waiting state: a rolling clock, honest status text, icebreaker prompts in
 * a depth carousel, and one clear way out. The widening notice mirrors the
 * server's own six-second widening window.
 */
export function WaitingView({
  startedAt,
  onCancel,
}: {
  startedAt: number;
  onCancel: () => void;
}) {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    setElapsed(Math.floor((Date.now() - startedAt) / 1000));
    const tick = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - startedAt) / 1000));
    }, 250);
    return () => window.clearInterval(tick);
  }, [startedAt]);

  const widened = elapsed >= 6;

  return (
    <main className="waiting-wrap">
      <div className="wait-clock">
        <Odometer value={clock(elapsed)} />
      </div>
      <p className="wait-status" style={{ fontSize: 15 }}>
        {widened
          ? "No shared-interest match yet, so the search has widened to everyone compatible."
          : "Looking for someone to talk with."}
      </p>
      <p style={{ fontSize: 13, color: "var(--ink-faint)", margin: "2px 0 0" }}>
        Keep this tab open and we will pair you the moment someone joins.
      </p>

      <DepthCarousel items={ICEBREAKERS} />

      <div style={{ display: "flex", justifyContent: "center", marginTop: 18 }}>
        <button type="button" className="btn btn-secondary" onClick={onCancel}>
          Cancel and go back
        </button>
      </div>
    </main>
  );
}
