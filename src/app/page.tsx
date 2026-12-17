"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { RoomCloseReason } from "@/lib/types";
import { api } from "@/lib/client/api";
import { clearBanNotice, clearRoomContext, getSessionId, readBanNotice, readPrefs, readRoomContext, saveBanNotice, savePrefs, saveRoomContext, type RoomContext } from "@/lib/client/session";
import { pushToast } from "@/lib/client/toast-store";
import { AppHeader } from "@/components/chrome/AppHeader";
import { SiteFooter } from "@/components/chrome/SiteFooter";
import { LandingView, type Prefs } from "@/components/landing/LandingView";
import { WaitingView } from "@/components/waiting/WaitingView";
import { RoomView } from "@/components/room/RoomView";
import { EndedView } from "@/components/safety/EndedView";
import { BannedView } from "@/components/safety/BannedView";
import { ToastHost } from "@/components/toast/ToastHost";

type Phase =
  | { kind: "idle" }
  | { kind: "joining" }
  | { kind: "queued"; startedAt: number }
  | { kind: "room"; context: RoomContext; fresh: boolean }
  | { kind: "ended"; reason: RoomCloseReason; reportRef?: string }
  | { kind: "banned"; banId: string; until: number | null };

/**
 * The experience state machine: idle, joining, queued, room, ended, banned.
 * Reload inside the grace window restores the room; a fresh tab behaves as
 * a brand new stranger.
 */
