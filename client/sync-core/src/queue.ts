import {
  MAX_BATCH_BYTES,
  MAX_BATCH_MUTATIONS,
  referencesOf,
  type EntityType,
  type Operation,
  type Payload,
  type PayloadFor,
  type PushRequest,
  type PushResponse,
  type WireMutation,
} from "./protocol.js";
import { entityKey, keyOf, type EntityKey, type Env, type InflightBatch, type QueuedMutation, type SyncState } from "./model.js";

const encoder = new TextEncoder();
const byteLength = (text: string): number => encoder.encode(text).length;

export function dependenciesOf(type: EntityType, payload: Payload | null): EntityKey[] {
  return referencesOf(type, payload).map((ref) => entityKey(ref.type, ref.id));
}

/**
 * Saves the full new content of an entity locally and queues it. The entity, if it exists,
 * must be loaded into `state` (pass its key to the store).
 */
export function saveEntity<T extends EntityType>(state: SyncState, env: Env, type: T, id: string, data: PayloadFor[T]): void {
  const key = entityKey(type, id);
  const existing = state.entities.get(key);
  const serverKnows = existing !== undefined && existing.serverVersion !== null;
  const createPending = state.queue.some((m) => keyOf(m) === key && m.op === "create");
  state.entities.set(key, { type, id, data, deleted: false, serverVersion: existing?.serverVersion ?? null });
  enqueue(state, env, type, id, serverKnows || createPending ? "update" : "create", data);
}

/** Deletes an entity locally and queues the delete. The entity must be loaded. */
export function deleteEntity(state: SyncState, env: Env, type: EntityType, id: string): void {
  const key = entityKey(type, id);
  const existing = state.entities.get(key);
  if (existing === undefined) throw new Error(`${key} isn't loaded`);
  if (existing.deleted) return;
  existing.deleted = true;
  enqueue(state, env, type, id, "delete", null);
}

function enqueue(state: SyncState, env: Env, type: EntityType, id: string, op: Operation, payload: Payload | null): void {
  const key = entityKey(type, id);
  const entries = state.queue.filter((m) => keyOf(m) === key);
  const last = entries.at(-1);
  const now = env.now().toISOString();

  // Every payload is a full state, so a change that was never sent can absorb the next one.
  if (last !== undefined && last.state === "queued") {
    if (op === "update") {
      // create + update = create; update + update = update; delete + update = update (a restore).
      if (last.op === "delete") last.op = "update";
      last.payload = payload;
      last.dependsOn = dependenciesOf(type, payload);
      last.clientCreatedAt = now;
      return;
    }
    if (op === "delete") {
      if (last.op === "update") {
        last.op = "delete";
        last.payload = null;
        last.dependsOn = [];
        last.clientCreatedAt = now;
        return;
      }
      if (last.op === "delete") return;
      // create + delete: drop both, unless something queued references it. Then the server
      // gets the create and the delete, and those references point at a tombstone, which is allowed.
      const neverSynced = entries.length === 1 && (state.entities.get(key)?.serverVersion ?? null) === null;
      const referenced = state.queue.some((m) => m.dependsOn.includes(key));
      if (neverSynced && !referenced) {
        state.queue.splice(state.queue.indexOf(last), 1);
        return;
      }
    }
  }
  insert(state, {
    seq: state.meta.nextSeq++,
    mutationId: env.newId(),
    entity: type,
    op,
    entityId: id,
    payload,
    dependsOn: dependenciesOf(type, payload),
    clientCreatedAt: now,
    state: "queued",
  });
}

/** Adds a mutation, keeping the queue in `seq` order. */
export function insert(state: SyncState, m: QueuedMutation): void {
  let i = state.queue.length;
  while (i > 0 && state.queue[i - 1]!.seq > m.seq) i--;
  state.queue.splice(i, 0, m);
}

export function toWire(m: QueuedMutation, baseVersion: number | null): WireMutation {
  return {
    mutation_id: m.mutationId,
    entity: m.entity,
    op: m.op,
    entity_id: m.entityId,
    base_version: m.op === "create" ? null : baseVersion,
    client_created_at: m.clientCreatedAt,
    payload: m.payload,
  };
}

/**
 * The batch to send: the stored one if a batch is still unanswered, otherwise a new one. Null
 * when nothing can be sent. A new batch is stored in `state.inflight` and its mutations
 * become `in_flight`.
 *
 * Picks queued mutations in order, at most one per entity (so `base_version` is known) and
 * never past a parked or skipped mutation of the same entity. A mutation that references an
 * entity with an unsent create waits, unless that create is earlier in the same batch.
 */
