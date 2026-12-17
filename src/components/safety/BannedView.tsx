"use client";

import Link from "next/link";

/**
 * The restriction notice: clear Ban ID in monospace, an honest explanation,
 * and a direct path to appeal. No internal details are shown.
 */
export function BannedView({ banId, until }: { banId: string; until: number | null }) {
  return (
    <main className="page">
      <h1>Access restricted</h1>
      <p>
        This session is restricted from starting new conversations because of activity that broke the{" "}
        <Link href="/rules">community rules</Link>. If you believe this is a mistake, you can submit
        an appeal with the Ban ID below.
      </p>
      <div className="banid-box" aria-label="Ban ID">
        {banId}
      </div>
      {until !== null && (
        <p>
          This restriction lifts automatically on {new Date(until).toLocaleString()} if it is
          time-limited. Otherwise an appeal is the path to a review.
        </p>
      )}
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", margin: "18px 0 8px" }}>
        <Link href="/appeal" className="btn btn-primary">
          Submit an appeal
        </Link>
        <Link href="/rules" className="btn btn-secondary">
          Read the rules
        </Link>
      </div>
      <p style={{ fontSize: 13, color: "var(--ink-faint)" }}>
        Closing this tab and opening a new one does not lift a restriction, and attempts to evade one
        are themselves a rule violation.
      </p>
    </main>
  );
}
