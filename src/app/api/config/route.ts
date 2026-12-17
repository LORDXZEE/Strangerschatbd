import { getRuntime } from "@/lib/server/env";
import { handleRouteError, json } from "@/lib/server/http";

/**
 * Public runtime facts the client needs to render honestly: whether the
 * Turnstile widget should appear and whether practice rooms are offered.
 * No secrets are exposed.
 */
export async function GET(): Promise<Response> {
  try {
    const runtime = getRuntime();
    return json(
      {
        status: "ok",
        turnstileSiteKey: runtime.turnstileSiteKey,
        demoPartner: runtime.demoPartner,
      },
      200,
    );
  } catch (error) {
    return handleRouteError(error);
  }
}
