# Workout Tracker

An offline-first strength-training log in the style of Hevy. Workouts are logged on the
device with no connection needed, and sync to the server when one is available.

| Part | Technology | Hosting (free tiers) |
|---|---|---|
| API | Java 21, Spring Boot | Render |
| Database | PostgreSQL 17, Flyway migrations | Neon |
| Client | React, TypeScript, IndexedDB | Cloudflare Workers (static assets) |

**Status: Phases 1–5 done; phase 6 is ready to deploy.** [docs/deploy.md](docs/deploy.md) has the steps.

- **Run it or deploy it:** [docs/getting-started.md](docs/getting-started.md). It covers running locally, and every value Neon, Render and Cloudflare need, with where to find it.
- **How it works:** [docs/architecture.md](docs/architecture.md). It explains the design decisions and follows each feature through the code, file by file.

## Layout

```
backend/                              Spring Boot service (Gradle)
  src/main/java/dev/ifenna/workouttracker/
    domain/                           Plain Java records and rules: workouts, sets, personal
                                      records, sync conflict decisions. No Spring, no SQL.
    application/                      Use cases such as ApplyMutations, and the interfaces
                                      (ports) they need: repositories, clock, transactions.
                                      Plain Java.
    adapter/
      web/                            Controllers, request and response DTOs, error mapping
      persistence/                    JdbcClient repositories implementing the ports
      security/                       Spring Security and tokens
    config/                           Wires the plain classes together as Spring beans
  src/main/resources/db/migration/    Flyway SQL migrations
  src/test/java/                      Domain unit tests; persistence tests on Testcontainers
  Dockerfile                          The deployed image: layered jar, class data sharing

client/                               npm workspaces (Node 20 or later)
  sync-core/                          Framework-free TypeScript: IndexedDB mutation queue,
                                      backoff, conflict states, pull. Tested without React.
  web/                                React app (Vite); uses sync-core from source

infra/
  docker-compose.yml                  Local Postgres matching Neon
  perf/                               Seed data and EXPLAIN queries for docs/perf.md
render.yaml                           Render blueprint for the API (Render reads it at the root)

docs/
  sync-protocol.md                    Sync rules: versions, conflicts, idempotency, retries
  api/openapi.yaml                    The HTTP contract
  perf.md                             Query budgets and EXPLAIN ANALYZE results
  deploy.md                           Neon, Render and Cloudflare, step by step; cold-start numbers

.github/workflows/                    CI
```

Spring appears only in `adapter/` and `config/`. In Phase 2 an ArchUnit test will fail the
build if `domain/` or `application/` imports `org.springframework`, so the rule doesn't
depend on review.

## What exists now

- **Backend:** registration and login with rotating refresh tokens, and
  `POST /api/v1/sync/mutations`, which applies offline changes, and
  `GET /api/v1/sync/changes`, a cursor-paged feed of everything that changed after a given
  point, tombstones included. Both follow [docs/sync-protocol.md](docs/sync-protocol.md).
  `GET /api/v1/catalog/exercises` lists 64 built-in exercises with fixed IDs, cached with an
  ETag.
- **Client:** `client/sync-core` pushes the queue, then pulls changes from other devices into
  the local store without touching entities that still have unsent changes.

- [V1__init_workout_schema.sql](backend/src/main/resources/db/migration/V1__init_workout_schema.sql):
  users, exercises, routines, workouts with their exercises and sets, personal records, and
  the two tables that make sync safe to retry (`idempotency_records`, `sync_mutations`).
- [docs/sync-protocol.md](docs/sync-protocol.md): how `POST /api/v1/sync/mutations` decides
  each mutation, and what the client does with each answer.
- [docs/api/openapi.yaml](docs/api/openapi.yaml): request and response schemas with examples.
- [docs/perf.md](docs/perf.md): query budgets and a first baseline.

## Local database

```bash
docker compose -f infra/docker-compose.yml up -d --wait
docker run --rm --network host \
  -v "$PWD/backend/src/main/resources/db/migration:/flyway/sql:ro" flyway/flyway:11 \
  -url=jdbc:postgresql://127.0.0.1:55432/workouts -user=workouts -password=workouts migrate
```

Postgres listens on port 55432, to stay clear of any local install.

## Web client

