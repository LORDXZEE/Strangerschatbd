"use client";

import { useCallback, useEffect, useState } from "react";
import { AppHeader } from "@/components/chrome/AppHeader";
import { SiteFooter } from "@/components/chrome/SiteFooter";

interface Overview {
  admin: string;
  reports: Array<{
    id: string;
    reportRef: string;
    reason: string;
    note: string;
    messageCount: number;
    createdAt: number;
    status: "open" | "reviewed" | "dismissed";
  }>;
  bans: Array<{
    id: string;
    banId: string;
    reason: string;
    createdAt: number;
    expiresAt: number | null;
    revokedAt: number | null;
  }>;
  appeals: Array<{
    id: string;
    banId: string;
    note: string;
    contact: string | null;
    createdAt: number;
    status: "received" | "upheld" | "lifted";
  }>;
  services: {
    authMode: string;
    turnstile: boolean;
    firebase: boolean;
    neon: boolean;
    d1: boolean;
  };
}

interface ReportDetail {
  report: {
    id: string;
    reportRef: string;
    reason: string;
    note: string;
    createdAt: number;
    status: "open" | "reviewed" | "dismissed";
    partnerHash: string;
    messages: Array<{ who: "reporter" | "partner"; text: string; sentAt: number }>;
  };
}

const DURATIONS: Array<{ label: string; value: number | null }> = [
  { label: "1 hour", value: 3_600_000 },
  { label: "1 day", value: 86_400_000 },
  { label: "7 days", value: 604_800_000 },
  { label: "30 days", value: 2_592_000_000 },
  { label: "Permanent", value: null },
];

async function adminFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    cache: "no-store",
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
    ...init,
  });
  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok || payload.status === "error") {
    throw new Error(typeof payload.error === "string" ? payload.error : `Request failed with ${response.status}`);
  }
  return payload as T;
}

/**
 * The moderation console. Gated by WorkOS in production; the development
 * passcode gate exists only when explicitly configured for review builds.
 */
