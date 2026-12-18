/**
 * HTTP helpers for the API routes: typed JSON handling and plain-English
 * errors. No stack trace or internal detail ever reaches the client.
 */

import "server-only";
import { ApiError } from "./errors";

export { ApiError };

export function json(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...extraHeaders,
    },
  });
}

/** Reads and validates a JSON body with a hard size cap. */
export async function readJson<T>(request: Request): Promise<T> {
  const raw = await request.text();
  if (raw.length > 8_192) {
    throw new ApiError(400, "That request was too large.");
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new ApiError(400, "That request could not be read.");
  }
}

export function handleRouteError(error: unknown): Response {
  if (error instanceof ApiError) {
    return json({ status: "error", error: error.message }, error.status);
  }
  console.error("[api] unhandled error:", error instanceof Error ? error.message : String(error), error instanceof Error ? error.stack : undefined);
  return json(
    { status: "error", error: "Something went wrong on our side. Please try again." },
    503,
  );
}