```bash
cd client
npm ci
npm run dev        # http://localhost:5173, proxying /api to the backend on localhost:8080
```

`client/web` is React 19 and Vite, with no router or state library: a hash router in
`src/router.ts` (it works on any static host) and `AppData` (`src/data/app-data.ts`), which
wraps sync-core for the screens. Each user gets their own IndexedDB database. Set
`VITE_API_URL` at build time when the API is on another origin, and list the site's origin in
the backend's `ALLOWED_ORIGINS`.

Screens:

- **Sign up and sign in.** Signing out, or a session the server ends, closes that user's data.
- **Logging a workout live:** timer, exercise picker, sets laid out by exercise type, last
  session's numbers alongside, and a draft kept in localStorage until you finish. Tick ✓ on a
  set to log it and start the rest timer (the routine's rest time, otherwise 90 s, with −15,
  +15 and Skip). Only ticked sets are saved on Finish; the rest are left out after a confirm.
- **History,** and editing or deleting past workouts.
- **kg or lb:** a dropdown in the top bar. Weights are always stored and synced in kg; the
  setting (per device) only changes what is shown and typed, so switching never rewrites history.
- **Routines:** exercises with planned sets (any value may be left open) and rest times.
  Starting one opens a workout laid out like it, linked through `routine_id`.
  Routines can sit in a folder, shown as sections ("My routines" for none). Every account gets
  a six-day push/pull/legs split (Push A, Pull A, Legs A, Push B, Pull B, Legs B, 4 working
  sets per exercise) in "Default routines", modelled on Chris Bumstead's; see
  `domain/routine/StarterRoutines.java`. Every routine, default ones included, can be edited
  (Edit on the routine), moved to another folder, or deleted.
- **Exercise library:** built-in and custom.
- **Review:** changes the server didn't accept as they were. Each shows both versions and
  only the choices that make sense for it (keep mine, use theirs, keep both, rename, use the
  existing exercise, open to fix). The sync pill reads "N to review" and leads there.

## Client sync core

```bash
cd client
npm ci
npm run typecheck && npm test
```

`sync-core` has no UI framework. Its rules run synchronously on state loaded by a `SyncStore`
inside one transaction, so they are tested as plain functions:

- `saveEntity` and `deleteEntity` change the local copy and queue a mutation, merging it into
  one that was never sent.
- `nextBatch` builds the next request, or returns the stored one until it has a final answer.
- `applyResponse`, `splitInflight` (after 413) and `recordRetry` handle the answers.
- `applyPulled` stores a page of the change feed and advances the cursor.
- `resolve` applies the user's choice for a parked conflict or rejection.

Around that core:

- `IndexedDbStore` runs each `update` as one IndexedDB transaction, so it is atomic and
  serialized across tabs. `MemoryStore` is the in-memory equivalent for tests.
- `HttpTransport` sends a batch with its `Idempotency-Key`. It waits up to 90 seconds, since
  free-tier hosts can take that long to wake, and sorts each answer into ok, retry, split,
  unauthorized or fatal.
- `RefreshingTokens` refreshes under a Web Lock shared by all tabs, because a refresh token
  used twice signs the user out everywhere.
- `SyncEngine` lets one tab sync at a time. It calls health first after 10 quiet minutes,
  resends a stored batch byte for byte, refreshes once after a 401 and splits after a 413.
- `AutoSync` syncs when the app opens, when the device comes back online, when the page
  becomes visible, 2 seconds after a local change, and at each retry time.

To check against a running backend (it registers a throwaway user, so use a local server):

```bash
npm run build && npm run smoke --workspace sync-core -- http://localhost:8080
```

## Backend

Needs JDK 21 and Docker (the integration tests start Postgres with Testcontainers).

```bash
cd backend
./gradlew build      # compile, unit, architecture and integration tests
./gradlew bootRun    # needs the local database above; migrates it at startup
curl localhost:8080/api/v1/health
```

| Variable | Default | Notes |
|---|---|---|
| `PORT` | `8080` | Render sets this |
| `DATABASE_URL` | `jdbc:postgresql://127.0.0.1:55432/workouts` | JDBC form. For Neon use the direct endpoint, not `-pooler`, with `?sslmode=require` |
| `DATABASE_USERNAME`, `DATABASE_PASSWORD` | `workouts` | |
| `JWT_SECRET` | none; required | Base64 of at least 32 random bytes: `openssl rand -base64 32` |
| `ALLOWED_ORIGINS` | `http://localhost:5173` | Comma-separated web origins allowed by CORS |

