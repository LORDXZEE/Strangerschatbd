/**
 * Production live-room store on Firebase Realtime Database via the REST API,
 * authenticated as the project's service account. Message writes ALWAYS flow
 * through this module (never straight from a browser), which is what makes
 * server-side sanitization, masking, and flood limits enforceable.
 *
 * Data shape under /rooms/{roomId}, kept minimal for bandwidth:
 *   meta       {createdAt, region, language, sharedTags}
 *   participants {sessionIdA: true, sessionIdB: true}
 *   messages  {msgId: {a: authorId, t: text, s: sentAt, r?: {i, e}}}
 *   typing    {sessionId: untilMs}
 *
 * Rooms are deleted the moment both participants leave or the grace window
 * expires; nothing here is durable or profile-shaped.
 */

import "server-only";
import type { ChatMessage } from "../types";
import type { RealtimeStore } from "./interfaces";

interface FirebaseConfig {
  projectId: string | null;
  clientEmail: string | null;
  privateKey: string | null;
  dbUrl: string;
}

const TOKEN_CACHE = globalThis as unknown as {
  __scFbToken?: { token: string; expiresAt: number };
  __scFbKey?: CryptoKey;
};

function b64urlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function encodeJsonPart(value: unknown): string {
  return b64urlEncode(new TextEncoder().encode(JSON.stringify(value)));
}

function pemToDer(pem: string): Uint8Array {
  const body = pem.replace(/-----BEGIN PRIVATE KEY-----/, "").replace(/-----END PRIVATE KEY-----/, "").replace(/\s+/g, "");
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function signingKey(privateKey: string): Promise<CryptoKey> {
  if (TOKEN_CACHE.__scFbKey) return TOKEN_CACHE.__scFbKey;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToDer(privateKey) as unknown as ArrayBuffer,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  TOKEN_CACHE.__scFbKey = key;
  return key;
}

async function signRs256(privateKey: string, input: string): Promise<string> {
  const key = await signingKey(privateKey);
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(input) as unknown as ArrayBuffer);
  return b64urlEncode(new Uint8Array(signature));
}

