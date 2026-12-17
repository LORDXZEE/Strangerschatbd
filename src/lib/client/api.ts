/**
 * Typed API client. Every call surfaces plain-English errors from the server
 * verbatim; network failures get their own calm retry message.
 */

export class ApiClientError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      cache: "no-store",
      ...init,
      headers: {
        "content-type": "application/json",
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    throw new ApiClientError("The network request did not complete. Check your connection and try again.", 0);
  }

  let payload: Record<string, unknown> = {};
  try {
    payload = (await response.json()) as Record<string, unknown>;
  } catch {
    payload = {};
  }

  if (!response.ok || payload.status === "error") {
    const message =
      typeof payload.error === "string" && payload.error.length > 0
        ? payload.error
        : "Something did not go through. Please try again.";
    throw new ApiClientError(message, response.status);
  }
  return payload as T;
}

function post<T>(path: string, body?: unknown): Promise<T> {
  return request<T>(path, { method: "POST", body: JSON.stringify(body ?? {}) });
}

export const api = {
  config: () => request<{ turnstileSiteKey: string | null; demoPartner: boolean }>("/api/config"),

  join: (input: {
    sessionId: string;
    tags: string[];
    region: string;
    language: string;
    turnstileToken?: string;
  }) =>
    post<
      | { status: "queued"; sessionId: string }
      | { status: "matched"; roomId: string; reconnectToken: string; partner: { label: string; sharedTags: string[]; region: string; language: string } }
      | { status: "banned"; banId: string; until: number | null }
    >("/api/queue/join", input),

  poll: (sessionId: string) =>
    post<
      | { status: "waiting"; waitedMs: number; widened: boolean }
      | { status: "matched"; roomId: string; reconnectToken: string; partner: { label: string; sharedTags: string[]; region: string; language: string } }
      | { status: "gone" }
      | { status: "banned"; banId: string }
    >("/api/queue/poll", { sessionId }),

  leaveQueue: (sessionId: string) => post<{ status: "ok" }>("/api/queue/leave", { sessionId }),

  practice: (input: { sessionId: string; region: string; language: string }) =>
    post<
      | { status: "matched"; roomId: string; reconnectToken: string; partner: { label: string; sharedTags: string[]; region: string; language: string } }
      | { status: "banned"; banId: string; until: number | null }
    >("/api/queue/practice", input),

  rejoin: (roomId: string, reconnectToken: string) =>
    post<
      | { status: "ok"; snapshot: unknown }
      | { status: "gone" }
    >("/api/room/rejoin", { roomId, reconnectToken }),

  sendMessage: (roomId: string, reconnectToken: string, text: string, replyTo?: { id: string }) =>
    post<{ status: "ok"; message: { id: string; authorId: string; text: string; replyTo?: { id: string; excerpt: string }; sentAt: number } }>(
      "/api/room/messages",
      { roomId, reconnectToken, text, ...(replyTo ? { replyTo: replyTo.id } : {}) },
    ),

  sendTyping: (roomId: string, reconnectToken: string, isTyping: boolean) =>
    post<{ status: "ok" }>("/api/room/typing", { roomId, reconnectToken, isTyping }),

  leaveRoom: (roomId: string, reconnectToken: string, reason: "skip" | "left" | "report") =>
    post<{ status: "ok" }>("/api/room/leave", { roomId, reconnectToken, reason }),

  report: (roomId: string, reconnectToken: string, reason: string, note: string) =>
    post<{ status: "ok"; reportRef: string }>("/api/report", { roomId, reconnectToken, reason, note }),

  appeal: (input: { banId: string; note: string; contact?: string; turnstileToken?: string }) =>
    post<{ status: "received" }>("/api/appeal", input),
};