export default function Page() {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [prefs, setPrefs] = useState<Prefs>({ tags: [], region: "worldwide", language: "any" });
  const [sessionId, setSessionId] = useState("");
  const [config, setConfig] = useState<{ turnstileSiteKey: string | null; demoPartner: boolean }>({
    turnstileSiteKey: null,
    demoPartner: false,
  });
  const pollTimerRef = useRef<number | null>(null);
  const startedJoinRef = useRef(false);

  /* Load the tab's session identity, public config, and persisted preferences. */
  useEffect(() => {
    setSessionId(getSessionId());
    setPrefs(readPrefs());
    void api
      .config()
      .then(setConfig)
      .catch(() => setConfig({ turnstileSiteKey: null, demoPartner: false }));
  }, []);

  /* Restore: a saved room context within the grace window, or a ban notice. */
  useEffect(() => {
    const ban = readBanNotice();
    if (ban) {
      setPhase({ kind: "banned", banId: ban.banId, until: ban.until });
      return;
    }
    const saved = readRoomContext();
    if (!saved) return;
    void api
      .rejoin(saved.roomId, saved.reconnectToken)
      .then((result) => {
        if (result.status === "gone") {
          clearRoomContext();
          return;
        }
        setPhase({ kind: "room", context: saved, fresh: false });
      })
      .catch(() => {
        // The room may be mid-purge; the stream will resolve it either way.
        setPhase({ kind: "room", context: saved, fresh: false });
      });
  }, []);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  useEffect(() => stopPolling, [stopPolling]);

  const enterMatched = useCallback((context: RoomContext, fresh: boolean) => {
    saveRoomContext(context);
    setPhase({ kind: "room", context, fresh });
  }, []);

  const joinQueue = useCallback(
    async (turnstileToken?: string) => {
      if (startedJoinRef.current) return;
      startedJoinRef.current = true;
      setPhase({ kind: "joining" });
      try {
        const result = await api.join({
          sessionId: getSessionId(),
          tags: prefs.tags,
          region: prefs.region,
          language: prefs.language,
          ...(turnstileToken ? { turnstileToken } : {}),
        });
        if (result.status === "banned") {
          saveBanNotice(result.banId, result.until);
          setPhase({ kind: "banned", banId: result.banId, until: result.until });
          return;
        }
        if (result.status === "matched") {
          enterMatched(
            { roomId: result.roomId, reconnectToken: result.reconnectToken, partner: result.partner },
            true,
          );
          return;
        }
        setPhase({ kind: "queued", startedAt: Date.now() });
      } catch (failure) {
        pushToast(failure instanceof Error ? failure.message : "Starting failed. Please try again.", "error");
        setPhase({ kind: "idle" });
      } finally {
        startedJoinRef.current = false;
      }
    },
    [prefs, enterMatched],
  );

  /* Queue polling: 1.7s cadence, resilient to a transient failure. */
  useEffect(() => {
    if (phase.kind !== "queued") return;
    let failures = 0;
    let cancelled = false;

    const poll = async () => {
      if (cancelled) return;
      try {
        const result = await api.poll(getSessionId());
        failures = 0;
        if (result.status === "matched") {
          enterMatched(
            { roomId: result.roomId, reconnectToken: result.reconnectToken, partner: result.partner },
            true,
          );
          return;
        }
        if (result.status === "banned") {
          setPhase({ kind: "banned", banId: result.banId, until: null });
          return;
        }
        if (result.status === "gone") {
          pushToast("The queue session ended before a match. Start again when ready.");
          setPhase({ kind: "idle" });
          return;
        }
      } catch {
        failures += 1;
        if (failures >= 3) {
          pushToast("We lost contact with the queue. Please start again.", "error");
          setPhase({ kind: "idle" });
          return;
        }
      }
      if (!cancelled) pollTimerRef.current = window.setTimeout(() => void poll(), 1_700);
    };
    void poll();

    return () => {
      cancelled = true;
      stopPolling();
    };
  }, [phase.kind, enterMatched, stopPolling]);

  const openPractice = useCallback(async () => {
    if (startedJoinRef.current) return;
    startedJoinRef.current = true;
    setPhase({ kind: "joining" });
    try {
      const result = await api.practice({
        sessionId: getSessionId(),
        region: prefs.region,
        language: prefs.language,
      });
      if (result.status === "banned") {
        saveBanNotice(result.banId, result.until);
        setPhase({ kind: "banned", banId: result.banId, until: result.until });
        return;
      }
      enterMatched(
        { roomId: result.roomId, reconnectToken: result.reconnectToken, partner: result.partner },
        true,
      );
    } catch (failure) {
      pushToast(failure instanceof Error ? failure.message : "The practice room could not open.", "error");
      setPhase({ kind: "idle" });
    } finally {
      startedJoinRef.current = false;
    }
  }, [prefs.region, prefs.language, enterMatched]);

  const cancelWaiting = useCallback(async () => {
    stopPolling();
    setPhase({ kind: "idle" });
    try {
      await api.leaveQueue(getSessionId());
    } catch {
      // The server sweeps abandoned entries on its own.
    }
  }, [stopPolling]);

  const handleEnded = useCallback((reason: RoomCloseReason, reportRef?: string) => {
    clearRoomContext();
    setPhase({ kind: "ended", reason, reportRef });
  }, []);

  const handleSkip = useCallback(() => {
    clearRoomContext();
    void joinQueue();
  }, [joinQueue]);

  const handleLeaveRoom = useCallback(() => {
    clearRoomContext();
    setPhase({ kind: "idle" });
  }, []);

  const goHome = useCallback(() => {
    clearBanNotice();
    clearRoomContext();
    setPhase({ kind: "idle" });
  }, []);

  const savePrefsAndSet = useCallback((next: Prefs) => {
    setPrefs(next);
    savePrefs(next);
  }, []);

  const shell = (children: React.ReactNode, decode = false) => (
    <div className="app-shell">
      <AppHeader decode={decode} />
      {children}
      <SiteFooter />
    </div>
  );

  return (
    <>
      {phase.kind === "room" && sessionId ? (
        <RoomView
          context={phase.context}
          sessionId={sessionId}
          freshMatch={phase.fresh}
          onEnded={handleEnded}
          onSkip={handleSkip}
          onLeave={handleLeaveRoom}
        />
      ) : phase.kind === "room" ? (
        shell(
          <main className="waiting-wrap">
            <p className="wait-status">Opening the room</p>
          </main>,
        )
      ) : phase.kind === "idle" ? (
        shell(
          <LandingView
            prefs={prefs}
            onPrefs={savePrefsAndSet}
            onJoin={(token) => void joinQueue(token)}
            joining={false}
            onPractice={() => void openPractice()}
            practiceAvailable={config.demoPartner}
            turnstileSiteKey={config.turnstileSiteKey}
          />,
          true,
        )
      ) : phase.kind === "joining" ? (
        shell(
          <main className="waiting-wrap">
            <p className="wait-status">Joining the queue</p>
            <p style={{ fontSize: 13, color: "var(--ink-faint)" }}>
              Checking the room for someone to talk with
            </p>
          </main>,
        )
      ) : phase.kind === "queued" ? (
        shell(
          <WaitingView startedAt={phase.startedAt} onCancel={() => void cancelWaiting()} />,
        )
      ) : phase.kind === "ended" ? (
        shell(
          <EndedView
            reason={phase.reason}
            reportRef={phase.reportRef}
            onRestart={() => void joinQueue()}
            onHome={goHome}
          />,
        )
      ) : (
        shell(<BannedView banId={phase.banId} until={phase.until} />)
      )}
      <ToastHost />
    </>
  );
}