/** Service-account OAuth2 access token for the RTDB REST API. */
async function accessToken(config: FirebaseConfig): Promise<string> {
  const cached = TOKEN_CACHE.__scFbToken;
  if (cached && cached.expiresAt > Date.now() + 300_000) return cached.token;

  const now = Math.floor(Date.now() / 1000);
  const header = encodeJsonPart({ alg: "RS256", typ: "JWT" });
  const claims = encodeJsonPart({
    iss: config.clientEmail,
    scope: "https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  });
  const assertion = `${header}.${claims}.${await signRs256(config.privateKey!, `${header}.${claims}`)}`;

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  if (!response.ok) throw new Error("Firebase authentication failed.");
  const payload = (await response.json()) as { access_token: string; expires_in: number };
  TOKEN_CACHE.__scFbToken = { token: payload.access_token, expiresAt: Date.now() + payload.expires_in * 1000 };
  return payload.access_token;
}

interface WireMessage {
  a: string;
  t: string;
  s: number;
  r?: { i: string; e: string };
}

function toWire(message: ChatMessage): WireMessage {
  return {
    a: message.authorId,
    t: message.text,
    s: message.sentAt,
    ...(message.replyTo ? { r: { i: message.replyTo.id, e: message.replyTo.excerpt } } : {}),
  };
}

function fromWire(id: string, wire: WireMessage): ChatMessage {
  return {
    id,
    authorId: wire.a,
    text: wire.t,
    sentAt: wire.s,
    ...(wire.r ? { replyTo: { id: wire.r.i, excerpt: wire.r.e } } : {}),
  };
}

export class FirebaseAdminStore implements RealtimeStore {
  constructor(private config: FirebaseConfig) {}


  private base(): string {
    return this.config.dbUrl.replace(/\/$/, "");
  }

  private async request(path: string, method: "GET" | "PATCH" | "PUT" | "DELETE", body?: unknown): Promise<unknown> {
    const token = await accessToken(this.config);
    const response = await fetch(`${this.base()}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) throw new Error(`Firebase request failed with status ${response.status}`);
    if (method === "GET" || method === "PATCH" || method === "PUT") {
      const text = await response.text();
      return text.length > 0 ? (JSON.parse(text) as unknown) : null;
    }
    return null;
  }

  async createRoom(roomId: string, sessionIdA: string, sessionIdB: string): Promise<void> {
    await this.request(
      `/rooms/${roomId}.json`,
      "PUT",
      {
        meta: { createdAt: Date.now() },
        participants: { [sessionIdA]: true, [sessionIdB]: true },
      },
    );
  }

  async appendMessage(roomId: string, message: ChatMessage): Promise<void> {
    await this.request(`/rooms/${roomId}/messages/${message.id}.json`, "PATCH", toWire(message));
  }

  async recentMessages(roomId: string, limit: number): Promise<ChatMessage[]> {
    const data = (await this.request(
      `/rooms/${roomId}/messages.json?orderBy="s"&limitToLast=${limit}`,
      "GET",
    )) as Record<string, WireMessage> | null;
    if (!data) return [];
    return Object.entries(data)
      .map(([id, wire]) => fromWire(id, wire))
      .sort((a, b) => a.sentAt - b.sentAt);
  }

  async setTyping(roomId: string, sessionId: string, until: number): Promise<void> {
    await this.request(`/rooms/${roomId}/typing/${sessionId}.json`, "PATCH", until);
  }

  async clearTyping(roomId: string, sessionId: string): Promise<void> {
    await this.request(`/rooms/${roomId}/typing/${sessionId}.json`, "DELETE");
  }

  async readTyping(roomId: string, excludeSessionId: string, now: number): Promise<number | null> {
    const data = (await this.request(`/rooms/${roomId}/typing.json`, "GET")) as Record<string, number> | null;
    if (!data) return null;
    for (const [sessionId, until] of Object.entries(data)) {
      if (sessionId !== excludeSessionId && until > now) return until;
    }
    return null;
  }

  async deleteRoom(roomId: string): Promise<void> {
    await this.request(`/rooms/${roomId}.json`, "DELETE");
  }

  async setPresence(roomId: string, sessionId: string, online: boolean): Promise<void> {
    await this.request(`/rooms/${roomId}/presence/${sessionId}.json`, "PATCH", online);
  }

  async setRoomFlags(roomId: string, state: "live" | "grace" | "closed", graceUntil: number | null): Promise<void> {
    await this.request(`/rooms/${roomId}/meta/state.json`, "PATCH", { state, graceUntil });
  }

  /**
   * Mints a short-lived Firebase custom token bound to this session uid. The
   * room client exchanges it for an ID token; rules then verify
   * auth.uid against the room's participant list.
   */
  async mintCustomToken(uid: string, roomId: string): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    const header = encodeJsonPart({ alg: "RS256", typ: "JWT" });
    const claims = encodeJsonPart({
      iss: this.config.clientEmail,
      sub: this.config.clientEmail,
      aud: "https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit",
      iat: now,
      exp: now + 3600,
      uid,
      claims: { roomId },
    });
    const input = `${header}.${claims}`;
    return `${input}.${await signRs256(this.config.privateKey!, input)}`;
  }

  /**
   * Streams room events from the RTDB REST streaming API so the SSE
   * transport can fan out across worker isolates. Normalizes wire payloads
   * into RoomEvents and filters the viewer's own typing signal.
   */
  async *streamRoom(roomId: string, viewerSessionId: string): AsyncIterable<import("../types").RoomEvent> {
    const token = await accessToken(this.config);
    const response = await fetch(`${this.base()}/rooms/${roomId}.json`, {
      headers: {
        accept: "text/event-stream",
        authorization: `Bearer ${token}`,
      },
    });
    if (!response.ok || !response.body) {
      throw new Error("Firebase stream could not be opened.");
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      let boundary: number;
      while ((boundary = buffer.indexOf("\n\n")) !== -1) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const event = this.parseStreamBlock(block, viewerSessionId);
        if (event) yield event;
      }
    }
  }

  private parseStreamBlock(
    block: string,
    viewerSessionId: string,
  ): import("../types").RoomEvent | null {
    let eventName = "";
    let dataLine = "";
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) eventName = line.slice(6).trim();
      if (line.startsWith("data:")) dataLine = line.slice(5).trim();
    }
    if (eventName === "auth_revoked" || eventName === "cancel") return null;
    if (!dataLine) return null;

    let parsed: { path?: string; data?: unknown };
    try {
      parsed = JSON.parse(dataLine) as { path?: string; data?: unknown };
    } catch {
      return null;
    }
    const path = parsed.path ?? "";
    const data = parsed.data;

    // Full-tree initial put: typing state only; the snapshot was already sent.
    if (path === "/") {
      if (data === null) return { type: "closed", reason: "grace-expired" };
      return null;
    }
    if (path.startsWith("/messages/")) {
      if (data === null) return null;
      const id = path.slice("/messages/".length);
      return { type: "message", message: fromWire(id, data as WireMessage) };
    }
    if (path.startsWith("/typing/")) {
      const sessionId = path.slice("/typing/".length);
      if (sessionId === viewerSessionId) return null;
      const until = typeof data === "number" ? data : 0;
      return { type: "typing", fromPartner: true, until };
    }
    if (path.startsWith("/presence/")) {
      const sessionId = path.slice("/presence/".length);
      if (sessionId === viewerSessionId) return null;
      return { type: "presence", partnerOnline: data === true };
    }
    if (path.startsWith("/meta")) {
      const meta = data as { state?: string; graceUntil?: number | null } | null;
      if (meta && meta.state === "grace") {
        return { type: "grace", graceUntil: meta.graceUntil ?? null };
      }
      if (meta && meta.state === "closed") {
        return { type: "closed", reason: "grace-expired" };
      }
      return null;
    }
    return null;
  }
}

export function createFirebaseAdminStore(config: {
  projectId: string;
  clientEmail: string;
  privateKey: string;
  dbUrl: string;
}): FirebaseAdminStore {
  return new FirebaseAdminStore(config);
}
