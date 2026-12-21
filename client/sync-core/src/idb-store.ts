import { keyOf, type EntityKey, type LocalEntity, type SyncMeta, type SyncState } from "./model.js";
import type { EntityType } from "./protocol.js";
import { initialMeta, type SyncStore } from "./store.js";

const META = "meta";
const QUEUE = "queue";
const BATCH = "batch";
const ENTITIES = "entities";
const STORES = [META, QUEUE, BATCH, ENTITIES];

type StoredEntity = LocalEntity & { key: EntityKey };

export interface IndexedDbStoreOptions {
  name?: string;
  indexedDB?: IDBFactory;
  newId?: () => string;
}

/**
 * A SyncStore in IndexedDB. Each `update` is one readwrite transaction over every store, so
 * it is atomic and, across tabs, serialized by the browser. Inside the transaction only IDB
 * requests are awaited: waiting on anything else would let it commit early.
 */
export class IndexedDbStore implements SyncStore {
  private constructor(
    private readonly db: IDBDatabase,
    private readonly newId: () => string,
  ) {}

  static async open(options: IndexedDbStoreOptions = {}): Promise<IndexedDbStore> {
    const factory = options.indexedDB ?? globalThis.indexedDB;
    const request = factory.open(options.name ?? "workout-tracker-sync", 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore(META);
      db.createObjectStore(QUEUE, { keyPath: "seq" });
      db.createObjectStore(BATCH);
      db.createObjectStore(ENTITIES, { keyPath: "key" }).createIndex("type", "type");
    };
    const db = await done(request);
    // Let another tab upgrade the schema later instead of being blocked by this one.
    db.onversionchange = () => db.close();
    return new IndexedDbStore(db, options.newId ?? (() => crypto.randomUUID()));
  }

  close(): void {
    this.db.close();
  }

  update<T>(keys: readonly EntityKey[], fn: (state: SyncState) => T): Promise<T> {
    return this.transact(keys, "readwrite", fn, true);
  }

  read<T>(keys: readonly EntityKey[], fn: (state: SyncState) => T): Promise<T> {
    return this.transact(keys, "readonly", fn, false);
  }

  async getEntity(key: EntityKey): Promise<LocalEntity | undefined> {
    const tx = this.db.transaction(ENTITIES, "readonly");
    const stored = (await done(tx.objectStore(ENTITIES).get(key))) as StoredEntity | undefined;
    return stored === undefined ? undefined : strip(stored);
  }

  async listEntities(type: EntityType): Promise<LocalEntity[]> {
    const tx = this.db.transaction(ENTITIES, "readonly");
    const stored = (await done(tx.objectStore(ENTITIES).index("type").getAll(type))) as StoredEntity[];
    return stored.map(strip);
  }

  private async transact<T>(
    keys: readonly EntityKey[],
    mode: IDBTransactionMode,
    fn: (state: SyncState) => T,
    write: boolean,
  ): Promise<T> {
    const tx = this.db.transaction(STORES, mode);
    const finished = complete(tx);
    finished.catch(() => undefined); // handled below; this stops an early abort counting as unhandled
    try {
      const [meta, queue, inflight] = await Promise.all([
        done(tx.objectStore(META).get(META)) as Promise<SyncMeta | undefined>,
        done(tx.objectStore(QUEUE).getAll()) as Promise<SyncState["queue"]>,
        done(tx.objectStore(BATCH).get(BATCH)) as Promise<SyncState["inflight"] | undefined>,
      ]);
      const wanted = [...new Set<EntityKey>([...keys, ...queue.map(keyOf)])];
      const loaded = (await Promise.all(wanted.map((key) => done(tx.objectStore(ENTITIES).get(key))))) as (
        | StoredEntity
        | undefined
      )[];
      const entities = new Map<EntityKey, LocalEntity>();
      for (const entity of loaded) if (entity !== undefined) entities.set(entity.key, strip(entity));
      // Fill fields added after the record was first written.
      const fullMeta = meta === undefined ? initialMeta(this.newId()) : { ...initialMeta(meta.clientId), ...meta };
      const state: SyncState = { meta: fullMeta, queue, inflight: inflight ?? null, entities };

      const result = fn(state);

      if (write) {
        tx.objectStore(META).put(state.meta, META);
        const queueStore = tx.objectStore(QUEUE);
        queueStore.clear();
        for (const m of state.queue) queueStore.put(m);
        if (state.inflight === null) tx.objectStore(BATCH).delete(BATCH);
        else tx.objectStore(BATCH).put(state.inflight, BATCH);
        const entityStore = tx.objectStore(ENTITIES);
        for (const [key, entity] of state.entities) entityStore.put({ ...entity, key } satisfies StoredEntity);
      }
      await finished;
      return result;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        // already finished
      }
      await finished.catch(() => undefined);
      throw error;
    }
  }
}

function strip(stored: StoredEntity): LocalEntity {
  const { key: _key, ...entity } = stored;
  return entity;
}

function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function complete(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("Transaction aborted"));
    tx.onerror = () => reject(tx.error);
  });
}
