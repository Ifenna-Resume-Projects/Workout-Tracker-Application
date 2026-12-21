import { describe, expect, it } from "vitest";
import { applyPulled, entityKey, saveEntity, type Change, type PullResponse } from "../src/index.js";
import { emptyState, EX1, EX2, exercise, testEnv } from "./fixtures.js";

const page = (changes: Change[], cursor: number): PullResponse => ({ changes, cursor, has_more: false, server_time: "" });
const change = (id: string, version: number, name: string | null, seq: number): Change => ({
  entity: "exercise",
  change_seq: seq,
  state: { id, version, deleted: name === null, updated_at: "", data: name === null ? null : exercise(name) },
});

describe("applyPulled", () => {
  it("stores new entities and advances the cursor", () => {
    const state = emptyState();
    expect(applyPulled(state, page([change(EX1, 1, "Squat", 4)], 4))).toEqual([entityKey("exercise", EX1)]);
    expect(state.entities.get(entityKey("exercise", EX1))).toMatchObject({ serverVersion: 1, deleted: false, data: { name: "Squat" } });
    expect(state.meta.pullCursor).toBe(4);
  });

  it("ignores an older or identical copy", () => {
    const state = emptyState();
    applyPulled(state, page([change(EX1, 3, "New", 9)], 9));
    expect(applyPulled(state, page([change(EX1, 2, "Old", 5), change(EX1, 3, "New", 9)], 9))).toEqual([]);
    expect(state.entities.get(entityKey("exercise", EX1))!.data).toMatchObject({ name: "New" });
  });

  it("keeps the last content of an entity deleted elsewhere", () => {
    const state = emptyState();
    applyPulled(state, page([change(EX1, 1, "Squat", 1)], 1));
    applyPulled(state, page([change(EX1, 2, null, 2)], 2));
    expect(state.entities.get(entityKey("exercise", EX1))).toMatchObject({ deleted: true, serverVersion: 2, data: { name: "Squat" } });
  });

  it("skips entities with queued changes", () => {
    const state = emptyState();
    saveEntity(state, testEnv(), "exercise", EX1, exercise("Mine"));
    expect(applyPulled(state, page([change(EX1, 1, "Theirs", 1), change(EX2, 1, "Other", 2)], 2))).toEqual([entityKey("exercise", EX2)]);
    expect(state.entities.get(entityKey("exercise", EX1))!.data).toMatchObject({ name: "Mine" });
  });

  it("never moves the cursor backwards", () => {
    const state = emptyState();
    state.meta.pullCursor = 10;
    applyPulled(state, page([], 3));
    expect(state.meta.pullCursor).toBe(10);
  });
});
