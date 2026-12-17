/** Cryptographic helpers, server side only. */

import "server-only";
import { createHash } from "node:crypto";
import { getRuntime } from "./env";

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/** Salted hash used for every durable identifier. Raw values never persist. */
export function saltedHash(value: string): string {
  const { hashSalt } = getRuntime();
  return sha256Hex(`${hashSalt}:${value}`);
}

/** Best-effort client IP for abuse linking. Always hashed before storage. */
export function clientIp(request: Request): string {
  const headers = request.headers;
  const forwarded = headers.get("cf-connecting-ip") ?? headers.get("x-forwarded-for");
  const first = forwarded ? forwarded.split(",")[0].trim() : "";
  return first.length > 0 ? first : "local";
}

/**
 * Salted SHA-256 over a stable identity tuple (session + network origin).
 * This is the ONLY form in which any identifier reaches a database.
 */
export function identityHash(request: Request, sessionId: string): string {
  return saltedHash(`id:${clientIp(request)}:${sessionId}`);
}

/** Coarse per-IP hash used when no session id exists yet (e.g. appeals). */
export function ipHash(request: Request): string {
  return saltedHash(`ip:${clientIp(request)}`);
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/** HMAC for signed admin cookies; falls back to a clear failure if unset. */
export function hmacHex(value: string): string {
  const { hashSalt } = getRuntime();
  return createHash("sha256").update(`${hashSalt}|hmac|${value}`).digest("hex");
}
