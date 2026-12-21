# Sync protocol

How offline changes reach the server, and what happens when two devices disagree. The
request and response shapes are in [api/openapi.yaml](api/openapi.yaml); this document
holds the rules. Where they disagree, this document wins, and the schema needs fixing.

Phase 1 covers the push direction only. Pulling changes made on other devices is
[Phase 2](#phase-2-and-open-questions), but the schema already supports it.

## Principles

1. **The device is the source of truth for what the user did; the server decides order.**
   Device clocks are wrong often enough that no rule depends on them.
2. **Nothing the user logged is lost silently.** When automatic resolution would discard
   someone's data, the server reports a conflict and the user decides.
3. **Every mutation takes effect at most once,** however often it is retried.
4. **Conflicts are rare and handled per aggregate.** One person rarely edits the same workout
   on two devices, so a simple, explainable rule beats field-level merging.

## Data model for sync

**Aggregates.** An exercise (custom only), a routine, or a workout is synced as a whole. A
workout's exercises and sets are part of it, not separate entities. An update sends the full
new state and replaces the old one. This keeps conflicts at the level the user thinks about
("my Tuesday workout") and makes coalescing queued edits trivial.

**IDs.** Clients generate UUIDs for aggregates and for sets. They are never renumbered, so a
device can reference something it created before the server has seen it. Set IDs stay the same
across edits, so personal records and the UI can point at a set.

**Versions.** Each aggregate has an integer `version`, starting at 1 and increasing by 1 on
every applied change, including a delete. A mutation names the version it was based on.

**Tombstones.** Deleting an aggregate sets `deleted_at` and removes its child rows. The root
row stays, so other devices can learn of the deletion and so an older offline edit is detected
as a conflict instead of recreating the entity.

**Built-in exercises** have no owner. Clients can't create, change or delete them. They come
from `GET /api/v1/catalog/exercises`, not the change feed. Their IDs are fixed by migration
`V3__builtin_exercise_catalog.sql`, so they are the same on every server.

## The endpoint

`POST /api/v1/sync/mutations` with a bearer token and a required `Idempotency-Key` header.

```json
{
  "client_id": "6f1c2a90-1b7e-4c55-9d1e-2f0b8a7c3d11",
  "mutations": [
    {
      "mutation_id": "01938a2e-7c1f-7b3a-9d4e-000000000002",
      "entity": "workout",
      "op": "update",
      "entity_id": "9a3c5e7f-1b2d-4f6a-8c0e-2a4c6e8f0b02",
      "base_version": 3,
      "client_created_at": "2026-12-20T19:15:00+00:00",
      "payload": { "name": "Push day", "exercises": [ ... ] }
    }
  ]
}
```

| `op` | `base_version` | `payload` |
|---|---|---|
| `create` | `null` | Required |
| `update` | The version the client edited | Required, full replacement |
| `delete` | The version the client last saw | `null` |

Limits: 100 mutations and 1 MiB per request.

The response is `200` whenever every mutation was decided, even if some conflicted. It has
one result per mutation, in request order:

```json
{
  "server_time": "2026-12-20T19:15:03Z",
  "results": [
    { "mutation_id": "…01", "status": "DUPLICATE", "entity_version": 1 },
    { "mutation_id": "…02", "status": "APPLIED",   "entity_version": 4 },
    { "mutation_id": "…03", "status": "CONFLICT",
      "conflict": { "reason": "version_mismatch", "server_version": 5, "server_entity": { … } } },
    { "mutation_id": "…04", "status": "REJECTED",
      "error": { "code": "invalid_payload", "message": "…", "path": "/exercises/0/sets/1/reps" } }
  ]
}
```

| Status | Meaning | Client action |
|---|---|---|
| `APPLIED` | Took effect now | Remove from queue; record `entity_version` |
| `DUPLICATE` | Took effect on an earlier attempt | Same as `APPLIED` |
| `CONFLICT` | Valid, but the server state has moved on | Park it; resolve as below |
| `REJECTED` | Can never apply as sent | Park it; show the error; never retry unchanged |

`REJECTED` is a fourth status beyond the three in the original brief. Without it, an invalid
payload would either be reported as a conflict, which the user can't resolve by choosing a
version, or block the queue forever.

### Validation tiers

- **Envelope** (`mutation_id`, `entity`, `op`, `entity_id`, `base_version`, payload present
  or null as the table requires): an error fails the whole request with `400`. These errors
  mean a client bug, and sync-core checks them before queueing, so this should never happen.
- **Payload** (field values, lengths, which set values an exercise type needs): an error
  gives that mutation `REJECTED` with a JSON Pointer `path`. Other mutations proceed.

## How the server decides each mutation

Each mutation runs in its own transaction, in request order:

1. **Lock the user.** `SELECT … FROM users WHERE id = $1 FOR UPDATE`. This serializes all sync
   writes for one user, so the version checks below can't race, and gives the pull cursor a
   gap-free commit order. Different users never wait on each other.
2. **Check the ledger.** Look up `(user_id, mutation_id)` in `sync_mutations`.
   - Found, same payload hash: return the stored result, reporting `APPLIED` as `DUPLICATE`.
   - Found, different hash: `REJECTED` with `mutation_id_reused`. Not stored.
3. **Decide** using the rules below, against the current row (tombstones included).
4. **Write** the entity and its children, recompute affected personal records, and
   increment `users.change_seq` and store it on the aggregate.
5. **Record** the outcome in `sync_mutations`, in the same transaction as the write. Commit.

Because steps 4 and 5 commit together, a crash can't apply a mutation without recording it.

If a mutation fails unexpectedly (a database error, not a rule), that transaction rolls back,
processing stops, and the response is `500`, or `503` if the database is unreachable. Mutations
before it stay committed, and a retry reports them as `DUPLICATE`.

### Conflict rules

`current` is the server's row for `entity_id` owned by this user, possibly a tombstone.

| Operation | Server state | Outcome |
|---|---|---|
| create | none | `APPLIED`, version 1 |
| create | exists, this user's (live or tombstone) | `CONFLICT already_exists` with `server_entity` |
| create | ID used by another user or a built-in | `REJECTED id_taken` |
| update | none | `CONFLICT not_found` |
| update | live, `base_version` = `version` | `APPLIED`, version + 1 |
| update | live, versions differ | `CONFLICT version_mismatch` with `server_entity` |
| update | tombstone, `base_version` = `version` | `APPLIED`, version + 1: **restores** it |
| update | tombstone, versions differ | `CONFLICT deleted` with `server_version` |
| delete | none | `APPLIED` with no `entity_version` (deletes converge) |
| delete | already a tombstone | `APPLIED`, version unchanged |
| delete | live, `base_version` = `version` | `APPLIED`, tombstone, version + 1 |
| delete | live, versions differ | `CONFLICT version_mismatch`: it changed since this device saw it |
| any | built-in exercise | `REJECTED read_only` |

Rules that apply on top of the table:

- **References.** A routine or workout may reference exercises (and a workout a routine) that
  are built-in or the user's own, **including tombstoned ones**: history must not be lost
  because an exercise was deleted on another device. A reference to an ID the server doesn't
  know gives `CONFLICT missing_reference` with `missing_ids`. Usually that means its create
  hasn't arrived yet. sync-core prevents this by ordering (below).
- **Exercise names** are unique per user, ignoring case. Two devices creating "Squat" offline
  gives the second `CONFLICT duplicate_name` with the existing exercise as `server_entity`.
- **An exercise's type is fixed once it has logged sets**, because old sets would no longer
  match it. Changing it is `REJECTED invalid_payload` at `/exercise_type`.
- **Set IDs are global.** A set ID already used by another workout is `REJECTED id_taken`, with
  the set's path. Clients must generate a new UUID for every new set, including copies.
- **Payloads are strict.** An unknown field is `REJECTED invalid_payload`, so a typo is caught
  rather than silently dropped. A missing nullable field counts as `null`.
- **Personal records** are derived on the server inside the same transaction. Clients never
  send them, so they can't conflict.
- `client_created_at` is checked for format and otherwise ignored. It never changes an outcome.
- Times in responses are UTC, such as `2026-12-20T17:00:00Z`, whatever offset the client sent.

## Idempotency: two layers

| Layer | Scope | Stored in | Kept for | Purpose |
|---|---|---|---|---|
| `Idempotency-Key` header | One HTTP request | `idempotency_records` | 24 hours | Return the identical response to a retried request without redoing work |
| `mutation_id` | One mutation, in any batch | `sync_mutations` | 90 days | Correctness: at most one effect per mutation |

The ledger is what guarantees correctness. The key is a cheaper fast path and the standard
contract HTTP clients expect.

**Key handling:**

1. Hash the method, path and raw body with SHA-256.
2. Insert `(user_id, key, hash, state = 'in_progress', locked_until = now() + 2 minutes)`.
3. If a row already exists:
   - `completed`, same hash: return the stored status and body with `Idempotent-Replayed: true`.
   - Different hash: `422`.
   - `in_progress` and `locked_until` in the future: `409` with `Retry-After: 2`.
   - `in_progress` and `locked_until` passed: the earlier request died. Take the key over with
     `UPDATE … WHERE locked_until < now()`. The condition ensures only one request takes it over.
4. After the last mutation, store the response and set `state = 'completed'`.
5. If the request fails, delete the in-progress row so a retry runs at once.

Only `200` responses are stored. A `4xx` for a bad request isn't cached, because the body is
unchanged on retry and gives the same answer anyway.

**After retention.** Expired keys simply allow a new run, which the ledger answers. A mutation
older than the 90-day ledger is still safe, though less informative: an update or delete is
checked against its `base_version` and so can't apply twice, and a create finds the entity
already there (`already_exists`).

## Client rules (sync-core)

These belong in `client/sync-core/`, which must stay free of React so it can be tested alone.

### Queue

- Every local change is written to IndexedDB **in the same transaction** as the change to the
  local copy of the entity, as a mutation with a fresh `mutation_id`.
- Mutations for one `entity_id` are sent strictly in order.
- Each mutation records the entity IDs it references (`depends_on`). It isn't sent until each
  of those is synced or earlier in the same batch.
- **A mutation that goes back to the queue after the server answered it gets a new
  `mutation_id`.** This happens, for example, after a `missing_reference` that waits for a
  local create. The ledger keeps every answer, so resending a changed payload under the old
  ID would be `REJECTED mutation_id_reused`.
- **`base_version` is filled in when the batch is built,** from the entity's last known server
  version. This lets offline edits chain: after an update is `APPLIED` as version 4, the next
  queued update is sent with `base_version: 4`.

### Coalescing

Mutations that have **never been sent** can be merged, since every payload is a full state:

| Queued | New change | Result |
|---|---|---|
| create | update | one create with the new payload |
| create | delete | both dropped (the server never knew) |
| update | update | one update with the new payload |
| update | delete | one delete |

A mutation that has been sent is frozen until a response arrives, even if the request failed,
because the server may have applied it.

### Batches and retries

- A batch is up to 100 sendable mutations in queue order, skipping parked ones and anything
  that depends on them.
- A batch gets a new `Idempotency-Key`. **Its body is stored with the key** and resent
  byte-for-byte on every retry until a response is final.
- Retry the same body and key on: network errors, timeouts, `408`, `409`, `429`, `500`, `502`,
  `503`, `504`. After `401`, refresh the token, then retry the same way.
- Don't retry unchanged on `400`, `413` (split it and use new keys) or `422`. Stop syncing and
  report a client bug.
- After a `413`, the batch size limit is halved. It then grows by one after each successful
  batch, so it settles just below what the server accepts.

### Backoff

```
delay(attempt) = random(0, min(5 minutes, 2 seconds × 2^attempt))   // "full jitter"
wait           = max(delay(attempt), Retry-After if present)
```

The attempt count resets after any `200`. A sync starts at once, whatever the backoff, when the
app opens, when the device comes back online, when the page becomes visible, and 2 seconds after
the last local change.

### Cold starts

The backend runs on Render's free tier, which sleeps after about 15 minutes without traffic and
can take up to a minute to wake. The database is on Neon's free tier, which also scales to zero.

- The sync request timeout is **90 seconds**, so a cold start isn't mistaken for a failure.
- When the app opens with a non-empty queue, sync-core first calls `GET /api/v1/health`, which
  doesn't touch the database, to start waking the server.
- The server answers `503` with `Retry-After` when it can't get a database connection in time,
  rather than holding the request open.

### Conflict states

Each mutation is in one state:

```
queued ──send──▶ in_flight ──APPLIED / DUPLICATE──▶ (removed)
   ▲                 │
   │                 ├──CONFLICT──▶ conflict  (parked; waits for the user)
   │                 ├──REJECTED──▶ rejected  (parked; waits for the user)
   └──backoff────────┴──retryable error──▶ waiting
```

The UI reads a derived state per entity: `synced`, `pending` (something queued or in flight),
`conflict` or `rejected`. Only the last two need the user.

### Resolving conflicts

sync-core exposes these choices. Each one either removes the parked mutation or replaces it
with a new mutation that has a new `mutation_id`.

| Reason | Choices |
|---|---|
| `version_mismatch` | **Keep theirs**: drop local change, store `server_entity` locally. **Keep mine**: resend the local payload with `base_version = server_version`. **Keep both** (workouts only): save the local version as a new workout with new IDs. |
| `deleted` | **Discard** the local change. **Restore**: resend as an update with `base_version = server_version`. |
| `not_found` | **Recreate**: send as a create. **Discard.** |
| `already_exists` | Treated as `version_mismatch` against `server_entity`. |
| `duplicate_name` | **Rename** the local exercise. **Use the existing one**: rewrite queued mutations to reference its ID, then drop the create. |
| `missing_reference` | Waits automatically while the referenced entity's own mutation is queued. If that one is discarded, the user picks a replacement exercise. |

Data is never discarded without the user choosing it.

## Pull

`GET /api/v1/sync/changes?cursor=<n>&limit=<m>` returns the user's own aggregates whose
`change_seq` is above the cursor, oldest change first. Each one appears once, with its full
current state, and tombstones are included. Built-in exercises are not included.

```json
{
  "changes": [
    { "entity": "workout", "change_seq": 41,
      "state": { "id": "…", "version": 3, "deleted": false, "updated_at": "…", "data": { … } } }
  ],
  "cursor": 41,
  "has_more": false,
  "server_time": "2026-12-21T10:00:00Z"
}
```

- **The cursor never skips a change.** Sync writes lock the user's row and take the next
  `change_seq` while holding it, so one user's writes commit in `change_seq` order. Once a
  reader sees N, every change below N is already visible.
- **Paging.** `limit` defaults to 200, with a maximum of 500. Repeat with the returned
  `cursor` while `has_more` is true. An empty page returns the cursor unchanged.
- **Repeats are harmless.** An aggregate written while a page is read may arrive with newer
  content than its `change_seq` says. It arrives again under its new `change_seq`. A device's
  own pushes also come back. Clients keep whichever version is higher.

### Client rules for pull

- Pull after pushing, so the device's own changes are already on the server.
- **Never overwrite a local entity that has queued or parked mutations.** Those changes are
  newer from this device's point of view. Their conflicts, if any, come from the push.
- Otherwise store the server's state when its version is at least the local `serverVersion`.
- Save the new cursor in the same transaction as the entities it covers, so a crash can
  replay a page but never skip one.

## Phase 2 and open questions

- **Retention jobs** for `idempotency_records` (expired) and `sync_mutations` (over 90 days).
- **Large accounts.** Rewriting a workout's sets on every edit is simple and fine at the sizes
  expected. If profiling shows otherwise, update sets by ID and delete only removed ones.
- **Built-in catalog changes** need their own feed, since built-ins have no owner.
