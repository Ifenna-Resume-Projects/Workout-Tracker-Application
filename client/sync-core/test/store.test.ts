import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { entityKey, IndexedDbStore, MemoryStore, nextBatch, saveEntity, type SyncStore } from "../src/index.js";
import { EX1, EX2, exercise, testEnv } from "./fixtures.js";

const stores: [string, () => Promise<SyncStore>][] = [
  ["MemoryStore", async () => new MemoryStore("client-1")],
  ["IndexedDbStore", () => IndexedDbStore.open({ indexedDB: new IDBFactory(), newId: () => "client-1" })],
];

describe.each(stores)("%s", (_name, open) => {
  it("commits what the function changed", async () => {
    const store = await open();
    const env = testEnv();
    await store.update([entityKey("exercise", EX1)], (s) => saveEntity(s, env, "exercise", EX1, exercise()));
    expect(await store.getEntity(entityKey("exercise", EX1))).toMatchObject({ serverVersion: null });
    const queued = await store.update([], (s) => s.queue.map((m) => m.op));
    expect(queued).toEqual(["create"]);
  });

  it("writes nothing when the function throws", async () => {
    const store = await open();
    const env = testEnv();
    await expect(
      store.update([entityKey("exercise", EX1)], (s) => {
        saveEntity(s, env, "exercise", EX1, exercise());
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(await store.getEntity(entityKey("exercise", EX1))).toBeUndefined();
    expect(await store.update([], (s) => [s.queue.length, s.meta.nextSeq])).toEqual([0, 1]);
  });

  it("loads every entity the queue names, so batches know their versions", async () => {
    const store = await open();
    const env = testEnv();
    await store.update([entityKey("exercise", EX1)], (s) => saveEntity(s, env, "exercise", EX1, exercise()));
    const loaded = await store.update([], (s) => [...s.entities.keys()]);
    expect(loaded).toEqual([entityKey("exercise", EX1)]);
  });

  it("runs updates one at a time, in call order", async () => {
    const store = await open();
    const env = testEnv();
    const a = store.update([], (s) => saveEntity(s, env, "exercise", EX1, exercise("A")));
    const b = store.update([], (s) => saveEntity(s, env, "exercise", EX2, exercise("B")));
    const c = store.update([], (s) => nextBatch(s, env)?.mutationIds.length);
    await Promise.all([a, b]);
    expect(await c).toBe(2);
  });

  it("keeps nothing a read changes", async () => {
    const store = await open();
    const env = testEnv();
    await store.read([], (s) => saveEntity(s, env, "exercise", EX1, exercise()));
    expect(await store.getEntity(entityKey("exercise", EX1))).toBeUndefined();
    expect(await store.update([], (s) => s.queue.length)).toBe(0);
  });

  it("lists entities by type and keeps the stored batch", async () => {
    const store = await open();
    const env = testEnv();
    await store.update([], (s) => {
      saveEntity(s, env, "exercise", EX1, exercise("A"));
      saveEntity(s, env, "exercise", EX2, exercise("B"));
      nextBatch(s, env);
    });
    expect((await store.listEntities("exercise")).map((e) => e.id).sort()).toEqual([EX1, EX2]);
    expect(await store.listEntities("workout")).toEqual([]);
    const batch = await store.update([], (s) => s.inflight);
    expect(batch?.mutationIds).toHaveLength(2);
    expect(await store.update([], (s) => s.meta)).toEqual({ clientId: "client-1", nextSeq: 3, batchLimit: 100, pullCursor: 0 });
  });

  it("doesn't let callers change stored state through returned objects", async () => {
    const store = await open();
    const env = testEnv();
    await store.update([], (s) => saveEntity(s, env, "exercise", EX1, exercise()));
    const entity = (await store.getEntity(entityKey("exercise", EX1)))!;
    entity.deleted = true;
    expect((await store.getEntity(entityKey("exercise", EX1)))!.deleted).toBe(false);
  });
});

describe("IndexedDbStore across tabs", () => {
  it("serializes updates from two connections, so neither is lost", async () => {
    const factory = new IDBFactory();
    const tab1 = await IndexedDbStore.open({ indexedDB: factory, newId: () => "client-1" });
    const tab2 = await IndexedDbStore.open({ indexedDB: factory, newId: () => "client-2" });
    const env = testEnv();
    await Promise.all([
      tab1.update([], (s) => saveEntity(s, env, "exercise", EX1, exercise("A"))),
      tab2.update([], (s) => saveEntity(s, env, "exercise", EX2, exercise("B"))),
    ]);
    const queue = await tab1.update([], (s) => s.queue.map((m) => [m.seq, m.entityId]));
    expect(queue).toEqual([
      [1, EX1],
      [2, EX2],
    ]);
    expect(await tab2.update([], (s) => s.meta.clientId)).toBe("client-1");
  });
});

describe("IndexedDbStore upgrades", () => {
  it("fills meta fields that older records don't have", async () => {
    const factory = new IDBFactory();
    const store = await IndexedDbStore.open({ indexedDB: factory, newId: () => "client-1" });
    await store.update([], () => undefined);
    // Write meta the way the first release did, without pullCursor.
    await new Promise<void>((resolve, reject) => {
      const request = factory.open("workout-tracker-sync", 1);
      request.onsuccess = () => {
        const tx = request.result.transaction("meta", "readwrite");
        tx.objectStore("meta").put({ clientId: "client-1", nextSeq: 5, batchLimit: 100 }, "meta");
        tx.oncomplete = () => {
          request.result.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
    });
    expect(await store.read([], (s) => s.meta)).toEqual({ clientId: "client-1", nextSeq: 5, batchLimit: 100, pullCursor: 0 });
  });
});
