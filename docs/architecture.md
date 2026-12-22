# System design: how each feature works, down to the code

This document explains the design decisions in Workout Tracker and follows every feature
through the files and functions that implement it. Read it top to bottom once. After that,
use section 4 as a map: pick a feature and follow its numbered steps through the code.

Paths are relative to the repository root and shortened with these prefixes:

| Prefix | Full path |
|---|---|
| `be/` | [`backend/src/main/java/dev/ifenna/workouttracker/`](../backend/src/main/java/dev/ifenna/workouttracker/) |
| `sc/` | [`client/sync-core/src/`](../client/sync-core/src/) |
| `web/` | [`client/web/src/`](../client/web/src/) |
| `db/` | [`backend/src/main/resources/db/migration/`](../backend/src/main/resources/db/migration/) |

The wire-level rules (every status, every conflict case) are in
[sync-protocol.md](sync-protocol.md), the HTTP contract in [api/openapi.yaml](api/openapi.yaml),
query plans in [perf.md](perf.md), and hosting in [deploy.md](deploy.md). This document links
to them rather than repeating them.

---

## 1. What the system has to do

A strength-training log in the style of Hevy, with three requirements that shape everything:

1. **Offline-first.** A gym often has no signal. Logging a set must never wait on the network,
   and nothing logged offline may be lost.
2. **Several devices per user.** A phone and a laptop edit the same data. Edits made on both
   while apart must be detected, never silently overwritten.
3. **Free hosting.** Render's free tier (0.1 CPU, 512 MB, sleeps after 15 idle minutes) and
   Neon's free Postgres (suspends after 5 idle minutes). The server is often cold, and the
   client must cope.

## 2. The shape of the system

```
┌──────────────────── browser ─────────────────────┐        ┌──────── Render ────────┐     ┌─ Neon ─┐
│  React screens (web/screens)                     │        │ Spring Boot API         │     │        │
│        │ read: useLive        │ write: AppData   │        │                         │     │        │
│        ▼                      ▼                  │  HTTPS │  adapter/web            │ SQL │Postgres│
│  AppData (web/data/app-data.ts)                  │ ─────► │  application (use cases)│ ──► │        │
│        │                                         │        │  domain (rules)         │     │        │
│  sync-core: SyncEngine ─ queue ─ IndexedDB       │ ◄───── │  adapter/persistence    │     │        │
└──────────────────────────────────────────────────┘        └─────────────────────────┘     └────────┘
```

- **The browser is the source of truth for the user's view.** Every screen reads from and
  writes to IndexedDB through sync-core. The network is a background concern.
- **The server is the source of truth for history.** It decides, per change, whether the
  change applies, and gives every change a sequence number other devices can pull by.

### Repository map

| Folder | What lives there |
|---|---|
| `backend/` | The API: Java 21, Spring Boot, Gradle |
| `client/sync-core/` | Offline storage and sync, plain TypeScript with no React |
| `client/web/` | The React app |
| `infra/` | Local Postgres (`docker-compose.yml`) and performance scripts (`perf/`) |
| `docs/` | This file, the sync protocol, the API contract, perf and deployment |
| `render.yaml` | Render's blueprint for the API |
| `.github/workflows/ci.yml` | CI: backend tests, client tests, and a boot test of the Docker image |

---

## 3. Core design decisions

Each decision lists what was chosen, what was rejected, and where to see it in the code.

### 3.1 Backend layers: Spring only at the edges

**Chosen:** four layers, with Spring confined to the outer two.

| Layer | Folder | May use Spring? | Holds |
|---|---|---|---|
| Domain | `be/domain/` | No | Records and pure rules: validation, conflict decisions, personal records |
| Application | `be/application/` | No | Use cases (`SyncService`, `AuthService`, `ChangeFeed`) and the interfaces ("ports") they need |
| Adapters | `be/adapter/` | Yes | HTTP controllers (`web/`), SQL (`persistence/`), JSON (`json/`), security (`security/`) |
| Config | `be/config/` | Yes | [`ApplicationConfig.java`](../backend/src/main/java/dev/ifenna/workouttracker/config/ApplicationConfig.java) builds the plain classes as Spring beans |

**Why:** the rules that matter (conflicts, validation, records) are testable as plain Java,
with no Spring context or database. Swapping Spring or the database touches adapters only.

**Enforced by** [`ArchitectureTest.java`](../backend/src/test/java/dev/ifenna/workouttracker/architecture/ArchitectureTest.java)
(ArchUnit): the domain and application layers may not import Spring, and application may
not import adapters. A violation fails the build.

