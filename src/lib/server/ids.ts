/** Identifier generation. Opaque, unguessable, and readable where human-facing. */

import "server-only";
import { randomBytes } from "node:crypto";

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

function crockford(length: number): string {
  const bytes = randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += CROCKFORD[bytes[i] % CROCKFORD.length];
  }
  return out;
}

export function newRoomId(): string {
  return `R${crockford(20).toLowerCase()}`;
}

export function newSessionToken(): string {
  return randomBytes(24).toString("hex");
}

export function newMessageId(): string {
  return `m${randomBytes(8).toString("hex")}`;
}

/** Human-facing report reference, e.g. RP-4KD7-2F9Q. */
export function newReportRef(): string {
  return `RP-${crockford(4)}-${crockford(4)}`;
}

/** Human-facing Ban ID, e.g. SC-7HH2-K9XM. */
export function newBanId(): string {
  return `SC-${crockford(4)}-${crockford(4)}`;
}

export function newUuid(): string {
  return randomBytes(16).toString("hex").replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, "$1-$2-$3-$4-$5");
}