export function nextBatch(state: SyncState, env: Env): InflightBatch | null {
  if (state.inflight !== null) return state.inflight;

  const limit = Math.max(1, Math.min(MAX_BATCH_MUTATIONS, state.meta.batchLimit));
  const envelope = byteLength(JSON.stringify({ client_id: state.meta.clientId, mutations: [] }));
  const unsentCreates = new Set(state.queue.filter((m) => m.op === "create").map(keyOf));
  const createdInBatch = new Set<EntityKey>();
  const seen = new Set<EntityKey>();
  const chosen: { m: QueuedMutation; wire: WireMutation }[] = [];
  let bytes = envelope;

  for (const m of [...state.queue]) {
    const key = keyOf(m);
    if (seen.has(key)) continue;
    seen.add(key);
    if (m.state !== "queued") continue;
    if (m.dependsOn.some((d) => unsentCreates.has(d) && !createdInBatch.has(d))) continue;

    const serverVersion = state.entities.get(key)?.serverVersion ?? null;
    if (serverVersion === null && m.op === "delete") {
      // The server never had it, so there's nothing to delete.
      state.queue.splice(state.queue.indexOf(m), 1);
      continue;
    }
    if (serverVersion === null && m.op === "update") {
      // Only possible if its create was dropped; the server needs a create.
      m.op = "create";
      unsentCreates.add(key);
    }

    const wire = toWire(m, serverVersion);
    const size = byteLength(JSON.stringify(wire)) + (chosen.length === 0 ? 0 : 1);
    if (envelope + size > MAX_BATCH_BYTES) {
      m.state = "rejected";
      m.error = { code: "too_large", message: "This change is too large to sync. Make it smaller." };
      continue;
    }
    if (bytes + size > MAX_BATCH_BYTES) break;
    chosen.push({ m, wire });
    bytes += size;
    if (m.op === "create") createdInBatch.add(key);
    if (chosen.length === limit) break;
  }

  if (chosen.length === 0) return null;
  const request: PushRequest = { client_id: state.meta.clientId, mutations: chosen.map((c) => c.wire) };
  for (const c of chosen) c.m.state = "in_flight";
  state.inflight = {
    key: env.newId(),
    body: JSON.stringify(request),
    mutationIds: chosen.map((c) => c.m.mutationId),
    attempt: 0,
    notBefore: 0,
  };
  return state.inflight;
}

/**
 * Applies a final 200 response to the stored batch. The server's ledger keeps every answer,
 * so a mutation that goes back to the queue after one gets a new `mutation_id`.
 */
export function applyResponse(state: SyncState, env: Env, batchKey: string, response: PushResponse): void {
  const batch = state.inflight;
  if (batch === null || batch.key !== batchKey) throw new Error(`No stored batch ${batchKey}`);
  const results = new Map(response.results.map((r) => [r.mutation_id, r]));

  for (const id of batch.mutationIds) {
    const m = state.queue.find((q) => q.mutationId === id);
    if (m === undefined) continue;
    const result = results.get(id);
    if (result === undefined) {
      m.state = "queued"; // the server always answers each one; just in case, send it again
      continue;
    }
    switch (result.status) {
      case "APPLIED":
      case "DUPLICATE": {
        state.queue.splice(state.queue.indexOf(m), 1);
        const entity = state.entities.get(keyOf(m));
        if (entity !== undefined && result.entity_version !== undefined) entity.serverVersion = result.entity_version;
        break;
      }
      case "CONFLICT":
        if (result.conflict.reason === "missing_reference" && waitsForLocalCreate(state, m, result.conflict.missing_ids ?? [])) {
          m.state = "queued"; // ordering will hold it back until the create has gone through
          m.mutationId = env.newId();
        } else {
          m.state = "conflict";
          m.conflict = result.conflict;
          delete m.error;
        }
        break;
      case "REJECTED":
        m.state = "rejected";
        m.error = result.error;
        delete m.conflict;
        break;
    }
  }
  state.inflight = null;
  // Grow back slowly after a 413, so the limit settles just under what the server accepts.
  state.meta.batchLimit = Math.min(MAX_BATCH_MUTATIONS, state.meta.batchLimit + 1);
}

function waitsForLocalCreate(state: SyncState, m: QueuedMutation, missingIds: string[]): boolean {
  return (
    missingIds.length > 0 &&
    missingIds.every((id) => state.queue.some((q) => q !== m && q.entityId === id && q.op === "create"))
  );
}

/**
 * After a 413: the stored batch was never applied, so its mutations go back to the queue and
 * later batches are half the size. A single mutation that is still too large is rejected.
 */
export function splitInflight(state: SyncState): void {
  const batch = state.inflight;
  if (batch === null) return;
  const members = state.queue.filter((m) => batch.mutationIds.includes(m.mutationId));
  if (members.length === 1) {
    members[0]!.state = "rejected";
    members[0]!.error = { code: "too_large", message: "This change is too large to sync. Make it smaller." };
  } else {
    for (const m of members) m.state = "queued";
  }
  state.meta.batchLimit = Math.max(1, Math.floor(members.length / 2));
  state.inflight = null;
}

/**
 * Drops the stored batch after a response that says it can never succeed as sent (400, 422).
 * Its mutations return to the queue; the server applied none of them.
 */
export function abandonInflight(state: SyncState): void {
  const batch = state.inflight;
  if (batch === null) return;
  for (const m of state.queue) if (batch.mutationIds.includes(m.mutationId)) m.state = "queued";
  state.inflight = null;
}

/** Records a failed attempt that will be retried with the same key and body. */
export function recordRetry(state: SyncState, waitMs: number, nowMs: number): void {
  if (state.inflight === null) return;
  state.inflight.attempt += 1;
  state.inflight.notBefore = nowMs + waitMs;
}
