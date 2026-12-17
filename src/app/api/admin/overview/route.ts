import { adminAuthMode, requireAdmin } from "@/lib/security/workos";
import { getContainer } from "@/lib/server/container";
import { getRuntime } from "@/lib/server/env";
import { handleRouteError, json } from "@/lib/server/http";

/**
 * Everything the moderation console renders: report snapshots, bans,
 * appeals, and an honest services panel showing what is actually wired up.
 */
export async function GET(request: Request): Promise<Response> {
  try {
    const session = requireAdmin(request);
    const runtime = getRuntime();
    const { durable } = getContainer();

    const [reports, bans, appeals] = await Promise.all([
      durable.listReports(),
      durable.listBans(),
      durable.listAppeals(),
    ]);

    return json(
      {
        status: "ok",
        admin: session.email,
        reports,
        bans,
        appeals,
        services: {
          authMode: adminAuthMode(),
          turnstile: runtime.turnstileSecret !== null,
          firebase: runtime.firebase !== null,
          neon: runtime.neonUrl !== null,
          d1: (globalThis as unknown as { __SC_D1?: unknown }).__SC_D1 !== undefined,
        },
      },
      200,
    );
  } catch (error) {
    return handleRouteError(error);
  }
}
