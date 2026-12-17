import { requireAdmin } from "@/lib/security/workos";
import { getContainer } from "@/lib/server/container";
import { ApiError } from "@/lib/server/errors";
import { handleRouteError, json, readJson } from "@/lib/server/http";

/** Resolves an appeal: received, upheld, or lifted. */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    requireAdmin(request);
    const { id } = await context.params;
    const body = await readJson<{ status?: unknown }>(request);
    const status = body.status;
    if (status !== "received" && status !== "upheld" && status !== "lifted") {
      throw new ApiError(400, "Pick a valid appeal status.");
    }
    const { durable } = getContainer();
    const appeals = await durable.listAppeals();
    if (!appeals.some((appeal) => appeal.id === id)) {
      throw new ApiError(404, "That appeal was not found.");
    }
    await durable.setAppealStatus(id, status);
    return json({ status: "ok" }, 200);
  } catch (error) {
    return handleRouteError(error);
  }
}
