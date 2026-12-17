"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatMessage, RoomCloseReason, RoomEvent, RoomSnapshot } from "@/lib/types";
import { excerptForReply } from "@/lib/sanitize";
import { api } from "@/lib/client/api";
import { SseRealtimeClient } from "@/lib/client/realtime";
import { pushToast } from "@/lib/client/toast-store";
import type { RoomContext } from "@/lib/client/session";
import { RoomHeader } from "./RoomHeader";
import { MessageBubble } from "./MessageBubble";
import { ReportDialog } from "./ReportDialog";
import { Odometer } from "@/components/fx/Odometer";
import { AvatarFan } from "@/components/fx/AvatarFan";

/**
 * The live room: one realtime client, a calm message list, swipe-to-skip in
 * the header, drag-lift replies on bubbles, a debounced typing signal, and a
 * grace banner with an odometer countdown when the partner drops.
 */
export function RoomView({
  context,
  sessionId,
  freshMatch,
  onEnded,
  onSkip,
  onLeave,
}: {
  context: RoomContext;
  sessionId: string;
  freshMatch: boolean;
  onEnded: (reason: RoomCloseReason, reportRef?: string) => void;
  onSkip: () => void;
  onLeave: () => void;
}) {
  const clientRef = useRef<SseRealtimeClient | null>(null);
  const endingRef = useRef(false);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const pinnedRef = useRef(true);
  /* Size of the hydrated history batch: those rows stagger in on arrival,
     everything appended later enters immediately. */
  const initialCountRef = useRef(0);

  const [connected, setConnected] = useState(false);
  const [fanDone, setFanDone] = useState(!freshMatch);
  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [partnerTypingUntil, setPartnerTypingUntil] = useState(0);
  const [partnerOnline, setPartnerOnline] = useState(true);
  const [graceUntil, setGraceUntil] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());
  const [reply, setReply] = useState<ChatMessage | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [pinned, setPinned] = useState(true);

  const endedRef = useRef(onEnded);
  endedRef.current = onEnded;

  /* Live clock while anything time-based is on screen. */
  useEffect(() => {
    const active = partnerTypingUntil > now || graceUntil !== null;
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [partnerTypingUntil, graceUntil, now]);

  /* Keep the composer above the mobile keyboard: visualViewport drives --vvh. */
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const apply = () => {
      document.documentElement.style.setProperty("--vvh", `${viewport.height}px`);
    };
    apply();
    viewport.addEventListener("resize", apply);
    return () => {
      viewport.removeEventListener("resize", apply);
      document.documentElement.style.removeProperty("--vvh");
    };
  }, []);

  /* Connect the transport once; hydrate from the snapshot. */
  useEffect(() => {
    let disposed = false;
    const client = new SseRealtimeClient({
      sessionId,
      roomId: context.roomId,
      reconnectToken: context.reconnectToken,
    });
    clientRef.current = client;

    client
      .connect()
      .then((initial) => {
        if (disposed) return;
        initialCountRef.current = initial.messages.length;
        setSnapshot(initial);
        setMessages(initial.messages);
        setPartnerOnline(initial.partnerOnline);
        setGraceUntil(initial.graceUntil);
        setConnected(true);
      })
      .catch((failure: Error) => {
        if (disposed) return;
        pushToast(failure.message, "error");
        endedRef.current("grace-expired");
      });

    const unsubscribe = client.onEvent((event: RoomEvent) => {
      if (disposed || endingRef.current) return;
      if (event.type === "message") {
        setMessages((current) => {
          if (current.some((entry) => entry.id === event.message.id)) return current;
          return [...current, event.message];
        });
        return;
      }
      if (event.type === "typing") {
        setPartnerTypingUntil(event.until);
        return;
      }
      if (event.type === "presence") {
        setPartnerOnline(event.partnerOnline);
        return;
      }
      if (event.type === "grace") {
        setGraceUntil(event.graceUntil);
        return;
      }
      if (event.type === "closed") {
        endingRef.current = true;
        client.dispose();
        endedRef.current(event.reason);
      }
    });

    return () => {
      disposed = true;
      unsubscribe();
      client.dispose();
    };
  }, [context.roomId, context.reconnectToken, sessionId]);

  /* Autoscroll while pinned to the bottom. */
  useEffect(() => {
    if (pinnedRef.current) {
      const scroller = scrollerRef.current;
      if (scroller) scroller.scrollTop = scroller.scrollHeight;
    } else {
      setPinned(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages.length]);

  const upsert = useCallback((message: ChatMessage) => {
    setMessages((current) => {
      if (current.some((entry) => entry.id === message.id)) return current;
      return [...current, message];
    });
  }, []);

  /* Typing signal, debounced so keystrokes never flood the network. */
  const typingSentRef = useRef(0);
  const typingTimerRef = useRef<number | null>(null);

  const onDraftChange = (value: string) => {
    setDraft(value);
    const timeNow = Date.now();
    if (timeNow - typingSentRef.current > 1_500) {
      typingSentRef.current = timeNow;
      void clientRef.current?.setTyping(true);
    }
    if (typingTimerRef.current !== null) window.clearTimeout(typingTimerRef.current);
    typingTimerRef.current = window.setTimeout(() => {
      typingSentRef.current = 0;
      void clientRef.current?.setTyping(false);
    }, 3_200);
  };

  const send = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setDraft("");
    if (typingTimerRef.current !== null) window.clearTimeout(typingTimerRef.current);
    typingSentRef.current = 0;
    void clientRef.current?.setTyping(false);
    try {
      const message = await clientRef.current!.sendMessage(
        text,
        reply ? { id: reply.id, excerpt: excerptForReply(reply.text) } : undefined,
      );
      setReply(null);
      pinnedRef.current = true;
      upsert(message);
    } catch (failure) {
      pushToast(failure instanceof Error ? failure.message : "The message did not send. Please try again.", "error");
      setDraft(text);
    } finally {
      setSending(false);
    }
  };

  const handleSkip = async () => {
    if (endingRef.current) return;
    endingRef.current = true;
    try {
      await api.leaveRoom(context.roomId, context.reconnectToken, "skip");
    } catch (failure) {
      endingRef.current = false;
      pushToast(failure instanceof Error ? failure.message : "Skipping failed. Please try again.", "error");
      return;
    }
    clientRef.current?.dispose();
    onSkip();
  };

  const handleLeave = async () => {
    if (endingRef.current) return;
    endingRef.current = true;
    try {
      await api.leaveRoom(context.roomId, context.reconnectToken, "left");
    } catch {
      // The server sweep closes the room anyway; leaving locally is safe.
    }
    clientRef.current?.dispose();
    onLeave();
  };

  const handleReport = async (reason: string, note: string) => {
    const result = await api.report(context.roomId, context.reconnectToken, reason, note);
    endingRef.current = true;
    clientRef.current?.dispose();
    endedRef.current("reported", result.reportRef);
    return result.reportRef;
  };

  const onScroll = () => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const distance = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
    const isPinned = distance < 140;
    pinnedRef.current = isPinned;
    setPinned(isPinned);
  };

  const partnerName = context.partner.label;
  const metaParts = [
    context.partner.region === "bangladesh" ? "Bangladesh region" : "Worldwide",
    context.partner.language === "bangla" ? "Bangla" : context.partner.language === "english" ? "English" : "Any language",
    ...(context.partner.sharedTags.length > 0 ? [`shared interests: ${context.partner.sharedTags.join(", ")}`] : []),
  ];

  const graceRemaining = graceUntil !== null ? Math.max(0, Math.ceil((graceUntil - now) / 1000)) : null;
  const partnerTyping = partnerTypingUntil > now;

  if (!connected || !fanDone) {
    return (
      <main className="waiting-wrap">
        {freshMatch && !fanDone ? (
          <AvatarFan partnerLabel={partnerName} onDone={() => setFanDone(true)} />
        ) : (
          <>
            <p className="wait-status">Opening the room</p>
            <p style={{ fontSize: 13, color: "var(--ink-faint)" }}>
              {snapshot ? "Almost there" : "Setting up the conversation"}
            </p>
          </>
        )}
      </main>
    );
  }

  return (
    <main className="room-layout">
      <RoomHeader
        name={partnerName}
        meta={metaParts.join(", ")}
        onSkip={() => void handleSkip()}
        onReport={() => setReporting(true)}
        onLeave={() => void handleLeave()}
      />

      {graceRemaining !== null && graceRemaining > 0 && (
        <div className="grace" role="status">
          <span>Partner connection lost. The room stays open while we wait for them.</span>
          <span className="count">
            <Odometer value={`00:${String(graceRemaining).padStart(2, "0")}`} />
          </span>
        </div>
      )}
      {partnerOnline === false && graceRemaining === null && (
        <div className="grace" role="status">
          <span>Partner is away right now.</span>
        </div>
      )}

      <div className="room-body" ref={scrollerRef} onScroll={onScroll}>
        <p className="system-msg">
          {partnerName === "Scripted partner"
            ? "Scripted partner joined for practice"
            : `${partnerName} joined`}
        </p>
        {messages.map((message, index) => {
          const side = message.authorId === sessionId ? "you" : "partner";
          const enter = index <= initialCountRef.current ? Math.min(index, 14) : 0;
          return (
            <div
              className="msg-row"
              data-side={side}
              key={message.id}
              style={{ "--enter": enter } as React.CSSProperties}
            >
              {message.replyTo && (
                <div className="reply-quote" aria-label="In reply to an earlier message">
                  <span className="excerpt">{message.replyTo.excerpt}</span>
                </div>
              )}
              <MessageBubble message={message} onReply={(target) => setReply(target)} />
            </div>
          );
        })}
        {partnerTyping && (
          <div className="typing-note" aria-live="polite">
            <span className="dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <span>{partnerName} is typing</span>
          </div>
        )}
      </div>

      {!pinned && (
        <div style={{ display: "flex", justifyContent: "center", paddingBottom: 6 }}>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              pinnedRef.current = true;
              setPinned(true);
              const scroller = scrollerRef.current;
              if (scroller) scroller.scrollTop = scroller.scrollHeight;
            }}
          >
            Jump to the latest messages
          </button>
        </div>
      )}

      <div className="composer-wrap">
        {reply && (
          <div className="reply-quote" style={{ marginBottom: 8, maxWidth: "100%" }} key={reply.id}>
            <span className="excerpt">
              Replying to &ldquo;{excerptForReply(reply.text, 60)}&rdquo;
            </span>
            <button
              type="button"
              aria-label="Cancel this reply"
              onClick={() => setReply(null)}
            >
              ×
            </button>
          </div>
        )}
        <div className="composer">
          <textarea
            value={draft}
            rows={1}
            maxLength={500}
            placeholder="Type a message. Enter sends."
            onChange={(event) => onDraftChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void send();
              }
            }}
            onInput={(event) => {
              const target = event.target as HTMLTextAreaElement;
              target.style.height = "auto";
              target.style.height = `${Math.min(target.scrollHeight, 132)}px`;
            }}
            aria-label="Message"
          />
          <button
            type="button"
            className="btn btn-primary send"
            onClick={() => void send()}
            disabled={sending || draft.trim().length === 0}
            aria-label="Send message"
          >
            Send
          </button>
        </div>
        <div className="composer-meta">
          <span aria-live="polite">{draft.length > 420 ? "Trimming the message a little" : ""}</span>
          <span>{draft.length > 420 ? `${draft.length} of 500` : ""}</span>
        </div>
      </div>

      {reporting && (
        <ReportDialog
          onClose={() => setReporting(false)}
          onSubmit={handleReport}
        />
      )}
    </main>
  );
}
