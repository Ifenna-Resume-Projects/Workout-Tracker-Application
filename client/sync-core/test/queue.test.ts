import { describe, expect, it } from "vitest";
import {
  abandonInflight,
  applyResponse,
  deleteEntity,
  entityKey,
  entityStatus,
  MAX_BATCH_BYTES,
  nextBatch,
  recordRetry,
  saveEntity,
  splitInflight,
  type MutationResult,
  type SyncState,
} from "../src/index.js";
import { emptyState, EX1, EX2, exercise, sent, testEnv, W1, workout } from "./fixtures.js";

const ok = (state: SyncState, results: MutationResult[]) =>
  applyResponse(state, testEnv(), state.inflight!.key, { results, server_time: "2026-12-20T10:00:00Z" });

const applied = (id: string, version: number): MutationResult => ({ mutation_id: id, status: "APPLIED", entity_version: version });

/** A state where EX1 exists on the server at `version`, with nothing queued. */
function synced(version = 1): SyncState {
  const state = emptyState();
  state.entities.set(entityKey("exercise", EX1), {
    type: "exercise",
    id: EX1,
    data: exercise(),
    deleted: false,
    serverVersion: version,
  });
  return state;
}

describe("local changes", () => {
  it("queues a create for a new entity, with its references", () => {
    const state = emptyState();
    const env = testEnv();
    saveEntity(state, env, "workout", W1, workout());
    expect(state.queue).toMatchObject([{ seq: 1, op: "create", entityId: W1, dependsOn: [`exercise:${EX1}`], state: "queued" }]);
    expect(state.entities.get(entityKey("workout", W1))).toMatchObject({ deleted: false, serverVersion: null });
  });

  it("merges create + update into one create with the new payload", () => {
    const state = emptyState();
    const env = testEnv();
    saveEntity(state, env, "exercise", EX1, exercise("Squat"));
    saveEntity(state, env, "exercise", EX1, exercise("Back squat"));
    expect(state.queue).toHaveLength(1);
    expect(state.queue[0]).toMatchObject({ op: "create", payload: { name: "Back squat" } });
  });

  it("drops create + delete, since the server never knew", () => {
    const state = emptyState();
    const env = testEnv();
    saveEntity(state, env, "exercise", EX1, exercise());
    deleteEntity(state, env, "exercise", EX1);
    expect(state.queue).toEqual([]);
    expect(state.entities.get(entityKey("exercise", EX1))).toMatchObject({ deleted: true, serverVersion: null });
  });

  it("keeps create + delete when a queued workout references it", () => {
    const state = emptyState();
    const env = testEnv();
    saveEntity(state, env, "exercise", EX1, exercise());
    saveEntity(state, env, "workout", W1, workout(EX1));
    deleteEntity(state, env, "exercise", EX1);
    expect(state.queue.map((m) => `${m.entity}:${m.op}`)).toEqual(["exercise:create", "workout:create", "exercise:delete"]);
  });

  it("merges update + update and update + delete", () => {
    const state = synced();
    const env = testEnv();
    saveEntity(state, env, "exercise", EX1, exercise("A"));
    saveEntity(state, env, "exercise", EX1, exercise("B"));
    expect(state.queue).toMatchObject([{ op: "update", payload: { name: "B" } }]);
    deleteEntity(state, env, "exercise", EX1);
    expect(state.queue).toMatchObject([{ op: "delete", payload: null }]);
    saveEntity(state, env, "exercise", EX1, exercise("C"));
    expect(state.queue).toMatchObject([{ op: "update", payload: { name: "C" } }]);
  });

  it("never merges into a mutation that has been sent", () => {
    const state = synced();
    const env = testEnv();
    saveEntity(state, env, "exercise", EX1, exercise("A"));
    nextBatch(state, env);
    saveEntity(state, env, "exercise", EX1, exercise("B"));
    expect(state.queue.map((m) => [m.state, m.op])).toEqual([
      ["in_flight", "update"],
      ["queued", "update"],
    ]);
  });

  it("queues an update, not a create, while the entity's create is in flight", () => {
    const state = emptyState();
    const env = testEnv();
    saveEntity(state, env, "exercise", EX1, exercise("A"));
    nextBatch(state, env);
    saveEntity(state, env, "exercise", EX1, exercise("B"));
    expect(state.queue[1]).toMatchObject({ op: "update", state: "queued" });
  });
});

