"use client";

import { dismissToast, useToasts } from "@/lib/client/toast-store";

/**
 * The toast stack: newest at the bottom, older ones pushed up, dismissed
 * toasts collapse out. One host is mounted in the shell.
 */
export function ToastHost() {
  const toasts = useToasts();
  if (toasts.length === 0) return null;
  return (
    <div className="toast-host" role="status" aria-live="polite">
      {toasts.map((toast) => (
        <div className="toast" key={toast.id} data-tone={toast.tone} data-enter="true">
          <span className="lead">{toast.tone === "error" ? "Heads up" : "Notice"}</span>
          <span style={{ flex: 1 }}>{toast.message}</span>
          <button
            type="button"
            className="dismiss"
            aria-label="Dismiss this notice"
            onClick={() => dismissToast(toast.id)}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
