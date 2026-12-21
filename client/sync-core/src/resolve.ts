import type { Conflict, ConflictReason, EntityState, Payload, RoutinePayload, WorkoutPayload } from "./protocol.js";
import { entityKey, keyOf, type EntityKey, type Env, type QueuedMutation, type SyncState } from "./model.js";
import { dependenciesOf, insert } from "./queue.js";

/**
 * - `keepTheirs`: drop the local change and take the server's copy (also "discard").
 * - `keepMine`: resend the local copy, or `payload` if given, against the server's version
 *   (also "restore", "recreate", "rename" and "fix").
 * - `keepBoth`: workouts only. The local copy becomes a new workout with new IDs.
 * - `useExisting`: `duplicate_name` only. Use the server's exercise in place of the local one.
 */
export type Resolution =
  | { kind: "keepTheirs" }
  | { kind: "keepMine"; payload?: Payload }
  | { kind: "keepBoth" }
  | { kind: "useExisting" };

export type ResolutionKind = Resolution["kind"];

export class ResolutionError extends Error {
  override name = "ResolutionError";
}

const CHOICES: Record<ConflictReason | "rejected", ResolutionKind[]> = {
  version_mismatch: ["keepTheirs", "keepMine", "keepBoth"],
  already_exists: ["keepTheirs", "keepMine", "keepBoth"],
  deleted: ["keepTheirs", "keepMine", "keepBoth"],
  not_found: ["keepTheirs", "keepMine"],
  duplicate_name: ["keepTheirs", "keepMine", "useExisting"],
  missing_reference: ["keepTheirs", "keepMine"],
  rejected: ["keepTheirs", "keepMine"],
};

/** Choices that need a new payload: an unchanged resend would fail the same way. */
const NEEDS_PAYLOAD = new Set<ConflictReason | "rejected">(["duplicate_name", "rejected"]);

function reasonOf(m: QueuedMutation): ConflictReason | "rejected" {
  if (m.state === "rejected") return "rejected";
  if (m.state !== "conflict" || m.conflict === undefined) throw new ResolutionError(`${m.mutationId} isn't parked`);
  return m.conflict.reason;
}

/** The choices the UI may offer for a parked mutation. */
export function choicesFor(state: SyncState, m: QueuedMutation): ResolutionKind[] {
  const local = state.entities.get(keyOf(m));
  return CHOICES[reasonOf(m)].filter(
    (kind) =>
      (kind !== "keepBoth" || (m.entity === "workout" && local !== undefined && !local.deleted && local.data !== null)) &&
      (kind !== "useExisting" || existingEntityOf(m) !== null),
  );
}

function existingEntityOf(m: QueuedMutation): EntityState | null {
  const entity = m.conflict?.server_entity ?? null;
  return entity !== null && entity.id !== m.entityId ? entity : null;
}

/**
 * Applies the user's choice for a parked mutation. It is removed, along with any later queued
 * changes to the same entity; `keepMine` and `keepBoth` queue fresh mutations with new IDs.
 * Returns the new workout's ID for `keepBoth`.
 */
export function resolve(state: SyncState, env: Env, mutationId: string, choice: Resolution): { newEntityId?: string } {
  const m = state.queue.find((q) => q.mutationId === mutationId);
  if (m === undefined) throw new ResolutionError(`No queued mutation ${mutationId}`);
  const reason = reasonOf(m);
  if (!choicesFor(state, m).includes(choice.kind)) {
    throw new ResolutionError(`${choice.kind} isn't a choice for ${reason} on a ${m.entity}`);
  }
  const key = keyOf(m);
  const conflict = m.conflict ?? null;

  switch (choice.kind) {
    case "keepTheirs":
      removeEntityMutations(state, key);
      adoptServerCopy(state, m, conflict);
      return {};

    case "keepMine": {
      if (NEEDS_PAYLOAD.has(reason) && choice.payload === undefined) {
        throw new ResolutionError(`${reason} needs a changed payload`);
      }
      removeEntityMutations(state, key);
      const local = state.entities.get(key) ?? { type: m.entity, id: m.entityId, data: null, deleted: false, serverVersion: null };
      if (choice.payload !== undefined) {
        local.data = choice.payload;
        local.deleted = false;
      }
      if (conflict !== null) {
        if (reason === "not_found") local.serverVersion = null;
        else if (reason !== "missing_reference" && reason !== "duplicate_name") local.serverVersion = conflict.server_version;
      }
      state.entities.set(key, local);
      queueLocalState(state, env, key, m.seq);
      return {};
    }

    case "keepBoth": {
      const local = state.entities.get(key)!;
      const copy = withNewIds(local.data as WorkoutPayload, env);
      const newId = env.newId();
      const newKey = entityKey("workout", newId);
      removeEntityMutations(state, key);
      adoptServerCopy(state, m, conflict);
      state.entities.set(newKey, { type: "workout", id: newId, data: copy, deleted: false, serverVersion: null });
      queueLocalState(state, env, newKey, state.meta.nextSeq++);
      return { newEntityId: newId };
    }

    case "useExisting": {
      const existing = existingEntityOf(m)!;
      const existingKey = entityKey("exercise", existing.id);
      removeEntityMutations(state, key);
      const local = state.entities.get(key);
      if (local !== undefined) {
        local.deleted = true;
        local.serverVersion = null;
      }
      if (!state.queue.some((q) => keyOf(q) === existingKey)) {
        state.entities.set(existingKey, {
          type: "exercise",
          id: existing.id,
          data: existing.data,
          deleted: existing.deleted,
          serverVersion: existing.version,
        });
      }
      replaceExercise(state, env, m.entityId, existing.id);
      return {};
    }
  }
}