describe("batches", () => {
  it("fills base_version when the batch is built, so offline edits chain", () => {
    const state = synced(3);
    const env = testEnv();
    saveEntity(state, env, "exercise", EX1, exercise("A"));
    const first = nextBatch(state, env)!;
    saveEntity(state, env, "exercise", EX1, exercise("B"));
    expect(sent(first.body).mutations).toMatchObject([{ op: "update", base_version: 3 }]);

    ok(state, [applied(first.mutationIds[0]!, 4)]);
    const second = nextBatch(state, env)!;
    expect(sent(second.body).mutations).toMatchObject([{ op: "update", base_version: 4, payload: { name: "B" } }]);
  });

  it("sends at most one mutation per entity, in order", () => {
    const state = emptyState();
    const env = testEnv();
    saveEntity(state, env, "exercise", EX1, exercise("A"));
    nextBatch(state, env);
    saveEntity(state, env, "exercise", EX1, exercise("B"));
    saveEntity(state, env, "exercise", EX2, exercise("C"));
    ok(state, [{ mutation_id: state.inflight!.mutationIds[0]!, status: "DUPLICATE", entity_version: 1 }]);
    const batch = nextBatch(state, env)!;
    expect(sent(batch.body).mutations.map((m) => [m.entity_id, m.op, m.base_version])).toEqual([
      [EX1, "update", 1],
      [EX2, "create", null],
    ]);
  });

  it("sends a dependency's create earlier in the same batch", () => {
    const state = emptyState();
    const env = testEnv();
    saveEntity(state, env, "exercise", EX1, exercise());
    saveEntity(state, env, "workout", W1, workout(EX1));
    const batch = nextBatch(state, env)!;
    expect(sent(batch.body).mutations.map((m) => m.entity)).toEqual(["exercise", "workout"]);
  });

  it("holds back anything that references a parked create", () => {
    const state = emptyState();
    const env = testEnv();
    saveEntity(state, env, "exercise", EX1, exercise());
    saveEntity(state, env, "workout", W1, workout(EX1));
    saveEntity(state, env, "exercise", EX2, exercise("Bench"));
    const [ex, wk, ex2] = nextBatch(state, env)!.mutationIds;
    ok(state, [
      {
        mutation_id: ex!,
        status: "CONFLICT",
        conflict: { reason: "duplicate_name", server_version: 2, server_entity: null },
      },
      {
        mutation_id: wk!,
        status: "CONFLICT",
        conflict: { reason: "missing_reference", server_version: null, server_entity: null, missing_ids: [EX1] },
      },
      applied(ex2!, 1),
    ]);
    // The workout waits on the exercise instead of being parked on its own. The server has
    // recorded an answer for its mutation ID, so the resend needs a new one.
    expect(state.queue[1]!.mutationId).not.toBe(wk);
    expect(state.queue.map((m) => [m.entity, m.state])).toEqual([
      ["exercise", "conflict"],
      ["workout", "queued"],
    ]);
    expect(nextBatch(state, env)).toBeNull();
    expect(entityStatus(state, entityKey("workout", W1))).toBe("pending");
    expect(entityStatus(state, entityKey("exercise", EX1))).toBe("conflict");
    expect(entityStatus(state, entityKey("exercise", EX2))).toBe("synced");
  });

  it("parks missing_reference when nothing local will create the reference", () => {
    const state = emptyState();
    const env = testEnv();
    saveEntity(state, env, "workout", W1, workout(EX2));
    const [id] = nextBatch(state, env)!.mutationIds;
    ok(state, [
      {
        mutation_id: id!,
        status: "CONFLICT",
        conflict: { reason: "missing_reference", server_version: null, server_entity: null, missing_ids: [EX2] },
      },
    ]);
    expect(state.queue[0]).toMatchObject({ state: "conflict", conflict: { reason: "missing_reference" } });
  });

  it("parks a rejected mutation with its error", () => {
    const state = emptyState();
    const env = testEnv();
    saveEntity(state, env, "exercise", EX1, exercise());
    const [id] = nextBatch(state, env)!.mutationIds;
    ok(state, [{ mutation_id: id!, status: "REJECTED", error: { code: "invalid_payload", message: "bad", path: "/name" } }]);
    expect(state.queue[0]).toMatchObject({ state: "rejected", error: { code: "invalid_payload" } });
    expect(nextBatch(state, env)).toBeNull();
  });

  it("returns the stored batch unchanged until it has a final answer", () => {
    const state = emptyState();
    const env = testEnv();
    saveEntity(state, env, "exercise", EX1, exercise());
    const first = nextBatch(state, env)!;
    recordRetry(state, 4000, 1_000);
    saveEntity(state, env, "exercise", EX2, exercise("Bench"));
    const again = nextBatch(state, env)!;
    expect(again.key).toBe(first.key);
    expect(again.body).toBe(first.body);
    expect(again).toMatchObject({ attempt: 1, notBefore: 5_000 });
  });

  it("caps a batch at 100 mutations", () => {
    const state = emptyState();
    const env = testEnv();
    for (let i = 0; i < 130; i++) saveEntity(state, env, "exercise", env.newId(), exercise(`E${i}`));
    expect(nextBatch(state, env)!.mutationIds).toHaveLength(100);
  });

  it("keeps a batch under the byte limit, and rejects one change that alone is too big", () => {
    const state = emptyState();
    const env = testEnv();
    const big = (n: number) => ({ ...exercise(`E${n}`), name: "x".repeat(300_000) + n });
    for (let i = 0; i < 4; i++) saveEntity(state, env, "exercise", env.newId(), big(i));
    saveEntity(state, env, "exercise", EX1, { ...exercise(), name: "y".repeat(MAX_BATCH_BYTES) });
    const batch = nextBatch(state, env)!;
    expect(new TextEncoder().encode(batch.body).length).toBeLessThanOrEqual(MAX_BATCH_BYTES);
    expect(batch.mutationIds).toHaveLength(3);
    abandonInflight(state);
    state.queue.splice(0, 4);
    expect(nextBatch(state, env)).toBeNull();
    expect(state.queue[0]).toMatchObject({ entityId: EX1, state: "rejected", error: { code: "too_large" } });
  });

  it("halves the batch after a 413 and grows it back by one after each success", () => {
    const state = emptyState();
    const env = testEnv();
    for (let i = 0; i < 10; i++) saveEntity(state, env, "exercise", env.newId(), exercise(`E${i}`));
    nextBatch(state, env);
    splitInflight(state);
    expect(state.meta.batchLimit).toBe(5);
    expect(state.queue.every((m) => m.state === "queued")).toBe(true);
    const batch = nextBatch(state, env)!;
    expect(batch.mutationIds).toHaveLength(5);
    ok(state, batch.mutationIds.map((id) => applied(id, 1)));
    expect(state.meta.batchLimit).toBe(6);
  });

  it("rejects a single mutation that still gets 413", () => {
    const state = emptyState();
    const env = testEnv();
    saveEntity(state, env, "exercise", EX1, exercise());
    nextBatch(state, env);
    splitInflight(state);
    expect(state.queue[0]).toMatchObject({ state: "rejected", error: { code: "too_large" } });
  });

  it("drops a queued delete of something the server never had", () => {
    const state = emptyState();
    const env = testEnv();
    saveEntity(state, env, "exercise", EX1, exercise());
    nextBatch(state, env);
    deleteEntity(state, env, "exercise", EX1);
    // The create is answered with something other than success, then discarded elsewhere:
    abandonInflight(state);
    state.queue.shift();
    expect(nextBatch(state, env)).toBeNull();
    expect(state.queue).toEqual([]);
  });

  it("re-queues a mutation the response didn't mention", () => {
    const state = emptyState();
    const env = testEnv();
    saveEntity(state, env, "exercise", EX1, exercise());
    nextBatch(state, env);
    ok(state, []);
    expect(state.queue[0]!.state).toBe("queued");
    expect(state.inflight).toBeNull();
  });

  it("refuses a response for a batch that isn't stored", () => {
    const state = emptyState();
    expect(() => applyResponse(state, testEnv(), "nope", { results: [], server_time: "" })).toThrow(/No stored batch/);
  });

  it("records the tombstone version after an applied delete", () => {
    const state = synced(2);
    const env = testEnv();
    deleteEntity(state, env, "exercise", EX1);
    const batch = nextBatch(state, env)!;
    expect(sent(batch.body).mutations[0]).toMatchObject({ op: "delete", base_version: 2, payload: null });
    ok(state, [applied(batch.mutationIds[0]!, 3)]);
    expect(state.entities.get(entityKey("exercise", EX1))).toMatchObject({ deleted: true, serverVersion: 3 });
    expect(state.queue).toEqual([]);
  });
});
