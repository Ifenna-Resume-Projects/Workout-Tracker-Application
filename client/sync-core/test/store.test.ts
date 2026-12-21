import { describe, expect, it } from "vitest";
import { entityKey, MemoryStore, nextBatch, saveEntity } from "../src/index.js";
import { EX1, EX2, exercise, testEnv } from "./fixtures.js";

describe("MemoryStore", () => {
  it("commits what the function changed", async () => {
    const store = new MemoryStore("client-1");
    const env = testEnv();
    await store.update([entityKey("exercise", EX1)], (s) => saveEntity(s, env, "exercise", EX1, exercise()));
    expect(await store.getEntity(entityKey("exercise", EX1))).toMatchObject({ serverVersion: null });
    const queued = await store.update([], (s) => s.queue.map((m) => m.op));
    expect(queued).toEqual(["create"]);
  });

  it("writes nothing when the function throws", async () => {
    const store = new MemoryStore("client-1");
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
    const store = new MemoryStore("client-1");
    const env = testEnv();
    await store.update([entityKey("exercise", EX1)], (s) => saveEntity(s, env, "exercise", EX1, exercise()));
    const loaded = await store.update([], (s) => [...s.entities.keys()]);
    expect(loaded).toEqual([entityKey("exercise", EX1)]);
  });

  it("runs updates one at a time, in call order", async () => {
    const store = new MemoryStore("client-1");
    const env = testEnv();
    const a = store.update([], (s) => saveEntity(s, env, "exercise", EX1, exercise("A")));
    const b = store.update([], (s) => saveEntity(s, env, "exercise", EX2, exercise("B")));
    const c = store.update([], (s) => nextBatch(s, env)?.mutationIds.length);
    await Promise.all([a, b]);
    expect(await c).toBe(2);
  });

  it("doesn't let callers change stored state through returned objects", async () => {
    const store = new MemoryStore("client-1");
    const env = testEnv();
    await store.update([], (s) => saveEntity(s, env, "exercise", EX1, exercise()));
    const entity = (await store.getEntity(entityKey("exercise", EX1)))!;
    entity.deleted = true;
    expect((await store.getEntity(entityKey("exercise", EX1)))!.deleted).toBe(false);
  });
});
