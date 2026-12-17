"use client";

import { useState } from "react";
import { CheckmarkDraw } from "@/components/fx/CheckmarkDraw";

const REASONS: Array<{ value: string; label: string }> = [
  { value: "harassment", label: "Harassment, bullying, or hate" },
  { value: "sexual-content", label: "Sexual content or advances" },
  { value: "spam-scam", label: "Spam, scams, or phishing attempts" },
  { value: "violence", label: "Threats or violence" },
  { value: "self-harm-concern", label: "I am worried about their safety" },
  { value: "other", label: "Something else" },
];

/**
 * Report dialog: captures a bounded, already-masked snapshot of the recent
 * conversation, moves the reporter away, and never leaks internals.
 */
export function ReportDialog({
  onClose,
  onSubmit,
}: {
  onClose: () => void;
  onSubmit: (reason: string, note: string) => Promise<string>;
}) {
  const [reason, setReason] = useState("harassment");
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [reportRef, setReportRef] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);

  /* Exit along the entrance path: the dialog leaves downward, the way it
     came in, instead of vanishing between frames. */
  const requestClose = () => {
    if (closing) return;
    setClosing(true);
    window.setTimeout(onClose, 170);
  };

  const submit = async () => {
    if (sending || reportRef) return;
    setSending(true);
    setError(null);
    try {
      const reference = await onSubmit(reason, note);
      setReportRef(reference);
      window.setTimeout(requestClose, 1_500);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The report did not go through. Please try again.");
      setSending(false);
    }
  };

  return (
    <div
      className="scrim"
      role="dialog"
      aria-modal="true"
      aria-label="Report this conversation"
      data-closing={closing}
      onKeyDown={(event) => {
        if (event.key === "Escape") requestClose();
      }}
    >
      <div className="dialog" data-closing={closing}>
        {reportRef ? (
          <div style={{ textAlign: "center", padding: "10px 0 6px" }}>
            <CheckmarkDraw />
            <h2 style={{ margin: "10px 0 6px" }}>Report submitted</h2>
            <p className="sub" style={{ margin: "0 auto 12px", maxWidth: "36ch" }}>
              A short window of the recent messages was saved for review. You are now away from that
              person.
            </p>
            <p className="mono" style={{ color: "var(--ink-muted)", fontSize: 13 }}>
              Reference {reportRef}
            </p>
          </div>
        ) : (
          <>
            <h2>Report this conversation</h2>
            <p className="sub">
              We capture a short window of the recent masked messages for a moderator to review. Your
              partner is not told who reported them.
            </p>
            <div role="radiogroup" aria-label="Report reason">
              {REASONS.map((entry) => (
                <label key={entry.value} className="radio-row">
                  <input
                    type="radio"
                    name="report-reason"
                    value={entry.value}
                    checked={reason === entry.value}
                    onChange={() => setReason(entry.value)}
                  />
                  <span>{entry.label}</span>
                </label>
              ))}
            </div>
            <div style={{ marginTop: 16 }}>
              <span className="seg-label">Anything a moderator should know (optional)</span>
              <textarea
                className="field"
                rows={3}
                maxLength={500}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder="Optional context, at most 500 characters"
              />
            </div>
            {error && (
              <p style={{ color: "var(--danger)", fontSize: 13.5, margin: "10px 0 0" }}>{error}</p>
            )}
            <div style={{ display: "flex", gap: 10, marginTop: 18 }}>
              <button type="button" className="btn btn-danger" style={{ flex: 1 }} onClick={submit} disabled={sending}>
                {sending ? "Submitting" : "Submit report"}
              </button>
              <button type="button" className="btn btn-ghost" onClick={requestClose} disabled={sending}>
                Cancel
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
