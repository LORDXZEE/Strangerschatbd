import { joinQueue } from "@/lib/server/queue-service";
import { handleRouteError, json, readJson } from "@/lib/server/http";

/** Admits a visitor to the matchmaking queue (Turnstile verified when set). */
export async function POST(request: Request): Promise<Response> {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const result = await joinQueue(request, body);
    return json(result, 200);
  } catch (error) {
    return handleRouteError(error);
  }
}
