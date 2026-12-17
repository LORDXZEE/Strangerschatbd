"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/client/api";
import { AppHeader } from "@/components/chrome/AppHeader";
import { SiteFooter } from "@/components/chrome/SiteFooter";
import { CheckmarkDraw } from "@/components/fx/CheckmarkDraw";
import { TurnstileBox } from "@/components/shared/TurnstileBox";

/**
 * Ban appeal intake: Ban ID, a description, and optional contact. Turnstile
 * protects the form whenever the deployment provides it.
 */
export default function AppealPage() {
  const [banId, setBanId] = useState("");
  const [note, setNote] = useState("");
  const [contact, setContact] = useState("");
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [siteKey, setSiteKey] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);

  useEffect(() => {
    void api
      .config()
      .then((config) => setSiteKey(config.turnstileSiteKey))
      .catch(() => setSiteKey(null));
  }, []);

  const submit = async () => {
    if (sending) return;
    setSending(true);
    setError(null);
    try {
      await api.appeal({
        banId: banId.trim().toUpperCase(),
        note,
        ...(contact.trim().length > 0 ? { contact: contact.trim() } : {}),
        ...(token ? { turnstileToken: token } : {}),
      });
      setDone(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The appeal did not go through. Please try again.");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="app-shell">
      <AppHeader />
      <main className="page">
        <h1>Ban appeal</h1>
        {done ? (
          <>
            <CheckmarkDraw />
            <h2 style={{ marginTop: 12, fontSize: 20 }}>Appeal received</h2>
            <p>
              A moderator will review the restriction record with your description. If the appeal
              needs a reply, the contact you left is the only channel used, and nothing is posted
              publicly.
            </p>
          </>
        ) : (
          <>
            <p>
              Enter the Ban ID exactly as shown on your restriction notice, describe what happened
              from your perspective, and leave an optional way for a moderator to reach you if they
              decide to reply.
            </p>

            <div style={{ marginBottom: 16 }}>
              <span className="seg-label">Ban ID</span>
              <input
                className="field"
                style={{ maxWidth: 240, fontFamily: "var(--font-mono)" }}
                value={banId}
                onChange={(event) => setBanId(event.target.value)}
                placeholder="SC-XXXX-XXXX"
                maxLength={14}
                aria-label="Ban ID"
              />
            </div>

            <div style={{ marginBottom: 16 }}>
              <span className="seg-label">What happened, in your own words (required)</span>
              <textarea
                className="field"
                rows={6}
                maxLength={2000}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder="The more context a moderator has, the better they can review the decision."
                aria-label="Appeal note"
              />
            </div>

            <div style={{ marginBottom: 16 }}>
              <span className="seg-label">Optional contact for a reply</span>
              <input
                className="field"
                style={{ maxWidth: 360 }}
                value={contact}
                onChange={(event) => setContact(event.target.value)}
                placeholder="An e-mail address or other channel you check"
                maxLength={120}
                aria-label="Contact"
              />
            </div>

            {siteKey !== null && (
              <div style={{ marginBottom: 16 }}>
                <TurnstileBox siteKey={siteKey} onToken={setToken} expired={() => setToken(null)} />
              </div>
            )}

            {error && <p style={{ color: "var(--danger)" }}>{error}</p>}

            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void submit()}
              disabled={sending || banId.trim().length < 11 || note.trim().length < 20 || (siteKey !== null && !token)}
            >
              {sending ? "Submitting" : "Submit appeal"}
            </button>
            <p style={{ marginTop: 14, fontSize: 13, color: "var(--ink-faint)" }}>
              Lost your Ban ID? It appears on the restriction notice when you try to start a chat.{" "}
              <Link href="/rules">Read the rules</Link> to understand what may have triggered it.
            </p>
          </>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}
