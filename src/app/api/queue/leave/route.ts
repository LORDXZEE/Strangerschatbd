import { leaveQueue } from "@/lib/server/queue-service";
import { handleRouteError, json, readJson } from "@/lib/server/http";

/** Withdraws from the queue without ever having entered a room. */
export async function POST(request: Request): Promise<Response> {
  try {
    const body = await readJson<{ sessionId?: unknown }>(request);
    await leaveQueue(body.sessionId);
    return json({ status: "ok" }, 200);
  } catch (error) {
    return handleRouteError(error);
  }
}
