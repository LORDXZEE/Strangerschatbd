# Strangers.chat — Architecture

Privacy-first, zero-signup, one-on-one anonymous stranger chat. This document
is the map of the codebase: module boundaries, data flows, state machines,
and the invariants that keep the system safe and maintainable.

## Stack

| Concern | Production | Sandbox preview (this repo, zero credentials) |
| --- | --- | --- |
| Frontend + edge API | Cloudflare Workers / Pages (Next.js via OpenNext) | Next.js dev server |
| Ephemeral state (queue, rooms, rate limits) | Cloudflare D1 | `node:sqlite` twin with identical SQL (`db/state.db`) |
| Live rooms (messages, typing, presence) | Firebase Realtime Database via Admin REST | `node:sqlite` + in-memory event bus, SSE |
| Durable moderation (reports, bans, appeals) | Neon Postgres (`@neondatabase/serverless` HTTP) | `node:sqlite` twin with identical SQL (`db/moderation.db`) |
| Bot protection | Cloudflare Turnstile, verified server-side | passes through, unconfigured |
| Admin auth | WorkOS AuthKit + allowlist | `ADMIN_DEV_PASSCODE` dev gate, clearly labeled |

The composition root `src/lib/server/container.ts` selects adapters from
environment bindings alone. Every consumer (routes, matching engine, room
lifecycle) only ever sees the interfaces in `src/lib/stores/interfaces.ts`.

## Module boundaries

```
src/
  lib/
    types.ts                 domain types, whitelists, limits (pure)
    sanitize.ts              validation + masking engine (pure, client AND server)
    client/
      api.ts                 typed fetch client, plain-English errors
      session.ts             sessionStorage identity + reconnect persistence
      realtime.ts            SseRealtimeClient (RealtimeClient interface)
      toast-store.ts         toast stack state
    server/
      env.ts                 runtime config + secret access (server-only)
      errors.ts http.ts      typed errors, JSON helpers, error mapping
      ids.ts hash.ts         id minting, salted SHA-256, timing-safe compare
      bus.ts                 in-memory room event bus + grace timers
      container.ts           composition root (adapter selection)
      queue-service.ts       matchmaking orchestration (join/poll/leave/practice)
      room-service.ts        room lifecycle (create, snapshot, message, grace, purge)
      scripted-partner.ts    clearly labeled practice partner
    stores/
      interfaces.ts          EphemeralStore / RealtimeStore / DurableStore
      sqlite-ephemeral.ts    sandbox D1 twin          sqlite-durable.ts  sandbox Neon twin
      d1.ts                  production D1 adapter    neon.ts            production Neon adapter
      firebase-admin.ts      production RTDB REST (writes, reads, custom tokens, stream)
    security/
      turnstile.ts           siteverify with explicit retry on stalls
      workos.ts              AuthKit flow, allowlist, signed admin cookie
  app/
    page.tsx                 the experience state machine
    room stream/report/...   API routes (thin wrappers over services)
    appeal|help|rules|...    policy and safety pages
    admin/page.tsx           moderation console
```

## Client state machine

```
idle → joining → queued →(poll)→ matched →(connect SSE)→ room(live)
                     ↑                                   │
                     └────── skip: leave + rejoin ────────┤
room → ended(partner-left | grace-expired | reported)    │
any join → banned(banId, until)                         │
reload in-room → rejoin(token) → snapshot → room(live)   │
                       (after grace expiry → gone)       │
```

Identity lives in `sessionStorage` (per-tab: two tabs are two strangers).
`sc_room` holds the roomId + one-time reconnect token so a reload inside the
45-second grace window restores the room without duplicating messages.

## Matchmaking invariants (race-safe)

1. Join runs Turnstile verification (when configured), a per-identity rate
   limit, a ban check against both the identity hash and the IP-level hash,
   then an opportunistic sweep of stale entries.
2. Candidate selection is strict-first (shared tag + compatible region and
   language), then broad — but a tagged entry only becomes broadly claimable
   after it has waited past the six-second widen window, exactly as the
   waiting screen tells the user.
3. The claim is a single conditional SQL UPDATE
   (`SET status='matched', matched_room=? WHERE session_id=? AND status='waiting'`).
   SQLite evaluates it atomically: exactly one claimer wins, losers retry up
   to three times, then enqueue themselves. Double-matches and orphans are
   structurally impossible.
4. `createRoom` uses the exact room id written into the claim row — the
   invariant the smoke suite verifies first.

## Live room data flow

- Writes: every message POSTs to `/api/room/messages`; sanitization,
  masking, and the flood limit run server-side before the write. No browser
  ever holds Firebase write credentials.
- Delivery: sandbox SSE (`/api/room/stream`, same origin, token-authorized);
  production pipes the Firebase REST stream through that same SSE endpoint
  so fan-out works across worker isolates.
- Presence: the SSE connection *is* presence. A drop starts the grace window
  (state `grace`, banner with odometer countdown on the other side); a return
  cancels it and restores `live`; expiry purges the room everywhere.
- Typing: debounced client-side (1.5s floor), best-effort server-side, with
  `until` timestamps so stale indicators self-clear.

## Moderation flow

report → bounded snapshot (≤ 40 already-masked messages, both authors as
salted hashes) → Neon → reporter moved away, room purged, report reference
returned. Admin (WorkOS-authenticated, allowlisted) reviews the snapshot, can
restrict the partner's identity hash with a duration, and handles appeals.
Bans check identity and IP hashes on every join. Zero raw identifiers are
stored anywhere; rotating `HASH_SALT` invalidates them all.

## Deliberate trade-offs

- **Messages through the Worker rather than direct client writes to
  Firebase.** This costs one edge round trip (~100–200 ms) and buys
  enforceable masking, flood limits, and zero privileged credentials in the
  browser. For anonymous chat with abuse exposure, enforcement wins.
- **Queue status by polling (1.7 s) instead of Firebase listeners.** A
  waiting user costs a few cheap D1 reads per minute; Firebase stays
  dedicated to live rooms, which keeps rules, tokens, and data lifetime
  simple.
- **Server-mediated presence instead of the client `onDisconnect()` API.**
  SSE liveness provides the same auto-cleanup guarantee without shipping the
  Firebase SDK in the initial bundle; rooms purge after the grace window no
  matter how a client vanishes.
- **The scripted practice partner is always labeled.** It exists so the whole
  journey is reviewable solo, and it deliberately demonstrates masking by
  sending contact-shaped text the engine then hides.

## Failure modes

Every adapter method returns typed results or throws `ApiError` with a
user-safe message; routes map them to 400/401/403/404/409/429/503 with
plain-English bodies and never leak stack traces or internal codes. The
client shows toasts with retry paths. Turnstile stalls surface as explicit
retries rather than hangs. Room closes purge all ephemeral state.
