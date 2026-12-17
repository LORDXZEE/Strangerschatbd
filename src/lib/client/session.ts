/**
 * Client-side session identity and reconnect persistence.
 *
 * sessionStorage is deliberately per-tab: two tabs behave as two strangers,
 * which also makes the full journey testable in a single browser.
 */

const SESSION_KEY = "sc_session";
const ROOM_KEY = "sc_room";
const BAN_KEY = "sc_ban";

export function getSessionId(): string {
  if (typeof window === "undefined") return "";
  let sessionId = window.sessionStorage.getItem(SESSION_KEY) ?? "";
  if (!/^[a-zA-Z0-9-]{8,64}$/.test(sessionId)) {
    sessionId = window.crypto.randomUUID();
    window.sessionStorage.setItem(SESSION_KEY, sessionId);
  }
  return sessionId;
}

export interface RoomContext {
  roomId: string;
  reconnectToken: string;
  partner: { label: string; sharedTags: string[]; region: string; language: string };
}

export function readRoomContext(): RoomContext | null {
  if (typeof window === "undefined") return null;
  const raw = window.sessionStorage.getItem(ROOM_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as RoomContext;
    if (
      typeof parsed.roomId === "string" &&
      typeof parsed.reconnectToken === "string" &&
      parsed.partner &&
      typeof parsed.partner.label === "string"
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveRoomContext(context: RoomContext): void {
  window.sessionStorage.setItem(ROOM_KEY, JSON.stringify(context));
}

export function clearRoomContext(): void {
  window.sessionStorage.removeItem(ROOM_KEY);
}

export function readBanNotice(): { banId: string; until: number | null } | null {
  if (typeof window === "undefined") return null;
  const raw = window.sessionStorage.getItem(BAN_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as { banId: string; until: number | null };
  } catch {
    return null;
  }
}

export function saveBanNotice(banId: string, until: number | null): void {
  window.sessionStorage.setItem(BAN_KEY, JSON.stringify({ banId, until }));
}

export function clearBanNotice(): void {
  window.sessionStorage.removeItem(BAN_KEY);
}

/** Preferences persist across reloads in the same tab; localStorage is fine. */
const PREFS_KEY = "sc_prefs";

export function readPrefs(): { tags: string[]; region: string; language: string } {
  if (typeof window === "undefined") return { tags: [], region: "worldwide", language: "any" };
  try {
    const parsed = JSON.parse(window.localStorage.getItem(PREFS_KEY) ?? "null") as {
      tags?: string[];
      region?: string;
      language?: string;
    } | null;
    return {
      tags: Array.isArray(parsed?.tags) ? parsed.tags.filter((tag) => typeof tag === "string") : [],
      region: parsed?.region === "bangladesh" ? "bangladesh" : "worldwide",
      language: parsed?.language === "bangla" || parsed?.language === "english" ? parsed.language : "any",
    };
  } catch {
    return { tags: [], region: "worldwide", language: "any" };
  }
}

export function savePrefs(prefs: { tags: string[]; region: string; language: string }): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
}
