import { describe, expect, it } from "vitest";
import {
  applyResponse,
  choicesFor,
  entityKey,
  nextBatch,
  resolve,
  ResolutionError,
  saveEntity,
  deleteEntity,
  type Conflict,
  type Env,
  type MutationResult,
  type SyncState,
  type WorkoutPayload,
} from "../src/index.js";
import { emptyState, EX1, EX2, exercise, sent, testEnv, W1, workout } from "./fixtures.js";

function answer(state: SyncState, results: (id: string) => MutationResult[]): void {
  applyResponse(state, testEnv(), state.inflight!.key, { results: results(state.inflight!.mutationIds[0]!), server_time: "" });
}

function conflictOn(state: SyncState, env: Env, conflict: Conflict): string {
  nextBatch(state, env);
  const id = state.inflight!.mutationIds[0]!;
  answer(state, () => [{ mutation_id: id, status: "CONFLICT", conflict }]);
  return id;
}

/** W1 on the server at version 3; edited locally; the server has moved to version 5. */
function versionMismatch() {
  const state = emptyState();
  const env = testEnv();
  state.entities.set(entityKey("workout", W1), { type: "workout", id: W1, data: workout(), deleted: false, serverVersion: 3 });
  saveEntity(state, env, "workout", W1, workout(EX1, "Mine"));
  const theirs = workout(EX1, "Theirs");
  const id = conflictOn(state, env, {
    reason: "version_mismatch",
    server_version: 5,
    server_entity: { id: W1, version: 5, deleted: false, updated_at: "", data: theirs },
  });
  return { state, env, id };
}

describe("version_mismatch", () => {
  it("offers keep theirs, keep mine and keep both for a workout", () => {
    const { state } = versionMismatch();
    expect(choicesFor(state, state.queue[0]!)).toEqual(["keepTheirs", "keepMine", "keepBoth"]);
  });

  it("keep theirs drops the local change and later edits, and stores the server copy", () => {
    const { state, env, id } = versionMismatch();
    saveEntity(state, env, "workout", W1, workout(EX1, "Mine again"));
    resolve(state, env, id, { kind: "keepTheirs" });
    expect(state.queue).toEqual([]);
    expect(state.entities.get(entityKey("workout", W1))).toMatchObject({ serverVersion: 5, data: { name: "Theirs" } });
  });

  it("keep mine resends the latest local copy against the server's version, with a new ID", () => {
    const { state, env, id } = versionMismatch();
    saveEntity(state, env, "workout", W1, workout(EX1, "Mine again"));
    resolve(state, env, id, { kind: "keepMine" });
    expect(state.queue).toHaveLength(1);
    expect(state.queue[0]!.mutationId).not.toBe(id);
    const batch = nextBatch(state, env)!;
    expect(sent(batch.body).mutations).toMatchObject([{ op: "update", base_version: 5, payload: { name: "Mine again" } }]);
  });

  it("keep both saves the local copy as a new workout with new set IDs", () => {
    const { state, env, id } = versionMismatch();
    const { newEntityId } = resolve(state, env, id, { kind: "keepBoth" });
    expect(newEntityId).toBeDefined();
    const copy = state.entities.get(entityKey("workout", newEntityId!))!;
    const original = workout();
    expect(copy).toMatchObject({ serverVersion: null, data: { name: "Mine" } });
    expect((copy.data as WorkoutPayload).exercises[0]!.sets[0]!.id).not.toBe(original.exercises[0]!.sets[0]!.id);
    expect(state.entities.get(entityKey("workout", W1))).toMatchObject({ serverVersion: 5, data: { name: "Theirs" } });
    expect(state.queue).toMatchObject([{ op: "create", entityId: newEntityId }]);
  });

  it("doesn't offer keep both for an exercise", () => {
    const state = emptyState();
    const env = testEnv();
    state.entities.set(entityKey("exercise", EX1), { type: "exercise", id: EX1, data: exercise(), deleted: false, serverVersion: 1 });
    saveEntity(state, env, "exercise", EX1, exercise("Front squat"));
    const id = conflictOn(state, env, { reason: "version_mismatch", server_version: 2, server_entity: null });
    expect(() => resolve(state, env, id, { kind: "keepBoth" })).toThrow(ResolutionError);
  });

  it("keep mine on a conflicting delete deletes against the server's version", () => {
    const state = emptyState();
    const env = testEnv();
    state.entities.set(entityKey("exercise", EX1), { type: "exercise", id: EX1, data: exercise(), deleted: false, serverVersion: 1 });
    deleteEntity(state, env, "exercise", EX1);
    const id = conflictOn(state, env, { reason: "version_mismatch", server_version: 2, server_entity: null });
    resolve(state, env, id, { kind: "keepMine" });
    expect(sent(nextBatch(state, env)!.body).mutations).toMatchObject([{ op: "delete", base_version: 2 }]);
  });
});

