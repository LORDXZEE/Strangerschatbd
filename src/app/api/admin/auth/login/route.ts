import { adminAuthMode, checkDevPasscode, issueAdminCookie } from "@/lib/security/workos";
import { getContainer } from "@/lib/server/container";
import { ApiError } from "@/lib/server/errors";
import { handleRouteError, json, readJson } from "@/lib/server/http";
import { ipHash } from "@/lib/server/hash";

/**
 * Development gate for the moderation console, active only when
 * ADMIN_DEV_PASSCODE is set and WorkOS is not configured. Production uses
 * WorkOS AuthKit through /api/admin/auth/start.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    if (adminAuthMode() !== "dev-passcode") {
      throw new ApiError(404, "Development sign-in is not available. Use WorkOS.");
    }
    const body = await readJson<{ passcode?: unknown }>(request);
    const passcode = typeof body.passcode === "string" ? body.passcode : "";

    const { ephemeral } = getContainer();
    const ip = ipHash(request);
    const allowed = await ephemeral.hitRateLimit(`admin-login:${ip}`, 10, 3_600_000, Date.now());
    if (!allowed) throw new ApiError(429, "Too many sign-in attempts. Please wait and try again.");

    if (!checkDevPasscode(passcode)) {
      throw new ApiError(401, "That passcode is not correct.");
    }
    return json({ status: "ok" }, 200, { "set-cookie": issueAdminCookie("dev-admin@localhost") });
  } catch (error) {
    return handleRouteError(error);
  }
}
