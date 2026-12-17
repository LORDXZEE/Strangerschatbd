import { startPractice } from "@/lib/server/queue-service";
import { handleRouteError, json, readJson } from "@/lib/server/http";

/** Opens a clearly labeled practice room with the scripted partner. */
export async function POST(request: Request): Promise<Response> {
  try {
    const body = await readJson<{ sessionId?: unknown; region?: unknown; language?: unknown }>(request);
    const result = await startPractice(request, body);
    return json(result, 200);
  } catch (error) {
    return handleRouteError(error);
  }
}
