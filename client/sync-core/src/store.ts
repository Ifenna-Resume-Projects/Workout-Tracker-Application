import type { EntityType } from "./protocol.js";
import { keyOf, type EntityKey, type LocalEntity, type SyncMeta, type SyncState } from "./model.js";
import { MAX_BATCH_MUTATIONS } from "./protocol.js";

/**
 * Durable storage for sync state. `update` is the only way to change it: it loads the queue,
 * the stored batch, meta, every entity the queue names and the entities in `keys`, runs `fn`
 * on them, and commits whatever `fn` changed in one atomic transaction. If `fn` throws,
 * nothing is written. `fn` must be synchronous, so a transaction never waits on the network.
 */
export interface SyncStore {
  update<T>(keys: readonly EntityKey[], fn: (state: SyncState) => T): Promise<T>;
  /** Like `update`, but read-only: changes `fn` makes are not kept. */
  read<T>(keys: readonly EntityKey[], fn: (state: SyncState) => T): Promise<T>;
  getEntity(key: EntityKey): Promise<LocalEntity | undefined>;
  listEntities(type: EntityType): Promise<LocalEntity[]>;
}

export function initialMeta(clientId: string): SyncMeta {
  return { clientId, nextSeq: 1, batchLimit: MAX_BATCH_MUTATIONS, pullCursor: 0 };
}

/** A SyncStore in memory, for tests and for running without IndexedDB. */
export class MemoryStore implements SyncStore {
  private meta: SyncMeta;
  private queue: SyncState["queue"] = [];
  private inflight: SyncState["inflight"] = null;
  private readonly entities = new Map<EntityKey, LocalEntity>();
  private tail: Promise<unknown> = Promise.resolve();

  constructor(clientId: string = crypto.randomUUID()) {
    this.meta = initialMeta(clientId);
  }

  update<T>(keys: readonly EntityKey[], fn: (state: SyncState) => T): Promise<T> {
    const run = this.tail.then(() => {
      const state = this.load(keys);
      const result = fn(state);
      this.meta = state.meta;
      this.queue = state.queue;
      this.inflight = state.inflight;
      for (const [key, entity] of state.entities) this.entities.set(key, entity);
      return structuredClone(result);
    });
    this.tail = run.catch(() => undefined);
    return run;
  }

  async read<T>(keys: readonly EntityKey[], fn: (state: SyncState) => T): Promise<T> {
    await this.tail;
    return structuredClone(fn(this.load(keys)));
  }

  async getEntity(key: EntityKey): Promise<LocalEntity | undefined> {
    await this.tail;
    const entity = this.entities.get(key);
    return entity === undefined ? undefined : structuredClone(entity);
  }

  async listEntities(type: EntityType): Promise<LocalEntity[]> {
    await this.tail;
    return [...this.entities.values()].filter((e) => e.type === type).map((e) => structuredClone(e));
  }

  private load(keys: readonly EntityKey[]): SyncState {
    const wanted = new Set<EntityKey>([...keys, ...this.queue.map(keyOf)]);
    const entities = new Map<EntityKey, LocalEntity>();
    for (const key of wanted) {
      const entity = this.entities.get(key);
      if (entity !== undefined) entities.set(key, structuredClone(entity));
    }
    return {
      meta: structuredClone(this.meta),
      queue: structuredClone(this.queue),
      inflight: structuredClone(this.inflight),
      entities,
    };
  }
}