**Rejected:** annotating domain classes with `@Entity` (JPA) or `@Service`. It would be quicker
to write, but the rules would then need Spring to test, and JPA's lazy loading would hide
queries that [perf.md](perf.md) budgets explicitly.

### 3.2 Persistence: hand-written SQL with JdbcClient, Flyway migrations

- **SQL:** Spring's `JdbcClient`, in `be/adapter/persistence/Jdbc*.java`, one class per port.
- **Schema:** plain SQL migrations in `db/`, run by Flyway on startup.

| Migration | Creates |
|---|---|
| [`V1__init_workout_schema.sql`](../backend/src/main/resources/db/migration/V1__init_workout_schema.sql) | users, exercises, routines (+ routine_exercises), workouts (+ workout_exercises, workout_sets), personal_records, idempotency_records, sync_mutations |
| [`V2__refresh_tokens.sql`](../backend/src/main/resources/db/migration/V2__refresh_tokens.sql) | refresh_tokens |
| [`V3__builtin_exercise_catalog.sql`](../backend/src/main/resources/db/migration/V3__builtin_exercise_catalog.sql) | 64 built-in exercises (`user_id IS NULL`), with fixed IDs |

**The database guards its own invariants:** foreign keys, `CHECK` constraints on ranges, a
`version` column on every aggregate, and composite indexes such as `(user_id, performed_at DESC)`
for history. Even an API bug can't store a set with negative reps.

**Aggregates are loaded in batches.** `findMany(ids)` loads a page of workouts with all their
exercises and sets in a fixed number of queries, so there is no N+1 loading
(`JdbcWorkouts.findMany`; measured in [perf.md](perf.md)).

### 3.3 Sync model: whole aggregates, optimistic versions, a change sequence

This is the central decision. The full rules are in [sync-protocol.md](sync-protocol.md).

- **Unit of sync:** a whole aggregate (one exercise, one routine, or one workout with all its
  sets), sent as its full state. Field-level diffs were rejected: they need merge rules per
  field, and a workout is small.
- **Concurrency:** every aggregate has a `version`. A change says which version it was based
  on (`base_version`) and applies only if that is still current. Device clocks are never
  trusted, so last-write-wins was rejected; it silently loses one device's work.
- **Deletes are tombstones:** a deleted row stays, marked deleted, with a new version, so
  other devices learn about the delete when they pull.
- **Pull order:** every write takes the next per-user `change_seq` while holding a lock on the
  user's row. A device remembers the highest `change_seq` it has seen and asks for everything
  after it. Because of the lock, the feed has no gaps.
- **Exactly-once effect:** every change carries a client-generated `mutation_id`, recorded
  in the `sync_mutations` ledger in the same transaction as its effect. A retry returns the
  recorded answer (`DUPLICATE`) instead of applying twice.

### 3.4 The client: a framework-free sync core under a thin React app

- **`client/sync-core`** owns IndexedDB, the outgoing queue, retries, token refresh and pulling.
  It has no React, so its 110 tests run without a browser, against a fake server.
- **`client/web`** is screens plus one wrapper, `AppData`, that adapts sync-core for React.
- **No router library and no state library.** A 38-line hash router (`web/router.ts`) works on
  any static host without rewrite rules. "State" is IndexedDB itself, read through a small
  `useLive` hook (section 4.3). React Router 8 was also out because it needs Node 22, which
  the project didn't require at the time.

### 3.5 Validation in two places, on purpose

The server validates everything (`be/domain/*/…Data.validate()`), because clients can't be
trusted. The web app repeats the same rules in [`web/domain.ts`](../client/web/src/domain.ts)
(`validateWorkout`, `validateRoutine`, `validateExercise`) so mistakes show up under the
field at once, even offline. The file's header says which server rules it mirrors, and
`validateRoutine` names `RoutineData.validate` directly. A change that
slips past the client is still caught by the server and parked as `rejected` (section 4.6).

### 3.6 Designed for a cold, small server

- **Health check without the database:** `GET /api/v1/health`
  ([`HealthController`](../backend/src/main/java/dev/ifenna/workouttracker/adapter/web/HealthController.java))
  doesn't query, so Render's checks and the client's warm-up calls don't keep Neon awake.
- **Database waking up:** the connection timeout is 10 s
  ([`application.yml`](../backend/src/main/resources/application.yml)). A timeout becomes
  `503` with `Retry-After: 5` (`ApiExceptionHandler.databaseUnavailable`), and clients retry.
