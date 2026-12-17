import {
  adminAuthMode,
  issueStateCookie,
  newState,
  workosAuthorizeUrl,
} from "@/lib/security/workos";
import { ApiError } from "@/lib/server/errors";
import { handleRouteError } from "@/lib/server/http";

/** Starts the WorkOS AuthKit sign-in flow for the moderation console. */
export async function GET(request: Request): Promise<Response> {
  try {
    if (adminAuthMode() !== "workos") {
      throw new ApiError(404, "WorkOS sign-in is not configured on this deployment.");
    }
    const url = new URL(request.url);
    const redirectUri = `${url.protocol}//${url.host}/api/admin/auth/callback`;
    const state = newState();
    return new Response(null, {
      status: 302,
      headers: {
        location: workosAuthorizeUrl(redirectUri, state),
        "set-cookie": issueStateCookie(state),
      },
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
