/**
 * Cloudflare Turnstile verification. Tokens are verified server-side before a
 * user is admitted to the matchmaking queue or allowed to submit an appeal.
 * A stalled verification is surfaced as an explicit retry, never a silent hang.
 */

import "server-only";
import { ApiError } from "../server/errors";
import { getRuntime } from "../server/env";

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export async function verifyTurnstile(token: string | undefined, request: Request): Promise<void> {
  const runtime = getRuntime();

  // Sandbox mode: Turnstile is unconfigured, admission proceeds. Production
  // deployments set TURNSTILE_SECRET_TOKEN, which makes verification mandatory.
  if (!runtime.turnstileSecret) return;

  if (!token || token.length < 10 || token.length > 4_096) {
    throw new ApiError(400, "Please complete the verification and try again.");
  }

  const ip =
    request.headers.get("cf-connecting-ip") ??
    (request.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() ??
    "";

  let outcome: { success: boolean } | null = null;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5_000);
    if (typeof timeout === "object" && "unref" in timeout) {
      (timeout as { unref: () => void }).unref();
    }
    const response = await fetch(VERIFY_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        secret: runtime.turnstileSecret,
        response: token,
        ...(ip ? { remoteip: ip } : {}),
      }),
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (!response.ok) throw new Error(`status ${response.status}`);
    outcome = (await response.json()) as { success: boolean };
  } catch {
    // Network stall: explicit, human-readable retry rather than a hang.
    throw new ApiError(503, "The verification service did not respond. Please try again.");
  }

  if (!outcome?.success) {
    throw new ApiError(400, "Verification did not pass. Please try again.");
  }
}