- **Small pool:** 5 connections, none kept idle, closed before Neon would close them.
- **Fast startup:** the Docker image uses class data sharing and the C1 compiler only, about
  32 s to healthy at 0.1 CPU instead of about 72 s. See "Cold starts" in [deploy.md](deploy.md).
- **Client warm-up:** before sending after a long silence, sync-core calls `/health` first
  (`SyncEngine.warmUp`), so a sleeping server costs one cheap request, not a failed batch.

---

## 4. Features, traced through the code

Each subsection is a numbered path through the code. Function names are written
`File.function`.

### 4.1 Sign up, sign in, staying signed in, signing out

**Server side**

| Step | Code |
|---|---|
| 1. HTTP endpoints `/api/v1/auth/register`, `/login`, `/refresh`, `/logout`, plus `GET /api/v1/me` | [`AuthController`](../backend/src/main/java/dev/ifenna/workouttracker/adapter/web/AuthController.java) |
| 2. Per-address rate limit, before any work | [`AuthRateLimitFilter`](../backend/src/main/java/dev/ifenna/workouttracker/adapter/security/AuthRateLimitFilter.java), installed in `SecurityConfig` after the CORS filter |
| 3. Validate the sign-up form (email, password, display name); the email and name are trimmed, the password kept as typed | [`domain/user/Registration.of`](../backend/src/main/java/dev/ifenna/workouttracker/domain/user/Registration.java) |
| 4. Use case: register, log in, refresh, log out | [`AuthService`](../backend/src/main/java/dev/ifenna/workouttracker/application/auth/AuthService.java) |
| 5. Hash or verify the password with Argon2id, at most 4 at once | [`Argon2PasswordHasher`](../backend/src/main/java/dev/ifenna/workouttracker/adapter/security/Argon2PasswordHasher.java) |
| 6. Issue a 15-minute access token (HS256 JWT) | [`JwtAccessTokenIssuer`](../backend/src/main/java/dev/ifenna/workouttracker/adapter/security/JwtAccessTokenIssuer.java) |
| 7. Store a SHA-256 hash of the 60-day refresh token | [`JdbcRefreshTokenStore`](../backend/src/main/java/dev/ifenna/workouttracker/adapter/persistence/JdbcRefreshTokenStore.java) |
| 8. Check the bearer token on every other request | Spring's resource server, configured in [`SecurityConfig`](../backend/src/main/java/dev/ifenna/workouttracker/adapter/security/SecurityConfig.java); controllers read the user with `CurrentUser.id(jwt)` |

**Decisions**

- **Rotating refresh tokens with reuse detection.** Each refresh token works once and
  belongs to a "family" (one sign-in). Presenting a used token again means someone copied it,
  so `AuthService.refresh` revokes the whole family (`revokeFamily`). It is safer than a
  long-lived token and needs no cookies.
- **Bearer tokens, not cookies,** so there is no CSRF surface and CSRF protection is off.
- **Wrong password and unknown email look the same.** `logIn` verifies against a dummy hash
  when the user doesn't exist, so timing doesn't reveal which emails have accounts.
- **Rate limits in layers** (`AuthService`, `AuthRateLimitFilter`, `Argon2PasswordHasher`,
  built on [`application/common/RateLimiter`](../backend/src/main/java/dev/ifenna/workouttracker/application/common/RateLimiter.java)):
  per account, service-wide sign-ups, per address, and concurrent hashing. The README's
  "Limits" table explains why there are several.

**Client side**

| Step | Code |
|---|---|
| 1. The forms | [`web/screens/Auth.tsx`](../client/web/src/screens/Auth.tsx) |
| 2. The HTTP calls, turning problem details into an `ApiError` with field errors | [`web/api.ts`](../client/web/src/api.ts): `register`, `logIn`, `logOut` |
| 3. Keep the session (tokens) in localStorage | [`web/session.ts`](../client/web/src/session.ts): `localSession` |
| 4. Attach and refresh tokens. A 401 triggers one refresh, serialized across tabs with a Web Lock so two tabs never spend the same token. | [`sc/auth.ts`](../client/sync-core/src/auth.ts): `RefreshingTokens.accessToken`, `.refresh`; [`sc/locks.ts`](../client/sync-core/src/locks.ts) |
| 5. A refresh rejected with 401 sets the engine to `signed_out`; the app returns to sign-in with a notice | [`web/App.tsx`](../client/web/src/App.tsx) (`status.phase === "signed_out"`) |

### 4.2 Saving anything: the local write path

Every create, edit or delete (exercise, routine or workout) takes the same path, and none of
it waits for the network.

1. A screen calls `AppData.saveWorkout` / `saveRoutine` / `saveExercise` / `remove`
   ([`web/data/app-data.ts`](../client/web/src/data/app-data.ts)).
