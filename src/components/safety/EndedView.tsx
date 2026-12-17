"use client";

import Link from "next/link";
import { CheckmarkDraw } from "@/components/fx/CheckmarkDraw";
import type { RoomCloseReason } from "@/lib/types";

const COPY: Record<string, string> = {
  "partner-left": "Your partner left the conversation. The room was purged and nothing was kept.",
  "grace-expired":
    "The connection could not be recovered within the grace window, so the room closed and its data was purged.",
  reported:
    "You are now away from that person. A short window of the recent masked messages was saved for moderator review.",
  "self-left": "You left the conversation. The room was purged.",
};

/** The calm hand-off screen after any room ends. */
export function EndedView({
  reason,
  reportRef,
  onRestart,
  onHome,
}: {
  reason: RoomCloseReason;
  reportRef?: string;
  onRestart: () => void;
  onHome: () => void;
}) {
  return (
    <main className="waiting-wrap">
      {reason === "reported" && <CheckmarkDraw />}
      <h1 style={{ fontSize: 22, fontWeight: 620, letterSpacing: "-0.02em", margin: "12px 0 8px" }}>
        {reason === "reported" ? "Report submitted" : "Conversation ended"}
      </h1>
      <p className="wait-status" style={{ fontSize: 14.5, maxWidth: "44ch", margin: "0 auto 6px" }}>
        {COPY[reason] ?? COPY["partner-left"]}
      </p>
      {reportRef && (
        <p className="mono" style={{ color: "var(--ink-muted)", margin: "0 0 4px" }}>
          Reference {reportRef}
        </p>
      )}
      {reason === "reported" && (
        <p style={{ fontSize: 13, color: "var(--ink-faint)", margin: "0 0 8px" }}>
          Keep this reference if you want to follow up through{" "}
          <Link href="/appeal">the appeals page</Link>.
        </p>
      )}
      <div style={{ display: "flex", gap: 10, justifyContent: "center", marginTop: 22, flexWrap: "wrap" }}>
        <button type="button" className="btn btn-primary" onClick={onRestart}>
          Find someone else
        </button>
        <button type="button" className="btn btn-secondary" onClick={onHome}>
          Back to start
        </button>
      </div>
    </main>
  );
}