function removeEntityMutations(state: SyncState, key: EntityKey): void {
  state.queue = state.queue.filter((q) => keyOf(q) !== key);
}

/** Makes the local copy match the server, as far as the conflict says what the server has. */
function adoptServerCopy(state: SyncState, m: QueuedMutation, conflict: Conflict | null): void {
  const key = keyOf(m);
  const local = state.entities.get(key);
  const server = conflict?.server_entity ?? null;
  if (server !== null && server.id === m.entityId) {
    state.entities.set(key, {
      type: m.entity,
      id: m.entityId,
      data: server.data ?? local?.data ?? null,
      deleted: server.deleted,
      serverVersion: server.version,
    });
  } else if (conflict?.reason === "deleted") {
    if (local !== undefined) {
      local.deleted = true;
      local.serverVersion = conflict.server_version;
    }
  } else if (local !== undefined && (conflict?.reason === "not_found" || local.serverVersion === null)) {
    local.deleted = true;
    local.serverVersion = null;
  }
  // Otherwise the server's content isn't known here; the local copy stays until a pull replaces it.
}

/** Queues one mutation that takes the server to the entity's current local state. */
function queueLocalState(state: SyncState, env: Env, key: EntityKey, seq: number): void {
  const local = state.entities.get(key);
  if (local === undefined) return;
  if (local.deleted && local.serverVersion === null) return;
  const op = local.deleted ? "delete" : local.serverVersion === null ? "create" : "update";
  const payload = op === "delete" ? null : local.data;
  insert(state, {
    seq,
    mutationId: env.newId(),
    entity: local.type,
    op,
    entityId: local.id,
    payload,
    dependsOn: dependenciesOf(local.type, payload),
    clientCreatedAt: env.now().toISOString(),
    state: "queued",
  });
}

function withNewIds(workout: WorkoutPayload, env: Env): WorkoutPayload {
  return {
    ...workout,
    exercises: workout.exercises.map((e) => ({ ...e, sets: e.sets.map((s) => ({ ...s, id: env.newId() })) })),
  };
}

function rewriteExercise<T extends RoutinePayload | WorkoutPayload>(payload: T, from: string, to: string): T {
  return { ...payload, exercises: payload.exercises.map((e) => (e.exercise_id === from ? { ...e, exercise_id: to } : e)) };
}

/** Points every queued change and loaded routine or workout at `to` instead of `from`. */
function replaceExercise(state: SyncState, env: Env, from: string, to: string): void {
  const fromKey = entityKey("exercise", from);
  for (const q of state.queue) {
    if (!q.dependsOn.includes(fromKey) || q.payload === null || q.entity === "exercise") continue;
    q.payload = rewriteExercise(q.payload as RoutinePayload | WorkoutPayload, from, to);
    q.dependsOn = dependenciesOf(q.entity, q.payload);
    // A mutation parked only because it referenced the dropped exercise can go now.
    if (q.state === "conflict" && q.conflict?.reason === "missing_reference") {
      q.state = "queued";
      q.mutationId = env.newId();
      delete q.conflict;
    }
  }
  for (const entity of state.entities.values()) {
    if (entity.type === "exercise" || entity.data === null) continue;
    const data = entity.data as RoutinePayload | WorkoutPayload;
    if (data.exercises.some((e) => e.exercise_id === from)) entity.data = rewriteExercise(data, from, to);
  }
}
