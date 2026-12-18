/**
 * HTTP helpers for API routes.
 *
 * Every unhandled error is logged with message, name, cause and stack so
 * nothing is swallowed — the previous `err.stack`-only logging is what
 * made the Neon auth failure invisible for hours.
 */

export interface ApiError {
  status: number;
  error: string;
  code: string;
  details?: unknown;
}

export function json(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    },
  });
}

export function fail(
  status: number,
  code: string,
  error: string,
  details?: unknown,
): Response {
  const payload: ApiError = { status, code, error };
  if (details !== undefined) payload.details = details;
  return json(payload, status);
}

export function logError(scope: string, err: unknown): void {
  const e = err as Error & { cause?: unknown };
  console.error(
    JSON.stringify({
      scope,
      name: e?.name ?? "Error",
      message: e?.message ?? String(err),
      cause: e?.cause ? String(e.cause) : null,
      stack: e?.stack ?? null,
    }),
  );
}

/**
 * Wrap a route handler: catches everything, logs it properly, and turns
 * it into a structured 503 rather than a bare "something went wrong".
 */
export function route(
  scope: string,
  handler: (request: Request) => Promise<Response>,
): (request: Request) => Promise<Response> {
  return async (request: Request) => {
    try {
      return await handler(request);
    } catch (err) {
      logError(scope, err);
      return fail(
        503,
        "internal_error",
        "Something went wrong on our side. Please try again.",
      );
    }
  };
}

export async function readJson<T>(request: Request): Promise<T | null> {
  try {
    const text = await request.text();
    if (!text) return null;
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

/* ---------------------------- Turnstile --------------------------- */

export async function verifyTurnstile(
  token: string | undefined,
  secret: string | undefined,
  remoteIp: string,
): Promise<{ ok: boolean; reason?: string }> {
  // Turnstile is opt-in: with no secret configured the check is skipped.
  if (!secret) return { ok: true };
  if (!token) return { ok: false, reason: "missing_token" };

  const form = new URLSearchParams({
    secret,
    response: token,
    remoteip: remoteIp,
  });

  const res = await fetch(
    "https://challenges.cloudflare.com/turnstile/v0/siteverify",
    { method: "POST", body: form },
  );

  if (!res.ok) return { ok: false, reason: `siteverify_${res.status}` };
  const data = (await res.json()) as { success?: boolean };
  return data.success ? { ok: true } : { ok: false, reason: "failed" };
}

/* --------------------------- Rate limits -------------------------- */

export function windowStart(now: number, windowMs: number): number {
  return Math.floor(now / windowMs) * windowMs;
}
