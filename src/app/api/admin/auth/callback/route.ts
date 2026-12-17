import { exchangeWorkOsCode, issueAdminCookie, readStateCookie } from "@/lib/security/workos";
import { getRuntime } from "@/lib/server/env";
import { handleRouteError } from "@/lib/server/http";

/** WorkOS AuthKit callback: exchanges the code and issues the admin cookie. */
export async function GET(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url);
    const code = url.searchParams.get("code") ?? "";
    const state = url.searchParams.get("state") ?? "";
    const cookieState = readStateCookie(request);

    if (!code || !state || !cookieState || state !== cookieState) {
      return Response.redirect(`${url.protocol}//${url.host}/admin?error=sign-in`, 302);
    }

    const redirectUri = `${url.protocol}//${url.host}/api/admin/auth/callback`;
    const user = await exchangeWorkOsCode(code, redirectUri);

    const runtime = getRuntime();
    if (runtime.workos.allowedEmails.length > 0 && !runtime.workos.allowedEmails.includes(user.email)) {
      return Response.redirect(`${url.protocol}//${url.host}/admin?error=not-authorized`, 302);
    }

    return new Response(null, {
      status: 302,
      headers: {
        location: `${url.protocol}//${url.host}/admin`,
        "set-cookie": issueAdminCookie(user.email),
      },
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
