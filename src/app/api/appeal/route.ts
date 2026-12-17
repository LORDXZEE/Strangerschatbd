import { getContainer } from "@/lib/server/container";
import { ApiError } from "@/lib/server/errors";
import { handleRouteError, json, readJson } from "@/lib/server/http";
import { ipHash } from "@/lib/server/hash";
import { verifyTurnstile } from "@/lib/security/turnstile";
import { clampText } from "@/lib/sanitize";
import { LIMITS } from "@/lib/types";

const BAN_ID_RE = /^SC-[A-Z0-9]{4}-[A-Z0-9]{4}$/;

/**
 * Submits a ban appeal. Turnstile is verified whenever it is configured, and
 * every submission is rate limited per network origin and per Ban ID.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const body = await readJson<{
      banId?: unknown;
      note?: unknown;
      contact?: unknown;
      turnstileToken?: unknown;
    }>(request);

    const banId = typeof body.banId === "string" ? body.banId.trim().toUpperCase() : "";
    if (!BAN_ID_RE.test(banId)) {
      throw new ApiError(400, "Enter the Ban ID exactly as shown on your notice, for example SC-4KD7-2F9Q.");
    }
    const note = clampText(body.note, LIMITS.appealLength);
    if (note.length < 20) {
      throw new ApiError(400, "Please describe what happened in at least twenty characters so a moderator can review it.");
    }
    const contact = clampText(body.contact, 120);

    // Bot protection for appeal intake.
    await verifyTurnstile(typeof body.turnstileToken === "string" ? body.turnstileToken : undefined, request);

    const { ephemeral, durable } = getContainer();
    const ip = ipHash(request);
    const byIp = await ephemeral.hitRateLimit(`appeal-ip:${ip}`, 2, 3_600_000, Date.now());
    const byBan = await ephemeral.hitRateLimit(`appeal-ban:${banId}`, 3, 86_400_000, Date.now());
    if (!byIp || !byBan) {
      throw new ApiError(429, "Several appeals were already submitted for this network or Ban ID. Please wait before trying again.");
    }

    const ban = await durable.getBanByBanId(banId);
    if (!ban) throw new ApiError(404, "That Ban ID was not found. Check it against the notice shown when you were restricted.");

    await durable.insertAppeal({ banId, note, contact: contact.length > 0 ? contact : null, ipHash: ip });
    return json({ status: "received" }, 200);
  } catch (error) {
    return handleRouteError(error);
  }
}
