/**
 * Firebase Realtime Database store — live messages and typing state.
 *
 * Uses the RTDB REST API with a service-account JWT (RS256) minted via
 * Web Crypto. No firebase-admin, no Node APIs, works in workerd.
 *
 * When Firebase env vars are absent the container falls back to a D1
 * realtime store (see d1-realtime.ts) — never to node:sqlite.
 */

export interface LiveMessage {
  id: string;
  roomId: string;
  senderHash: string;
  body: string;
  createdAt: number;
}

export interface FirebaseConfig {
  projectId: string;
  clientEmail: string;
  privateKey: string;
  dbUrl: string;
}

const TOKEN_TTL_SECONDS = 3600;

function base64UrlEncode(bytes: Uint8Array | string): string {
  const raw =
    typeof bytes === "string"
      ? bytes
      : String.fromCharCode(...bytes);
  return btoa(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function pemToPkcs8(pem: string): ArrayBuffer {
  const normalized = pem.replace(/\\n/g, "\n");
  const body = normalized
    .replace(/-----BEGIN PRIVATE KEY-----/, "")
    .replace(/-----END PRIVATE KEY-----/, "")
    .replace(/\s+/g, "");
  const binary = atob(body);
  const buffer = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) buffer[i] = binary.charCodeAt(i);
  return buffer.buffer;
}

export class FirebaseRealtimeStore {
  private tokenCache: { token: string; expiresAt: number } | null = null;

  constructor(private config: FirebaseConfig) {}

  static isConfigured(env: Record<string, unknown>): boolean {
    return Boolean(
      env.FIREBASE_PROJECT_ID &&
        env.FIREBASE_CLIENT_EMAIL &&
        env.FIREBASE_PRIVATE_KEY &&
        env.FIREBASE_DB_URL,
    );
  }

  private get baseUrl(): string {
    return this.config.dbUrl.replace(/\/+$/, "");
  }

  private async getAccessToken(): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    if (this.tokenCache && this.tokenCache.expiresAt > now + 60) {
      return this.tokenCache.token;
    }

    const header = base64UrlEncode(
      JSON.stringify({ alg: "RS256", typ: "JWT" }),
    );
    const claims = base64UrlEncode(
      JSON.stringify({
        iss: this.config.clientEmail,
        scope: "https://www.googleapis.com/auth/firebase.database",
        aud: "https://oauth2.googleapis.com/token",
        iat: now,
        exp: now + TOKEN_TTL_SECONDS,
      }),
    );
    const unsigned = `${header}.${claims}`;

    const key = await crypto.subtle.importKey(
      "pkcs8",
      pemToPkcs8(this.config.privateKey),
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const signature = await crypto.subtle.sign(
      "RSASSA-PKCS1-v1_5",
      key,
      new TextEncoder().encode(unsigned),
    );
    const jwt = `${unsigned}.${base64UrlEncode(new Uint8Array(signature))}`;

    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: jwt,
      }),
    });

    if (!res.ok) {
      const detail = await res.text();
      throw new Error(
        `Firebase token exchange failed (${res.status}): ${detail.slice(0, 300)}`,
      );
    }

    const json = (await res.json()) as {
      access_token: string;
      expires_in: number;
    };
    this.tokenCache = {
      token: json.access_token,
      expiresAt: now + (json.expires_in ?? TOKEN_TTL_SECONDS),
    };
    return json.access_token;
  }

  private async request(
    path: string,
    init: RequestInit = {},
  ): Promise<unknown> {
    const token = await this.getAccessToken();
    const res = await fetch(`${this.baseUrl}/${path}.json`, {
      ...init,
      headers: {
        ...(init.headers ?? {}),
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
    });
    if (!res.ok) {
      const detail = await res.text();
      throw new Error(
        `Firebase ${init.method ?? "GET"} ${path} failed (${res.status}): ${detail.slice(0, 300)}`,
      );
    }
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  async appendMessage(message: LiveMessage): Promise<void> {
    await this.request(`rooms/${message.roomId}/messages/${message.id}`, {
      method: "PUT",
      body: JSON.stringify({
        senderHash: message.senderHash,
        body: message.body,
        createdAt: message.createdAt,
      }),
    });
  }

  async listMessages(roomId: string, limit = 200): Promise<LiveMessage[]> {
    const data = (await this.request(
      `rooms/${roomId}/messages`,
    )) as Record<string, any> | null;
    if (!data) return [];
    return Object.entries(data)
      .map(([id, value]) => ({
        id,
        roomId,
        senderHash: String(value.senderHash ?? ""),
        body: String(value.body ?? ""),
        createdAt: Number(value.createdAt ?? 0),
      }))
      .sort((a, b) => a.createdAt - b.createdAt)
      .slice(-limit);
  }

  async setTyping(
    roomId: string,
    sessionHash: string,
    isTyping: boolean,
    now: number,
  ): Promise<void> {
    await this.request(`rooms/${roomId}/typing/${sessionHash}`, {
      method: "PUT",
      body: JSON.stringify({ isTyping, updatedAt: now }),
    });
  }

  async getTyping(
    roomId: string,
  ): Promise<Record<string, { isTyping: boolean; updatedAt: number }>> {
    const data = (await this.request(
      `rooms/${roomId}/typing`,
    )) as Record<string, any> | null;
    if (!data) return {};
    const out: Record<string, { isTyping: boolean; updatedAt: number }> = {};
    for (const [hash, value] of Object.entries(data)) {
      out[hash] = {
        isTyping: Boolean(value?.isTyping),
        updatedAt: Number(value?.updatedAt ?? 0),
      };
    }
    return out;
  }

  async clearRoom(roomId: string): Promise<void> {
    await this.request(`rooms/${roomId}`, { method: "DELETE" });
  }
}
