# Strangers.chat — Deployment Guide

Target domain: `strangers2chatbd.2bd.net`. Everything below runs on free
tiers. The application ships adapters for five services; the sandbox preview
already exercises the full journey with local SQLite twins, so production
turn-on is a credentials exercise, not a rewrite.

## 0. What runs where

| Service | Role | Free tier used |
| --- | --- | --- |
| Cloudflare Workers + Pages | Frontend hosting, edge API, matchmaking, SSE | Workers free plan + Pages |
| Cloudflare D1 | Queue, rooms, rate limits (ephemeral) | 5M reads / 100K writes per day |
| Firebase Realtime Database | Live room delivery | Spark plan |
| Neon Postgres | Reports, bans, appeals | Free project |
| WorkOS | Admin console sign-in | Developer plan |

## 1. Cloudflare Pages / Workers

```bash
npm install
npm run build                      # next build
npx @opennextjs/cloudflare build   # produces .open-next for Workers
npx wrangler deploy
```

The Workers glue must hand the D1 binding to the app before any request is
served (see `src/lib/server/container.ts`, `WORKERS_GLOBALS.__SC_D1`):

```ts
// worker entry (OpenNext custom entry, per its docs)
import { getCloudflareContext } from "@opennextjs/cloudflare";
const { env } = getCloudflareContext();
(globalThis as any).__SC_D1 = env.DB; // the D1 database binding named DB
```

Set the custom domain `strangers2chatbd.2bd.net` in the Cloudflare dashboard
(Workers → Settings → Domains & Routes): add the domain, and if the DNS zone
for `2bd.net` is in this Cloudflare account a proxied record is created
automatically; otherwise add a CNAME to the deployed `*.workers.dev` host at
the zone that controls `2bd.net`.

## 2. Cloudflare D1

```bash
wrangler d1 create strangers-chat
wrangler d1 execute strangers-chat --file docs/d1-schema.sql   # remote
```

Bind it in `wrangler.toml` as `DB`, and set the secrets below.

## 3. Firebase Realtime Database

1. Create a Firebase project (Spark plan is enough), enable Realtime
   Database, and lock it down with the rules in
   `docs/firebase-rules.json`: root reads/writes denied, room reads only for
   the two authenticated participants, message writes server-only, typing and
   presence limited to each participant's own node, unknown children
   rejected.
2. Generate a service-account key (Project settings → Service accounts) and
   set the variables below. The adapter (`src/lib/stores/firebase-admin.ts`)
   signs OAuth tokens with the private key and does everything over REST —
   no Admin SDK dependency.
3. Data shape under `/rooms/{id}` is documented in ARCHITECTURE.md; rooms are
   deleted on close, so the database stays nearly empty.

## 4. Neon Postgres

1. Create a free project at neon.tech and copy the pooled connection string.
2. Apply the schema once: paste `docs/neon-schema.sql` into the Neon SQL
   editor (the adapter also runs an idempotent migration on first boot).
3. Set `NEON_DATABASE_URL`. The adapter uses `@neondatabase/serverless` over
   HTTP, which works on both Node and Workers.

## 5. Cloudflare Turnstile

1. Create a Turnstile widget (Managed mode) for the domain.
2. Set `TURNSTILE_SECRET_TOKEN` and `NEXT_PUBLIC_TURNSTILE_SITE_KEY`. The
   join and appeal flows verify tokens server-side automatically once the
   secret exists; without it the app runs in open sandbox mode.

## 6. WorkOS (admin console only)

1. Create a WorkOS application, enable AuthKit, and add the redirect URI
   `https://strangers2chatbd.2bd.net/api/admin/auth/callback`.
2. Set `WORKOS_API_KEY`, `WORKOS_CLIENT_ID`, `ADMIN_ALLOWED_EMAILS` (comma
   separated), and a long `WORKOS_COOKIE_PASSWORD`.
3. Ordinary chatters never authenticate; `/admin` redirects to the AuthKit
   hosted sign-in and only allowlisted e-mails get a session cookie.

## 7. Environment variables (production)

```
DB_DIR=/tmp                                   # unused on Workers (D1 binding active)
HASH_SALT=<64+ random hex>                    # REQUIRED: salts every stored identifier hash
TURNSTILE_SECRET_TOKEN=0x...
NEXT_PUBLIC_TURNSTILE_SITE_KEY=0x...
FIREBASE_PROJECT_ID=<project>
FIREBASE_CLIENT_EMAIL=<service account email>
FIREBASE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"
FIREBASE_DB_URL=https://<project>-default-rtdb.firebaseio.com
NEON_DATABASE_URL=postgresql://...
WORKOS_API_KEY=...
WORKOS_CLIENT_ID=...
WORKOS_COOKIE_PASSWORD=<32+ chars>
ADMIN_ALLOWED_EMAILS=you@example.com
DEMO_PARTNER=off                             # production: no practice rooms
```

Apply with `wrangler secret put NAME` or the dashboard; `NEXT_PUBLIC_*`
values must be present at build time.

## 8. Verify after deploy

- Load the site: the landing renders, `GET /api/config` reports the Turnstile
  site key and `demoPartner:false`.
- Two devices (or two tabs) match each other; messages flow; masking hides
  phones, links, e-mails, handles.
- Kill one tab's network: the other side sees the grace banner, the countdown
  runs out, the room purges (verify `/rooms` is empty in the Firebase
  console afterwards).
- File a report, sign in at `/admin`, verify the snapshot, issue a short ban,
  confirm the banned side sees the Ban ID and the appeal flow round-trips.
- Watch D1 usage in the dashboard against the free daily allowance.

## 9. Local development and tests

```bash
npm run dev                # sandbox adapters, zero credentials, DEMO_PARTNER=on
bash scripts/api-smoke.sh  # 24-check API suite (matching, masking, grace, purge)
bash scripts/admin-loop.sh # 13-check moderation loop (requires ADMIN_DEV_PASSCODE in .env)
npm run typecheck
```

The scripts live in `scripts/` and double as living documentation of the
invariants (single-winner claims, purge-on-close, masking coverage including
Bangla numerals, ban → appeal → revoke round trip).