2. `AppData` calls `SyncEngine.save` or `.delete` ([`sc/engine.ts`](../client/sync-core/src/engine.ts)).
3. Inside one IndexedDB transaction (`IndexedDbStore.update`, [`sc/idb-store.ts`](../client/sync-core/src/idb-store.ts)):
   - `queue.saveEntity` / `deleteEntity` ([`sc/queue.ts`](../client/sync-core/src/queue.ts))
     updates the local copy of the entity;
   - and appends a mutation to the queue (`enqueue`).
4. **Coalescing** (`queue.enqueue`): if the entity already has an unsent change, the new full
   state replaces it instead of queueing a second one (create + update = create, update +
   delete = delete, and so on). Editing a set ten times offline sends one change.
5. **Dependencies** (`queue.dependenciesOf`, `protocol.referencesOf`): a workout that uses a
   custom exercise records that dependency, so the exercise's create is sent first.
6. The engine notifies listeners (`onLocalChange`). Screens re-read (section 4.3), and
   [`sc/autosync.ts`](../client/sync-core/src/autosync.ts) schedules a sync 2 s later.
   Rapid edits share one sync.

**Why a queue of full states:** the server needs nothing more than "this is the aggregate now,
based on version N". The client can merge unsent edits freely, and a retry is always safe.

### 4.3 Reading data: how screens stay current

1. Screens call `useLive(read)` ([`web/data/hooks.ts`](../client/web/src/data/hooks.ts)), e.g.
   `useLive((d) => d.workouts())` in [`History.tsx`](../client/web/src/screens/History.tsx).
2. `useLive` runs `read` against `AppData`, and runs it again whenever `AppData.subscribe`
   fires.
3. `AppData` fires after local changes (`engine.onLocalChange`), after pulled changes
   (`engine.onRemoteChange`), and when the catalog refreshes.
4. `AppData.workouts()`, `.routines()` and `.exercises()` read from IndexedDB and add each
   entity's sync status (`model.entityStatus`: synced, pending, conflict or rejected), which
   screens show as badges.
5. The sync pill reads `useSyncStatus()` ([`web/ui/SyncPill.tsx`](../client/web/src/ui/SyncPill.tsx)).

**Why:** one source of truth (IndexedDB) and one change signal. There is no cache to keep in
step with the database, and a change from another device appears the same way as a local one.

### 4.4 Push: sending changes to the server

**Client**

1. `SyncEngine.sync` ([`sc/engine.ts`](../client/sync-core/src/engine.ts)) runs one pass at a
   time; calls made during a pass share it and trigger one more pass afterwards.
2. `pass` takes the Web Lock `SYNC_LOCK` with `ifAvailable`. If another tab already holds it,
   this tab only reports "syncing", so the queue is never sent twice.
3. `drain` loops:
   - `queue.nextBatch` picks queued mutations in order: at most one per entity, never past a
     parked mutation of the same entity, and dependencies first. It stops at 100 mutations or
     1 MB. The batch is saved as `inflight` before sending, so a crash resends the same batch
     with the same `Idempotency-Key`.
   - `warmUp` calls `/health` after a long silence (section 3.6).
   - `authorized` gets a token and retries once with a refreshed token on 401.
   - `HttpTransport.push` ([`sc/transport.ts`](../client/sync-core/src/transport.ts)) POSTs it.
     408, 409, 429 and 5xx become "retry"; the network being down becomes "retry" too.
   - On success, `queue.applyResponse` processes each result (next table).
   - On "retry", `retryLater` waits per [`sc/backoff.ts`](../client/sync-core/src/backoff.ts):
     exponential with jitter, never sooner than the server's `Retry-After`.
   - On 413 (too large), `splitInflight` halves the batch and grows the limit again after
     successes.
4. When the queue is empty, it pulls (section 4.5).

**Server**

