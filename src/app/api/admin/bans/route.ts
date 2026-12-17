import { requireAdmin } from "@/lib/security/workos";
import { getContainer } from "@/lib/server/container";
import { ApiError } from "@/lib/server/errors";
import { handleRouteError, json, readJson } from "@/lib/server/http";
import { newBanId } from "@/lib/server/ids";
import { clampText } from "@/lib/sanitize";

const ALLOWED_DURATIONS = [3_600_000, 86_400_000, 604_800_000, 2_592_000_000, null] as const;
const HASH_RE = /^[a-f0-9]{64}$/;

/**
 * Issues a ban against a salted identifier hash (never a raw identifier).
 * The hash comes from a report snapshot; the caller only chooses duration
 * and writes a reason.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    requireAdmin(request);
    const body = await readJson<{ identifierHash?: unknown; reason?: unknown; durationMs?: unknown }>(request);
    const identifierHash = typeof body.identifierHash === "string" ? body.identifierHash : "";
    if (!HASH_RE.test(identifierHash)) {
      throw new ApiError(400, "A valid identifier hash is required to issue a ban.");
    }
    const reason = clampText(body.reason, 200);
    if (reason.length < 4) throw new ApiError(400, "Write a short reason for the record.");

    const durationMs = body.durationMs === null ? null : Number(body.durationMs);
    if (!(ALLOWED_DURATIONS as readonly unknown[]).includes(durationMs)) {
      throw new ApiError(400, "Pick a valid ban duration.");
    }

    const { durable } = getContainer();
    const ban = await durable.insertBan(identifierHash, reason, newBanId(), durationMs, Date.now());
    return json({ status: "ok", ban }, 200);
  } catch (error) {
    return handleRouteError(error);
  }
}
