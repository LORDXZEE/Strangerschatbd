import { requireAdmin } from "@/lib/security/workos";
import { getContainer } from "@/lib/server/container";
import { ApiError } from "@/lib/server/errors";
import { handleRouteError, json, readJson } from "@/lib/server/http";

/**
 * Report detail: the bounded, already-masked snapshot plus the salted
 * partner hash a moderator needs to issue a ban. GET reads, PATCH resolves.
 */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    requireAdmin(request);
    const { id } = await context.params;
    const { durable } = getContainer();
    const report = await durable.getReport(id);
    if (!report) throw new ApiError(404, "That report is no longer available.");
    const messages = await durable.getReportMessages(id);
    return json(
      {
        status: "ok",
        report: {
          ...report,
          messages: messages.map((message) => ({
            who: message.authorHash === report.partnerHash ? "partner" : "reporter",
            text: message.text,
            sentAt: message.sentAt,
          })),
        },
      },
      200,
    );
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    requireAdmin(request);
    const { id } = await context.params;
    const body = await readJson<{ status?: unknown }>(request);
    const status = body.status;
    if (status !== "open" && status !== "reviewed" && status !== "dismissed") {
      throw new ApiError(400, "Pick a valid report status.");
    }
    const { durable } = getContainer();
    const report = await durable.getReport(id);
    if (!report) throw new ApiError(404, "That report is no longer available.");
    await durable.setReportStatus(id, status);
    return json({ status: "ok" }, 200);
  } catch (error) {
    return handleRouteError(error);
  }
}