| Step | Code |
|---|---|
| 1. `POST /api/v1/sync/mutations` with an `Idempotency-Key` header | [`SyncController.push`](../backend/src/main/java/dev/ifenna/workouttracker/adapter/web/SyncController.java) |
| 2. Parse the body. A malformed envelope fails the whole request (400); a bad payload is carried inside its own mutation and becomes `REJECTED`. | [`SyncRequestParser.parse`](../backend/src/main/java/dev/ifenna/workouttracker/adapter/web/SyncRequestParser.java), [`SyncJson.parsePayload`](../backend/src/main/java/dev/ifenna/workouttracker/adapter/json/SyncJson.java) |
| 3. Replay a repeated request: same key and same body returns the stored response; same key with a different body is 422 | [`IdempotentRequests.execute`](../backend/src/main/java/dev/ifenna/workouttracker/application/sync/IdempotentRequests.java), stored by `JdbcIdempotencyStore` for 24 h |
| 4. Each mutation in its own transaction, in order | [`SyncService.push`](../backend/src/main/java/dev/ifenna/workouttracker/application/sync/SyncService.java) → `apply` |
| 5. Lock the user's row (serializes this user's writes and `change_seq`) | `SyncService.apply` → [`JdbcSyncUsers.lock`](../backend/src/main/java/dev/ifenna/workouttracker/adapter/persistence/JdbcSyncUsers.java) |
| 6. Seen this `mutation_id` before? Return the recorded result as `DUPLICATE` | [`JdbcLedger.find`](../backend/src/main/java/dev/ifenna/workouttracker/adapter/persistence/JdbcLedger.java) |
| 7. Decide: apply, conflict or reject, from the operation, `base_version` and the current row | [`domain/sync/ConflictRules.decide`](../backend/src/main/java/dev/ifenna/workouttracker/domain/sync/ConflictRules.java), a pure function of the table in sync-protocol.md |
| 8. Validate the payload | `ExerciseData` / `RoutineData` / `WorkoutData.validate()` in `be/domain/` |
| 9. Check references: exercises and routine must exist and belong to the user (or be built-in) | `SyncService.write` → `JdbcExercises.findUsable`; missing ones become a `missing_reference` conflict |
| 10. Exercise names must be unique per user | `SyncService.write` → `findLiveByName`; a clash becomes a `duplicate_name` conflict |
| 11. Write the aggregate with the new version and the next `change_seq` | `JdbcExercises` / `JdbcRoutines` / `JdbcWorkouts`, `JdbcSyncUsers.nextChangeSeq` |
| 12. Recompute personal records for affected exercises (section 4.10) | `SyncService.recomputeRecords` |
| 13. Record the result in the ledger, in the same transaction | `JdbcLedger.record` |
| 14. Answer with one result per mutation: `APPLIED`, `DUPLICATE`, `CONFLICT` or `REJECTED` | `SyncJson.write(MutationResult)` |

**Back on the client,** `queue.applyResponse` ([`sc/queue.ts`](../client/sync-core/src/queue.ts)):

| Result | What happens locally |
|---|---|
| `APPLIED` / `DUPLICATE` | The mutation leaves the queue, and the entity's `serverVersion` becomes the new version. Later queued changes to it use that as their base. |
| `CONFLICT` | Parked with the server's copy; the entity shows "Needs review" (section 4.6). Later changes to the same entity wait behind it. |
| `REJECTED` | Parked with the server's error message (section 4.6). |

**Why one transaction per mutation, not per batch:** one bad change in a batch of 50 must not
undo the other 49. The ledger keeps every committed one idempotent if the batch is retried.

### 4.5 Pull: receiving other devices' changes

| Step | Code |
|---|---|
| 1. After the queue drains, the engine pulls from the saved cursor | `SyncEngine.pullAll` ([`sc/engine.ts`](../client/sync-core/src/engine.ts)), cursor in `meta.pullCursor` |
| 2. `GET /api/v1/sync/changes?cursor=N&limit=200` | `HttpTransport.pull` |
| 3. Validate the cursor and limit (max 500); `Cache-Control: no-store` | [`ChangesController`](../backend/src/main/java/dev/ifenna/workouttracker/adapter/web/ChangesController.java) |
| 4. Find what changed after the cursor | [`ChangeFeed.after`](../backend/src/main/java/dev/ifenna/workouttracker/application/sync/ChangeFeed.java) → [`JdbcChanges.after`](../backend/src/main/java/dev/ifenna/workouttracker/adapter/persistence/JdbcChanges.java): one `UNION ALL` over exercises, routines and workouts, ordered by `change_seq` |
| 5. Load those aggregates in batches, tombstones included | `findMany` on each store |
| 6. Merge into IndexedDB. A pulled version only replaces a local copy if it is newer, and never overwrites an entity with unsent local changes. | [`sc/pull.ts`](../client/sync-core/src/pull.ts): `applyPulled` |
| 7. Repeat while `has_more`, then notify screens | `onRemoteChange` → `AppData` → `useLive` (section 4.3) |

**When syncs happen** ([`sc/autosync.ts`](../client/sync-core/src/autosync.ts)): 2 s after a
local change, when the browser comes back online, when the tab becomes visible, and every 5
minutes while visible.