export default function AdminPage() {
  const [mode, setMode] = useState<string | null>(null);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [detail, setDetail] = useState<ReportDetail | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [passcode, setPasscode] = useState("");
  const [busy, setBusy] = useState(false);
  const [banForm, setBanForm] = useState<{ hash: string; reason: string; durationMs: number | null } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    try {
      const data = await adminFetch<Overview>("/api/admin/overview");
      setOverview(data);
    } catch {
      setOverview(null);
    }
  }, []);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.has("error")) {
      setAuthError(
        url.searchParams.get("error") === "not-authorized"
          ? "That account is not on the allowlist for this console."
          : "The sign-in did not complete. Please try again.",
      );
    }
    void adminFetch<{ mode: string }>("/api/admin/auth/mode")
      .then((result) => setMode(result.mode))
      .catch(() => setMode("disabled"));
    void loadOverview();
  }, [loadOverview]);

  const devLogin = async () => {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      await adminFetch("/api/admin/auth/login", {
        method: "POST",
        body: JSON.stringify({ passcode }),
      });
      await loadOverview();
    } catch (failure) {
      setNotice(failure instanceof Error ? failure.message : "Sign-in failed.");
    } finally {
      setBusy(false);
    }
  };

  const logout = async () => {
    await fetch("/api/admin/auth/logout", { method: "POST" });
    setOverview(null);
    setDetail(null);
  };

  const openReport = async (id: string) => {
    try {
      const data = await adminFetch<ReportDetail>(`/api/admin/reports/${id}`);
      setDetail(data);
    } catch (failure) {
      setNotice(failure instanceof Error ? failure.message : "The report could not be loaded.");
    }
  };

  const setReportStatus = async (id: string, status: string) => {
    await adminFetch(`/api/admin/reports/${id}`, { method: "PATCH", body: JSON.stringify({ status }) });
    await Promise.all([loadOverview(), openReport(id)]);
  };

  const issueBan = async (identifierHash: string, reason: string, durationMs: number | null) => {
    await adminFetch("/api/admin/bans", {
      method: "POST",
      body: JSON.stringify({ identifierHash, reason, durationMs }),
    });
    setBanForm(null);
    await loadOverview();
  };

  const revokeBan = async (banId: string) => {
    await adminFetch(`/api/admin/bans/${banId}`, { method: "PATCH" });
    await loadOverview();
  };

  const setAppealStatus = async (id: string, status: string) => {
    await adminFetch(`/api/admin/appeals/${id}`, { method: "PATCH", body: JSON.stringify({ status }) });
    await loadOverview();
  };

  const when = (value: number) => new Date(value).toLocaleString();

  return (
    <div className="app-shell">
      <AppHeader />
      <main className="page" style={{ maxWidth: 820 }}>
        <h1>Moderation console</h1>

        {overview ? (
          <>
            <p style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
              <span>Signed in as <strong>{overview.admin}</strong></span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void logout()}>
                Sign out
              </button>
            </p>

            <h2>Services</h2>
            <ul>
              <li>Cloudflare D1: {overview.services.d1 ? "connected" : "local sandbox twin"}</li>
              <li>Firebase Realtime Database: {overview.services.firebase ? "connected" : "local sandbox twin"}</li>
              <li>Neon moderation store: {overview.services.neon ? "connected" : "local sandbox twin"}</li>
              <li>Turnstile verification: {overview.services.turnstile ? "connected" : "not configured"}</li>
              <li>Admin authentication: {overview.services.authMode}</li>
            </ul>

            {notice && <p style={{ color: "var(--danger)" }}>{notice}</p>}

            <h2>Reports</h2>
            {overview.reports.length === 0 ? (
              <p>No reports have been submitted.</p>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Reference</th>
                    <th>Reason</th>
                    <th>Messages</th>
                    <th>Received</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.reports.map((report) => (
                    <tr key={report.id}>
                      <td className="strong mono">{report.reportRef}</td>
                      <td>{report.reason}</td>
                      <td>{report.messageCount}</td>
                      <td>{when(report.createdAt)}</td>
                      <td>{report.status}</td>
                      <td>
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void openReport(report.id)}>
                          Review
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {detail && (
              <section aria-label="Report detail" style={{ marginTop: 20 }}>
                <h2 style={{ marginTop: 8 }}>
                  {detail.report.reportRef} <span className="mono" style={{ color: "var(--ink-faint)", fontSize: 13 }}>{detail.report.reason}</span>
                </h2>
                {detail.report.note && <p>Reporter note: {detail.report.note}</p>}
                <div style={{ margin: "10px 0 14px", display: "flex", flexDirection: "column", gap: 6 }}>
                  {detail.report.messages.map((message, index) => (
                    <p
                      key={index}
                      style={{
                        margin: 0,
                        padding: "8px 12px",
                        borderRadius: 10,
                        border: "1px solid var(--hairline)",
                        background: message.who === "partner" ? "var(--surface)" : "transparent",
                        alignSelf: message.who === "partner" ? "flex-start" : "flex-end",
                        maxWidth: "80%",
                        fontSize: 14,
                      }}
                    >
                      <span className="mono" style={{ color: "var(--ink-faint)", fontSize: 10 }}>
                        {message.who}
                      </span>
                      <br />
                      {message.text}
                    </p>
                  ))}
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => void setReportStatus(detail.report.id, "reviewed")}>
                    Mark reviewed
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => void setReportStatus(detail.report.id, "dismissed")}>
                    Dismiss
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={() =>
                      setBanForm((current) =>
                        current && current.hash === detail.report.partnerHash ? null : { hash: detail.report.partnerHash, reason: detail.report.reason, durationMs: 86_400_000 },
                      )
                    }
                  >
                    Restrict this session
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDetail(null)}>
                    Close detail
                  </button>
                </div>

                {banForm && banForm.hash === detail.report.partnerHash && (
                  <div style={{ marginTop: 14, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                    <select
                      className="field"
                      style={{ width: 160 }}
                      value={banForm.durationMs === null ? "null" : String(banForm.durationMs)}
                      onChange={(event) =>
                        setBanForm({
                          ...banForm,
                          durationMs: event.target.value === "null" ? null : Number(event.target.value),
                        })
                      }
                      aria-label="Ban duration"
                    >
                      {DURATIONS.map((duration) => (
                        <option key={duration.label} value={duration.value === null ? "null" : String(duration.value)}>
                          {duration.label}
                        </option>
                      ))}
                    </select>
                    <input
                      className="field"
                      style={{ flex: 1, minWidth: 200 }}
                      value={banForm.reason}
                      onChange={(event) => setBanForm({ ...banForm, reason: event.target.value })}
                      placeholder="Short reason for the ban record"
                      aria-label="Ban reason"
                    />
                    <button type="button" className="btn btn-danger btn-sm" onClick={() => void issueBan(banForm.hash, banForm.reason, banForm.durationMs)}>
                      Confirm restriction
                    </button>
                  </div>
                )}
              </section>
            )}

            <h2>Bans</h2>
            {overview.bans.length === 0 ? (
              <p>No restrictions are on record.</p>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Ban ID</th>
                    <th>Reason</th>
                    <th>Issued</th>
                    <th>Expires</th>
                    <th>State</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.bans.map((ban) => (
                    <tr key={ban.id}>
                      <td className="strong mono">{ban.banId}</td>
                      <td>{ban.reason}</td>
                      <td>{when(ban.createdAt)}</td>
                      <td>{ban.expiresAt === null ? "never" : when(ban.expiresAt)}</td>
                      <td>{ban.revokedAt !== null ? "revoked" : "active"}</td>
                      <td>
                        {ban.revokedAt === null && (
                          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void revokeBan(ban.banId)}>
                            Revoke
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            <h2>Appeals</h2>
            {overview.appeals.length === 0 ? (
              <p>No appeals have been submitted.</p>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Ban ID</th>
                    <th>Note</th>
                    <th>Contact</th>
                    <th>Received</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.appeals.map((appeal) => (
                    <tr key={appeal.id}>
                      <td className="strong mono">{appeal.banId}</td>
                      <td style={{ maxWidth: 260 }}>{appeal.note.slice(0, 140)}{appeal.note.length > 140 ? "…" : ""}</td>
                      <td>{appeal.contact ?? "none"}</td>
                      <td>{when(appeal.createdAt)}</td>
                      <td>{appeal.status}</td>
                      <td style={{ display: "flex", gap: 6 }}>
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void setAppealStatus(appeal.id, "upheld")}>
                          Uphold
                        </button>
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void setAppealStatus(appeal.id, "lifted")}>
                          Lift
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <p style={{ fontSize: 13, color: "var(--ink-faint)" }}>
              Lifting an appeal records the decision. To restore access, also revoke the matching Ban
              ID in the bans table.
            </p>
          </>
        ) : (
          <>
            {authError && <p style={{ color: "var(--danger)" }}>{authError}</p>}
            {mode === "workos" && (
              <p>
                <a className="btn btn-primary" href="/api/admin/auth/start">
                  Sign in with WorkOS
                </a>
              </p>
            )}
            {mode === "dev-passcode" && (
              <div style={{ maxWidth: 420 }}>
                <p>Development access for this review build. Configure WorkOS for production.</p>
                <div style={{ display: "flex", gap: 8 }}>
                  <input
                    className="field"
                    type="password"
                    value={passcode}
                    onChange={(event) => setPasscode(event.target.value)}
                    placeholder="Development passcode"
                    aria-label="Development passcode"
                  />
                  <button type="button" className="btn btn-secondary" onClick={() => void devLogin()} disabled={busy}>
                    {busy ? "Checking" : "Sign in"}
                  </button>
                </div>
                {notice && <p style={{ color: "var(--danger)" }}>{notice}</p>}
              </div>
            )}
            {mode === "disabled" && (
              <p>
                The console needs authentication configured. Set up WorkOS AuthKit and
                ADMIN_ALLOWED_EMAILS, or set ADMIN_DEV_PASSCODE for a development review build, as
                described in the deployment documentation.
              </p>
            )}
            {mode === null && <p>Loading the console state</p>}
          </>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}
