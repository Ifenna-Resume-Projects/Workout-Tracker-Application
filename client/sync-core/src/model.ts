import type { Conflict, EntityType, MutationError, Operation, Payload } from "./protocol.js";

/** `"<type>:<id>"`, for example `"exercise:9a3c…"`. IDs are UUIDs, so this can't collide. */
export type EntityKey = `${EntityType}:${string}`;

export function entityKey(type: EntityType, id: string): EntityKey {
  return `${type}:${id}`;
}

export function keyOf(m: { entity: EntityType; entityId: string }): EntityKey {
  return entityKey(m.entity, m.entityId);
}

/** The device's copy of one aggregate. */
export interface LocalEntity {
  type: EntityType;
  id: string;
  /** Last known content. Kept when the entity is deleted, so it can be restored. */
  data: Payload | null;
  deleted: boolean;
  /** The last version the server confirmed, or null if the server has never had it. */
  serverVersion: number | null;
}

/**
 * - `queued`: never applied anywhere, so it can still be merged with later changes.
 * - `in_flight`: part of the stored batch. Frozen until that batch gets a final answer.
 * - `conflict` and `rejected`: parked until the user picks a resolution.
 */
export type MutationState = "queued" | "in_flight" | "conflict" | "rejected";

export interface QueuedMutation {
  /** Queue order. Unique, increasing. */
  seq: number;
  mutationId: string;
  entity: EntityType;
  op: Operation;
  entityId: string;
  payload: Payload | null;
  /** Entities the payload references. It isn't sent while any of them has an unsent create. */
  dependsOn: EntityKey[];
  clientCreatedAt: string;
  state: MutationState;
  conflict?: Conflict;
  error?: MutationError;
}

/** A sent batch. Its body is resent byte for byte, with the same key, until the answer is final. */
export interface InflightBatch {
  key: string;
  body: string;
  mutationIds: string[];
  /** Failed attempts so far, for backoff. */
  attempt: number;
  /** Epoch ms before which it shouldn't be retried. */
  notBefore: number;
}

export interface SyncMeta {
  clientId: string;
  nextSeq: number;
  /** Halved after a 413, then raised by one after each successful batch. */
  batchLimit: number;
  /** The last change_seq pulled from the server. */
  pullCursor: number;
}

/**
 * What one atomic store transaction works on. `entities` holds only a loaded subset: every
 * entity the queue names, plus any the caller asked for.
 */
export interface SyncState {
  meta: SyncMeta;
  queue: QueuedMutation[];
  inflight: InflightBatch | null;
  entities: Map<EntityKey, LocalEntity>;
}

export interface Env {
  now(): Date;
  /** A new random UUID. */
  newId(): string;
}

export const defaultEnv: Env = {
  now: () => new Date(),
  newId: () => crypto.randomUUID(),
};

export type EntityStatus = "synced" | "pending" | "conflict" | "rejected";

/** What the UI shows for one entity. Only `conflict` and `rejected` need the user. */
export function entityStatus(state: SyncState, key: EntityKey): EntityStatus {
  let status: EntityStatus = "synced";
  for (const m of state.queue) {
    if (keyOf(m) !== key) continue;
    if (m.state === "conflict" || m.state === "rejected") return m.state;
    status = "pending";
  }
  return status;
}

/** Mutations waiting for the user, in queue order. */
export function parked(state: SyncState): QueuedMutation[] {
  return state.queue.filter((m) => m.state === "conflict" || m.state === "rejected");
}
