import { handleRouteError, json } from "@/lib/server/http";

/** Clears the moderation console session. */
export async function POST(): Promise<Response> {
  try {
    return json(
      { status: "ok" },
      200,
      {
        "set-cookie":
          "sc_admin=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT",
      },
    );
  } catch (error) {
    return handleRouteError(error);
  }
}
