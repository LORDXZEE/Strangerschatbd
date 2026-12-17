"use client";

/**
 * Cloudflare Turnstile widget, rendered only when the deployment actually
 * provides a site key. The token is handed to the join or appeal request
 * and verified server-side.
 */
import { useEffect, useRef, useState } from "react";

interface TurnstileGlobal {
  render: (
    element: HTMLElement,
    options: {
      sitekey: string;
      callback: (token: string) => void;
      "error-callback"?: () => void;
      "expired-callback"?: () => void;
      theme?: "dark" | "light" | "auto";
    },
  ) => string;
  remove: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileGlobal;
    onScTurnstileLoaded?: () => void;
    scTurnstileReady?: boolean;
  }
}

let loading: Promise<void> | null = null;

function loadTurnstile(): Promise<void> {
  if (loading) return loading;
  loading = new Promise<void>((resolve) => {
    if (window.scTurnstileReady) {
      resolve();
      return;
    }
    window.onScTurnstileLoaded = () => {
      window.scTurnstileReady = true;
      resolve();
    };
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?onload=onScTurnstileLoaded&render=explicit";
    script.async = true;
    script.defer = true;
    document.head.appendChild(script);
  });
  return loading;
}

export function TurnstileBox({
  siteKey,
  onToken,
  expired,
}: {
  siteKey: string;
  onToken: (token: string) => void;
  expired?: () => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [failed, setFailed] = useState(false);
  const tokenRef = useRef<string>("");

  useEffect(() => {
    let widgetId: string | null = null;
    let cancelled = false;
    void loadTurnstile().then(() => {
      if (cancelled || !window.turnstile || !containerRef.current) return;
      widgetId = window.turnstile.render(containerRef.current, {
        sitekey: siteKey,
        callback: (token: string) => {
          tokenRef.current = token;
          onToken(token);
          setFailed(false);
        },
        "expired-callback": () => {
          tokenRef.current = "";
          expired?.();
        },
        "error-callback": () => setFailed(true),
        theme: "auto",
      });
    });
    return () => {
      cancelled = true;
      if (widgetId !== null && window.turnstile) {
        window.turnstile.remove(widgetId);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siteKey]);

  return (
    <div>
      <div ref={containerRef} style={{ minHeight: 64, display: "flex", justifyContent: "center" }} />
      {failed && (
        <p className="wait-status" style={{ margin: "6px 0 0" }}>
          The verification widget did not load. Refresh the page and try again.
        </p>
      )}
    </div>
  );
}
