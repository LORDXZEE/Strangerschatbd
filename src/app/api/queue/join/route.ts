/**
 * POST /api/queue/join
 *
 * Order of operations:
 *   1. parse + validate payload
 *   2. resolve session (anonymous token / WorkOS)
 *   3. Turnstile (skipped when TURNSTILE_SECRET_TOKEN is unset)
 *   4. rate limit via D1 rate_windows
 *   5. active ban check in D1
 *   6. atomic match-or-enqueue in D1
 *
 * Returns 400 / 403 / 429 for client problems and 503 only on real
 * outages. Every unhandled error is logged with message/name/cause/stack.
 */

import { getContainer } from "@/lib/stores";
import { resolveSession } from "@/lib/auth/session";
import {
  fail,
  json,
  logError,
  readJson,
  route,
  verifyTurnstile,
  windowStart,
} from "@/lib/server/http";

export const runtime = "edge";
export const dynamic = "force-dynamic";

interface JoinPayload {
  tags?: unknown;
  region?: unknown;
  language?: unknown;
  turnstileToken?: unknown;
}

const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT = 10;

function asStringArray(value: unknown, max = 8): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean)
    .slice(0, max);
}

function asString(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim()
    ? value.trim().toLowerCase()
    : fallback;
}

export const POST = route("api/queue/join", async (request: Request) => {
  // env is injected by the Workers glue via globalThis.__SC_ENV;
  // We only need HASH_SALT for session resolution.
  const env = (globalThis as unknown as { __SC_ENV?: Record<string, unknown> })
    .__SC_ENV as any;

  const body = await readJson<JoinPayload>(request);
  if (!body || typeof body !== "object") {
    return fail(400, "invalid_body", "Request body must be JSON.");
  }

  const tags = asStringArray(body.tags);
  const region = asString(body.region, "worldwide");
  const language = asString(body.language, "any");

  const { session, setCookie } = await resolveSession(request, env);
  const headers: Record<string, string> = setCookie
    ? { "set-cookie": setCookie }
    : {};

  // --- Turnstile -------------------------------------------------
  const turnstile = await verifyTurnstile(
    typeof body.turnstileToken === "string" ? body.turnstileToken : undefined,
    env.TURNSTILE_SECRET_TOKEN,
    request.headers.get("cf-connecting-ip") ?? "0.0.0.0",
  );
  if (!turnstile.ok) {
    return fail(403, "turnstile_failed", "Verification failed. Please retry.", {
      reason: turnstile.reason,
    });
  }

  const container = getContainer();
  const now = Date.now();

  // --- Rate limit ------------------------------------------------
  const bucket = `join:${session.ipHash}`;
  const rate = await container.ephemeral.hitRateLimit(
    bucket,
    windowStart(now, RATE_WINDOW_MS),
    RATE_LIMIT,
    RATE_WINDOW_MS,
    now,
  );
  if (!rate.allowed) {
    return fail(429, "rate_limited", "Too many requests. Slow down.", {
      resetAt: rate.resetAt,
    });
  }

  // --- Ban check -------------------------------------------------
  const ban = await container.durable.findActiveBan(
    [session.sessionHash, session.ipHash],
    now,
  );
  if (ban) {
    return fail(403, "banned", "You are not allowed to join.", {
      banId: ban.banId,
      reason: ban.reason,
      expiresAt: ban.expiresAt,
    });
  }

  // --- Match or enqueue -----------------------------------------
  await container.ephemeral.pruneExpired(now);

  const preferences = { tags, region, language };
  const candidate = await container.ephemeral.findCandidate(
    session.sessionHash,
    now,
  );

  if (candidate) {
    const self = await container.ephemeral.enqueue({
      sessionHash: session.sessionHash,
      userId: session.userId,
      preferences,
      now,
    });

    const room = await container.ephemeral.pair(self, candidate, now);

    return json(
      {
        status: "matched",
        roomId: room.id,
        role: "partner",
        partner: { sessionHash: candidate.sessionHash },
        realtime: container.realtimeKind,
      },
      200,
      headers,
    );
  }

  const entry = await container.ephemeral.enqueue({
    sessionHash: session.sessionHash,
    userId: session.userId,
    preferences,
    now,
  });

  return json(
    {
      status: "waiting",
      entryId: entry.id,
      expiresAt: entry.expiresAt,
      pollAfterMs: 1500,
    },
    200,
    headers,
  );
});

export const GET = route("api/queue/join", async () =>
  fail(405, "method_not_allowed", "Use POST."),
);