## Sync

`POST /api/v1/sync/mutations` with `Authorization` and `Idempotency-Key` headers. The request
and response are in [docs/api/openapi.yaml](docs/api/openapi.yaml), and the rules in
[docs/sync-protocol.md](docs/sync-protocol.md). In the code:

| Rule | Where |
|---|---|
| The conflict table | `domain/sync/ConflictRules`, tested row by row in `ConflictRulesTest` |
| Payload validation | `domain/{exercise,routine,workout}`, plus shape checks in `adapter/json/SyncJson` |
| Personal records | `domain/records/PersonalRecords` |
| Order, locking, ledger, references | `application/sync/SyncService` |
| Idempotency-Key | `application/sync/IdempotentRequests` |

`SyncIT` covers every outcome end to end against Postgres, including eight devices racing to
update one version (exactly one wins).

## Authentication

| Request | Body | Returns |
|---|---|---|
| `POST /api/v1/auth/register` | `{email, password, display_name}` | `201` with tokens |
| `POST /api/v1/auth/login` | `{email, password}` | Tokens |
| `POST /api/v1/auth/refresh` | `{refresh_token}` | New tokens; the old refresh token stops working |
| `POST /api/v1/auth/logout` | `{refresh_token}` | `204`; ends that login on every device using it |
| `GET /api/v1/me` | | The current user |

Tokens look like `{user_id, token_type: "Bearer", access_token, expires_in, refresh_token, refresh_expires_in}`.
Access tokens last 15 minutes and refresh tokens 60 days. Send `Authorization: Bearer <access_token>`.

- Each refresh token works once. Presenting a used one again means it was copied, so every
  token from that login is revoked. **Clients must never refresh twice at once**; sync-core
  will serialize refreshes across tabs with the Web Locks API.
- Passwords are hashed with Argon2id. Only SHA-256 hashes of refresh tokens are stored.
- Errors use RFC 9457 problem details (`application/problem+json`).
- Not yet: email verification, password reset.

### Limits

Refusals are `429` with `Retry-After` and a problem detail that says when to try again. All
limits are in memory: right for the single instance on the free tier, but several instances
would each allow the full amount.

| Layer | Default | Why |
|---|---|---|
| Failed sign-ins per account, from anywhere | 10, then 1 per 3 min | Stops password guessing even when the addresses are many or spoofed. Counted for unknown emails too, so it reveals nothing. A success clears it. |
| New accounts, whole service | 50 an hour (`REGISTRATIONS_PER_HOUR`) | Caps sign-up spam however it arrives |
| Sign-ins and sign-ups per address | 20, then 2 a minute | First line against floods |
| Refreshes and sign-outs per address | 120, then 12 a minute | Generous: every device refreshes every 15 minutes, and many share an address |
| Password hashes at once | 4; a request waits up to 5 s, then `503` | Argon2 uses 16 MiB each, on a 512 MB instance |

The address comes from the socket unless `CLIENT_IP_HEADER` names a proxy header. Then the
entry used is the one `TRUSTED_PROXY_HOPS` from the right, so values the client wrote into
the header itself are never used. A wrong setting makes this layer weaker (everyone shares
one address, or a client picks its own), which is why it isn't the only one. The deployment
guide says how to check it.

## Roadmap

1. ~~**Foundations:** layout, schema, sync contract, design documents.~~ Done.
2. ~~**Backend core:** Gradle project, domain model, the sync endpoint, auth, Testcontainers
   tests, CI.~~ Done.
3. ~~**sync-core:** the queue, coalescing, backoff and conflict states, tested against a fake
   server.~~ Done.
4. ~~**Pull sync:** the changes feed and sync-core's pull.~~ Done (moved ahead of the web
   client, which needs it to show data from other devices).
5. ~~**Web client:** logging, history, routines, conflict resolution screens, and the
   built-in exercise catalog.~~ Done.
6. **Deployment:** Render, Neon and Pages. The image, blueprint, Pages headers, CI image check
   and the runbook are done; creating the three accounts and services is the remaining step.
