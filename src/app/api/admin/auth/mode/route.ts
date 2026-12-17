import { adminAuthMode } from "@/lib/security/workos";
import { handleRouteError, json } from "@/lib/server/http";

/** Tells the console which sign-in path is available. */
export async function GET(): Promise<Response> {
  try {
    return json({ status: "ok", mode: adminAuthMode() }, 200);
  } catch (error) {
    return handleRouteError(error);
  }
}
