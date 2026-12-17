import { requireAdmin } from "@/lib/security/workos";
import { getContainer } from "@/lib/server/container";
import { ApiError } from "@/lib/server/errors";
import { handleRouteError, json } from "@/lib/server/http";

/** Revokes a ban so the affected session can join again. */
export async function PATCH(request: Request, context: { params: Promise<{ banId: string }> }): Promise<Response> {
  try {
    requireAdmin(request);
    const { banId } = await context.params;
    const { durable } = getContainer();
    const ban = await durable.getBanByBanId(banId);
    if (!ban) throw new ApiError(404, "That ban was not found.");
    await durable.revokeBan(banId, Date.now());
    return json({ status: "ok" }, 200);
  } catch (error) {
    return handleRouteError(error);
  }
}
