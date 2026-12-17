import { pollQueue } from "@/lib/server/queue-service";
import { handleRouteError, json, readJson } from "@/lib/server/http";

/** Queue status poll; also refreshes the waiting entry's liveness. */
export async function POST(request: Request): Promise<Response> {
  try {
    const body = await readJson<{ sessionId?: unknown }>(request);
    const result = await pollQueue(body.sessionId);
    return json(result, 200);
  } catch (error) {
    return handleRouteError(error);
  }
}