describe("deleted and not_found", () => {
  function deletedOnServer() {
    const state = emptyState();
    const env = testEnv();
    state.entities.set(entityKey("workout", W1), { type: "workout", id: W1, data: workout(), deleted: false, serverVersion: 2 });
    saveEntity(state, env, "workout", W1, workout(EX1, "Edited offline"));
    const id = conflictOn(state, env, { reason: "deleted", server_version: 3, server_entity: null });
    return { state, env, id };
  }

  it("discard marks it deleted at the server's version", () => {
    const { state, env, id } = deletedOnServer();
    resolve(state, env, id, { kind: "keepTheirs" });
    expect(state.queue).toEqual([]);
    expect(state.entities.get(entityKey("workout", W1))).toMatchObject({ deleted: true, serverVersion: 3 });
  });

  it("restore sends an update against the tombstone's version", () => {
    const { state, env, id } = deletedOnServer();
    resolve(state, env, id, { kind: "keepMine" });
    expect(sent(nextBatch(state, env)!.body).mutations).toMatchObject([{ op: "update", base_version: 3 }]);
  });

  it("recreate after not_found sends a create", () => {
    const state = emptyState();
    const env = testEnv();
    state.entities.set(entityKey("workout", W1), { type: "workout", id: W1, data: workout(), deleted: false, serverVersion: 2 });
    saveEntity(state, env, "workout", W1, workout(EX1, "Edited"));
    const id = conflictOn(state, env, { reason: "not_found", server_version: null, server_entity: null });
    resolve(state, env, id, { kind: "keepMine" });
    expect(sent(nextBatch(state, env)!.body).mutations).toMatchObject([{ op: "create", base_version: null }]);
  });
});

describe("already_exists", () => {
  it("is resolved like version_mismatch against the server's copy", () => {
    const state = emptyState();
    const env = testEnv();
    saveEntity(state, env, "workout", W1, workout(EX1, "Mine"));
    const id = conflictOn(state, env, {
      reason: "already_exists",
      server_version: 2,
      server_entity: { id: W1, version: 2, deleted: false, updated_at: "", data: workout(EX1, "Theirs") },
    });
    resolve(state, env, id, { kind: "keepMine" });
    expect(sent(nextBatch(state, env)!.body).mutations).toMatchObject([{ op: "update", base_version: 2, payload: { name: "Mine" } }]);
  });
});

