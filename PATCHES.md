# strangerschatbd — full D1 reshape (Neon removed)

Target: Cloudflare Workers + D1 + Firebase RTDB. Zero Neon, zero
`node:sqlite`, zero filesystem.

---

## 0. Apply the schema

```bash
npx wrangler d1 execute strangerschatbd --remote --file=db/schema.sql
```

Verify:

```bash
npx wrangler d1 execute strangerschatbd --remote \
  --command "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"
```

Expected:

```
appeals
bans
live_messages
queue_entries
rate_windows
report_messages
report_snapshots
room_participants
rooms
typing_state
```

> `db/schema.sql` DROPs and recreates every table. It is idempotent but
> destructive — run it before you have production data, or export first.

---

## 1. Copy the files in

| File | Purpose |
|---|---|
| `worker.ts` | sets `globalThis.__SC_D1` + `__SC_ENV` |
| `wrangler.jsonc` | `main: "worker.ts"`, `d1_databases` → `DB` |
| `db/schema.sql` | canonical D1 schema |
| `src/lib/stores/d1-ephemeral.ts` | queue, rooms, participants, rate limits |
| `src/lib/stores/d1-durable.ts` | reports, bans, appeals |
| `src/lib/stores/d1-realtime.ts` | live messages / typing fallback |
| `src/lib/stores/firebase-realtime.ts` | Firebase RTDB via REST + JWT |
| `src/lib/stores/index.ts` | container factory |
| `src/lib/auth/session.ts` | session hashing, WorkOS, admin |
| `src/lib/server/http.ts` | json/fail/route/logError/Turnstile |
| `src/app/api/queue/join/route.ts` | join flow |

---

## 2. Delete the Neon path

```bash
rm -f src/lib/stores/neon.ts
npm uninstall @neondatabase/serverless
```

Remove from `src/lib/config.ts` (or wherever `getConfig()` lives):

```ts
neonUrl: process.env.NEON_DATABASE_URL || null,
```

and the `neonUrl` field from its type. Remove `NEON_DATABASE_URL` from
`.dev.vars`, `.env.example`, and the README.

Grep to confirm nothing is left:

```bash
grep -rn "neon\|NEON_DATABASE_URL\|node:sqlite\|DatabaseSync\|mkdirSync" \
  src worker.ts wrangler.jsonc
```

The only allowed hits are comments in this migration doc.

---

## 3. Point the container at the new stores

If your container factory lives somewhere other than
`src/lib/stores/index.ts`, replace its body with:

```ts
import { getContainer } from "@/lib/stores";

const container = getContainer(env);
// container.ephemeral  -> D1EphemeralStore
// container.durable    -> D1DurableStore
// container.realtime   -> FirebaseRealtimeStore | D1RealtimeStore
```

Delete any `SqliteEphemeralStore` / `SqliteDurableStore` construction
from the Workers path. They may stay for `next dev` only if they are
guarded behind `process.env.NODE_ENV === "development"` and never
imported by the Worker bundle.

---

## 4. Secrets

```bash
npx wrangler secret put HASH_SALT
npx wrangler secret put FIREBASE_DB_URL
npx wrangler secret put FIREBASE_PROJECT_ID
npx wrangler secret put FIREBASE_CLIENT_EMAIL
npx wrangler secret put FIREBASE_PRIVATE_KEY
```

Optional:

```bash
npx wrangler secret put TURNSTILE_SECRET_TOKEN
npx wrangler secret put WORKOS_API_KEY
npx wrangler secret put WORKOS_CLIENT_ID
npx wrangler secret put WORKOS_COOKIE_PASSWORD
npx wrangler secret put ADMIN_ALLOWED_EMAILS
```

`NEON_DATABASE_URL` must not exist. Confirm:

```bash
npx wrangler secret list
```

---

## 5. Build & deploy

```bash
npx opennextjs-cloudflare build
npx wrangler deploy
```

Then:

```bash
curl -i -X POST https://strangerschatbd.mzscreation123.workers.dev/api/queue/join \
  -H 'content-type: application/json' \
  -d '{"tags":["chat"],"region":"worldwide","language":"any"}'
```

Expected first call: `{"status":"waiting",...}` with `200`.
Second call from a different browser: `{"status":"matched","roomId":"...","role":"partner"}`.

---

## 6. Termux copy-over

From a Termux shell, with this artifact cloned to `~/sc-d1` and your app
at `~/Strangerschatbd`:

```bash
cd ~/sc-d1

# schema
mkdir -p ~/Strangerschatbd/db
cp db/schema.sql ~/Strangerschatbd/db/schema.sql

# worker + config
cp worker.ts      ~/Strangerschatbd/worker.ts
cp wrangler.jsonc ~/Strangerschatbd/wrangler.jsonc

# stores
mkdir -p ~/Strangerschatbd/src/lib/stores
cp src/lib/stores/*.ts ~/Strangerschatbd/src/lib/stores/

# auth + http
mkdir -p ~/Strangerschatbd/src/lib/auth ~/Strangerschatbd/src/lib/server
cp src/lib/auth/session.ts    ~/Strangerschatbd/src/lib/auth/session.ts
cp src/lib/server/http.ts     ~/Strangerschatbd/src/lib/server/http.ts

# join route
mkdir -p ~/Strangerschatbd/src/app/api/queue/join
cp src/app/api/queue/join/route.ts \
   ~/Strangerschatbd/src/app/api/queue/join/route.ts

cd ~/Strangerschatbd
rm -f src/lib/stores/neon.ts
npm uninstall @neondatabase/serverless
grep -rn "neon\|node:sqlite\|DatabaseSync" src worker.ts || echo "clean"
```

Then build and deploy:

```bash
npx opennextjs-cloudflare build && npx wrangler deploy
```

---

## Notes

- **`live_messages` / `typing_state`** exist in D1 so the app keeps
  working if Firebase is ever removed. With Firebase configured, the
  container uses `FirebaseRealtimeStore` and D1 is only a fallback.
- **Rate limiting** is a fixed window in `rate_windows`, keyed by
  `join:<ip_hash>`, 10 requests/minute. Tune `RATE_LIMIT` and
  `RATE_WINDOW_MS` in the join route.
- **Sessions** are HMAC-SHA256 of a random 32-byte cookie token keyed by
  `HASH_SALT`. Rotating `HASH_SALT` invalidates every session and every
  stored `*_hash` — rotate only with a migration plan.
- **Cost**: D1 free tier (5 GB, 5M reads/day, 100K writes/day) covers
  this workload comfortably. $0/month.