**Why a cursor over per-entity timestamps:** device clocks drift, and "changed since time T"
misses a write that commits late. The `change_seq` under the user-row lock can't skip one
(proof sketch in `ChangeFeed`'s comment).

### 4.6 Conflicts and the Review screen

1. A `CONFLICT` or `REJECTED` result parks the mutation (section 4.4). Its reasons:
   `version_mismatch`, `already_exists`, `deleted`, `not_found`, `duplicate_name`,
   `missing_reference`, or a rejection code.
2. The sync pill shows "N to review" and links to `#/review`
   ([`web/ui/SyncPill.tsx`](../client/web/src/ui/SyncPill.tsx)).
3. `AppData.review()` lists parked mutations with both versions, and the choices that make
   sense for each, from `choicesFor` ([`sc/resolve.ts`](../client/sync-core/src/resolve.ts)).
4. [`web/screens/Review.tsx`](../client/web/src/screens/Review.tsx) explains each item in plain
   words and shows "on this device" next to "on the server".
5. The user picks one, and `AppData.resolve` → `SyncEngine.resolve` → `resolve.resolve`:

   | Choice | Effect |
   |---|---|
   | Keep mine | Requeue the local version based on the server's current version |
   | Use the other device's version | Drop the local change and take the server's copy |
   | Keep both (workouts) | Save the local version as a new workout with a new ID |
   | Rename mine (duplicate exercise name) | Requeue with the new name |
   | Use the existing exercise | Point everything that referenced the local duplicate at the existing one (`rewriteExercise`), then delete the local duplicate |
   | Open to fix / send my fixed version (rejected) | Edit, then resend |

6. **A requeued change always gets a new `mutation_id`,** because the ledger has already
   recorded the old one as a conflict and would return that again.

**Why ask the user instead of merging automatically:** a workout edited on two devices has no
safe automatic merge. Which set did the user really do? Showing both and asking is honest,
and nothing is lost until the user chooses.

### 4.7 Exercise library and the built-in catalog

| Step | Code |
|---|---|
| 1. 64 built-ins seeded with fixed UUIDv5 IDs, so every database and client agrees on them | [`db/V3__builtin_exercise_catalog.sql`](../backend/src/main/resources/db/migration/V3__builtin_exercise_catalog.sql) |
| 2. Loaded once per process (they only change with a migration, which needs a restart) | [`ExerciseCatalog`](../backend/src/main/java/dev/ifenna/workouttracker/application/sync/ExerciseCatalog.java) |
| 3. `GET /api/v1/catalog/exercises` with an `ETag`; a matching `If-None-Match` gets `304` | [`CatalogController`](../backend/src/main/java/dev/ifenna/workouttracker/adapter/web/CatalogController.java) |
| 4. Cached in localStorage and revalidated by ETag on app start | [`web/data/catalog.ts`](../client/web/src/data/catalog.ts): `Catalog` |
| 5. Merged with the user's custom exercises | `AppData.exercises()` |
| 6. Listing, filtering, creating a custom exercise | [`web/screens/Exercises.tsx`](../client/web/src/screens/Exercises.tsx) |
| 7. The picker used by workouts and routines (multi-select, search) | [`web/screens/ExercisePicker.tsx`](../client/web/src/screens/ExercisePicker.tsx) |

**Why built-ins aren't synced like custom exercises:** they are the same for everyone and
read-only (a sync write to one is rejected as `read_only`). A cacheable GET is cheaper than
64 rows in every user's change feed.

**Exercise types decide the set fields.** `weight_reps`, `reps_only`, `duration`,
`weighted_bodyweight` and others each record different columns (`SET_FIELDS` in
[`web/domain.ts`](../client/web/src/domain.ts), `ExerciseType` in `be/domain/exercise/`).
The server checks that each set has the fields its type requires.

### 4.8 Logging a workout

| Step | Code |
|---|---|
| 1. "Start workout" creates a draft | [`History.tsx`](../client/web/src/screens/History.tsx) → [`web/data/drafts.ts`](../client/web/src/data/drafts.ts): `newDraft` |
| 2. The draft lives in localStorage (`wt.draft.<userId>`) and survives reloads, but isn't synced until Finish | `drafts.ts`: `saveDraft`, `loadDraft` |
| 3. The live screen: timer, Finish, Discard | [`LogWorkout.tsx`](../client/web/src/screens/LogWorkout.tsx) |
| 4. The editor: exercises, sets laid out by type, set types (warm-up, drop set, to failure) | [`WorkoutEditor.tsx`](../client/web/src/screens/WorkoutEditor.tsx), `SET_TYPES` in `domain.ts` |
| 5. "Previous" values: the same exercise's sets from the most recent other workout; a new set starts from last time's set at that position | `WorkoutEditor`: `previous` |
| 6. Number and time inputs that accept "1:30" and decimal commas, and tidy up on blur | [`web/ui/NumberInput.tsx`](../client/web/src/ui/NumberInput.tsx): `parseClock`, `formatClock` |
| 7. Tick ✓ on a set when it's done: open values are filled from last time (an open bodyweight extra is 0 kg), the set is checked, and if it passes it's marked done | `WorkoutEditor` → `fillForDone` in `domain.ts` → `LogWorkout.toggleDone`, `validateSetValues` |
| 8. Ticking starts the rest timer: the routine's rest for that exercise, otherwise 90 s. The end time is kept in the draft, so a reload keeps it; −15, +15 and Skip adjust it | `LogWorkout.toggleDone`, `adjustRest`, `skipRest`; `Draft.rest` and `Draft.timer` in `drafts.ts` |
| 9. A beep at the end, scheduled on the audio clock at the tap, because iOS only starts audio from a tap; a vibration where supported (not iOS) | [`web/ui/rest-alarm.ts`](../client/web/src/ui/rest-alarm.ts) |
| 10. Finish: only ticked sets are saved (sets not ticked are left out after a confirm); they're validated as shown on screen, then saved | `LogWorkout.finish` → `onlyDoneSets`, `validateWorkout` → `AppData.saveWorkout` (section 4.2) |
| 11. Editing a past workout, including its start and end times (within 24 h). No ✓ column: every set there is done | [`EditWorkout.tsx`](../client/web/src/screens/EditWorkout.tsx) |

**Why the draft isn't synced while in progress:** a workout in progress changes every few
seconds. Syncing each change would spend battery and server time and create conflict
chances, for no benefit. The draft is safe in localStorage, and one finished workout is one
change.

### 4.9 Routines

| Step | Code |
|---|---|
| 1. List, plus "Start workout" per routine | [`Routines.tsx`](../client/web/src/screens/Routines.tsx): `RoutinesScreen` |
| 2. Editor: exercises, planned sets (values may be left open), rest time per exercise | `RoutineEditScreen`, checked by `validateRoutine` in `domain.ts` |
| 3. Server-side rules: same ranges, rest 0 to 60 min, at most 50 sets per exercise | [`RoutineData.validate`](../backend/src/main/java/dev/ifenna/workouttracker/domain/routine/RoutineData.java) |
| 4. Start from a routine: a draft laid out like it, planned values filled in, `routine_id` set, each exercise's rest time kept for the rest timer; asks before replacing a workout in progress | `Routines.tsx`: `startFromRoutine` |
| 5. The server checks that a workout's `routine_id` belongs to the user | `SyncService.write` (reference check) |

**Starter routines.** Every new account starts with a six-day push/pull/legs split ("Day 1:
Push A" to "Day 6: Legs B"; A days lead with chest, back width and quads, B days with
shoulders, back thickness and hamstrings; 4 working sets per exercise), modelled on the split
Chris Bumstead has shared publicly, in the folder "Default routines". They are created on the
server, so a user who signs in on two devices gets them once, not twice.

`folder` is an optional field of a routine (V4). The client lists routines by folder, with
"My routines" for none. It leaves the field out when there is no folder, which servers from
before folders also accept.

| Step | Code |
|---|---|
| 1. The program: built-in exercises, warm-up and working sets with target reps, weights left open, rest per exercise | [`StarterRoutines.pushPullLegs`](../backend/src/main/java/dev/ifenna/workouttracker/domain/routine/StarterRoutines.java) |
| 2. Registration calls an `AccountSetup` hook in the same transaction that creates the user | [`AuthService.register`](../backend/src/main/java/dev/ifenna/workouttracker/application/auth/AuthService.java), [`AccountSetup`](../backend/src/main/java/dev/ifenna/workouttracker/application/auth/AccountSetup.java) |
| 3. Each routine is inserted with the next `change_seq`, exactly as if the user had pushed it | [`StarterRoutineSetup.prepare`](../backend/src/main/java/dev/ifenna/workouttracker/application/sync/StarterRoutineSetup.java) |
| 4. The client's first pull brings them down like any other routine; the user can edit or delete them | section 4.5 |
| 4a. Existing accounts get a new version of the set once: `users.starter_routines_version` records what each has, and on start the server upgrades the accounts below `StarterRoutines.VERSION`, one transaction each under the user's lock. Older starter routines the user never edited (version 1) are deleted (tombstones, so devices drop them); edited ones stay | [`StarterRoutineSetup.upgrade`](../backend/src/main/java/dev/ifenna/workouttracker/application/sync/StarterRoutineSetup.java), `ApplicationConfig.starterRoutineUpgrade` |
| 5. Turned off with `STARTER_ROUTINES=false`; the integration tests turn it off so change numbers start at 1 | [`ApplicationConfig.authService`](../backend/src/main/java/dev/ifenna/workouttracker/config/ApplicationConfig.java), [`StarterRoutinesIT`](../backend/src/test/java/dev/ifenna/workouttracker/adapter/web/StarterRoutinesIT.java) |

### 4.10 Personal records (server side)

When a workout is written or deleted, `SyncService.recomputeRecords` recomputes the best sets
for each exercise in it, from that exercise's full history:

- [`JdbcRecords.history`](../backend/src/main/java/dev/ifenna/workouttracker/adapter/persistence/JdbcRecords.java) loads the logged sets;
- [`domain/records/PersonalRecords.compute`](../backend/src/main/java/dev/ifenna/workouttracker/domain/records/PersonalRecords.java)
  picks the best per record type that suits the exercise type (heaviest weight, best
  estimated 1RM by the Epley formula, most reps, best set volume, longest duration, longest
  distance; listed in `RecordType`), ignoring warm-ups;
- `JdbcRecords.replace` stores them in `personal_records`.

Recomputing from history rather than comparing with the old record means deleting or editing
a workout can never leave a stale record behind. The records are stored, but the web app
doesn't show them yet.

### 4.11 Data retention

[`MaintenanceJobs.deleteExpired`](../backend/src/main/java/dev/ifenna/workouttracker/adapter/persistence/MaintenanceJobs.java)
runs hourly while the API is awake. It deletes idempotency records after 24 hours, ledger
entries after 90 days, and refresh tokens a day after they expire. The reasons for each
period are in [sync-protocol.md](sync-protocol.md) ("Idempotency: two layers").

### 4.12 Deployment and runtime

| Concern | Code |
|---|---|
| The API's image: layered jar, non-root user, class data sharing, JVM tuned for 512 MB | [`backend/Dockerfile`](../backend/Dockerfile) |
| Render service, region, health check, environment variables | [`render.yaml`](../render.yaml) |
| Runtime settings: database pool, token lifetimes, rate limits, CORS | [`application.yml`](../backend/src/main/resources/application.yml), `AuthProperties`, `RateLimitProperties` |
| Security headers for the static site; a CSP that names only the API's origin | [`client/web/headers.ts`](../client/web/headers.ts), emitted by the plugin in [`vite.config.ts`](../client/web/vite.config.ts) |
| Where the web app finds the API | [`web/config.ts`](../client/web/src/config.ts) (`VITE_API_URL`; empty means same origin, through the dev proxy) |
| CI: backend tests on Postgres, client tests, and a boot test of the image at 512 MB | [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) |

---

## 5. Where the tests are

| What | Where | Runs against |
|---|---|---|
| Domain rules (conflicts, validation, records) | `backend/src/test/java/.../domain/` | Plain JUnit, no Spring |
| Auth rotation and limits | `.../application/auth/AuthServiceTest.java`, `.../application/common/RateLimiterTest.java` | In-memory fakes |
| HTTP and SQL end to end | `.../adapter/web/*IT.java`, `.../adapter/security/RateLimitIT.java` | Real Postgres 17 via Testcontainers ([`IntegrationTest`](../backend/src/test/java/dev/ifenna/workouttracker/support/IntegrationTest.java)) |
| Layer rules | `.../architecture/ArchitectureTest.java` | ArchUnit |
| Queue, coalescing, backoff, conflicts, pull, multi-tab, token refresh | `client/sync-core/test/` | A fake server and fake IndexedDB |
| Screens and flows (sign-up, logging, routines, review) | `client/web/test/app.test.tsx` | happy-dom with a fake API |
| Client validation and helpers | `client/web/test/domain.test.ts` | Vitest |
| Whole system against a running API | [`client/sync-core/scripts/smoke.mjs`](../client/sync-core/scripts/smoke.mjs) | A real backend |

---

## 6. Known limits and next steps

- **One server instance.** Rate limits are kept in memory; several instances would each allow
  the full rate and need a shared store such as Redis.
- **Personal records aren't shown** in the web app yet (section 4.10).
- **No email verification or password reset.**
- **Workouts conflict as a whole.** Two devices editing different sets of the same workout
  still conflict, by design (section 3.3); finer merging would need per-set versions.
- **Sync is per user only.** There is no sharing between users.