describe("duplicate_name", () => {
  /** A local "Squat" (EX1) used by a queued workout; the server already has "Squat" as EX2. */
  function duplicate() {
    const state = emptyState();
    const env = testEnv();
    saveEntity(state, env, "exercise", EX1, exercise("Squat"));
    saveEntity(state, env, "workout", W1, workout(EX1));
    nextBatch(state, env);
    const [ex, wk] = state.inflight!.mutationIds;
    applyResponse(state, env, state.inflight!.key, {
      server_time: "",
      results: [
        {
          mutation_id: ex!,
          status: "CONFLICT",
          conflict: {
            reason: "duplicate_name",
            server_version: 4,
            server_entity: { id: EX2, version: 4, deleted: false, updated_at: "", data: exercise("squat") },
          },
        },
        {
          mutation_id: wk!,
          status: "CONFLICT",
          conflict: { reason: "missing_reference", server_version: null, server_entity: null, missing_ids: [EX1] },
        },
      ],
    });
    return { state, env, id: ex! };
  }

  it("use existing points queued changes and local copies at the server's exercise", () => {
    const { state, env, id } = duplicate();
    resolve(state, env, id, { kind: "useExisting" });
    expect(state.entities.get(entityKey("exercise", EX1))).toMatchObject({ deleted: true, serverVersion: null });
    expect(state.entities.get(entityKey("exercise", EX2))).toMatchObject({ serverVersion: 4, data: { name: "squat" } });
    expect((state.entities.get(entityKey("workout", W1))!.data as WorkoutPayload).exercises[0]!.exercise_id).toBe(EX2);
    const batch = nextBatch(state, env)!;
    expect(sent(batch.body).mutations).toMatchObject([{ entity: "workout", op: "create" }]);
    expect((sent(batch.body).mutations[0]!.payload as WorkoutPayload).exercises[0]!.exercise_id).toBe(EX2);
  });

  it("rename needs a new payload, then resends the create in its old place in the queue", () => {
    const { state, env, id } = duplicate();
    expect(() => resolve(state, env, id, { kind: "keepMine" })).toThrow(/needs a changed payload/);
    resolve(state, env, id, { kind: "keepMine", payload: exercise("Squat (mine)") });
    const batch = nextBatch(state, env)!;
    expect(sent(batch.body).mutations.map((m) => [m.entity, m.op])).toEqual([
      ["exercise", "create"],
      ["workout", "create"],
    ]);
  });
});

describe("rejected and missing_reference", () => {
  it("a rejected mutation can be fixed with a new payload or discarded", () => {
    const state = emptyState();
    const env = testEnv();
    saveEntity(state, env, "exercise", EX1, exercise(""));
    nextBatch(state, env);
    answer(state, (id) => [{ mutation_id: id, status: "REJECTED", error: { code: "invalid_payload", message: "blank", path: "/name" } }]);
    const id = state.queue[0]!.mutationId;
    expect(() => resolve(state, env, id, { kind: "keepMine" })).toThrow(ResolutionError);
    resolve(state, env, id, { kind: "keepMine", payload: exercise("Squat") });
    expect(state.queue).toMatchObject([{ state: "queued", op: "create", payload: { name: "Squat" } }]);

    nextBatch(state, env);
    answer(state, (id2) => [{ mutation_id: id2, status: "REJECTED", error: { code: "read_only", message: "" } }]);
    resolve(state, env, state.queue[0]!.mutationId, { kind: "keepTheirs" });
    expect(state.queue).toEqual([]);
    expect(state.entities.get(entityKey("exercise", EX1))).toMatchObject({ deleted: true, serverVersion: null });
  });

  it("a replacement exercise can be picked for a missing reference", () => {
    const state = emptyState();
    const env = testEnv();
    saveEntity(state, env, "workout", W1, workout(EX2));
    const id = conflictOn(state, env, { reason: "missing_reference", server_version: null, server_entity: null, missing_ids: [EX2] });
    resolve(state, env, id, { kind: "keepMine", payload: workout(EX1) });
    expect(sent(nextBatch(state, env)!.body).mutations).toMatchObject([{ op: "create", payload: { exercises: [{ exercise_id: EX1 }] } }]);
  });

  it("refuses to resolve a mutation that isn't parked", () => {
    const state = emptyState();
    const env = testEnv();
    saveEntity(state, env, "exercise", EX1, exercise());
    expect(() => resolve(state, env, state.queue[0]!.mutationId, { kind: "keepTheirs" })).toThrow(/isn't parked/);
  });
});
