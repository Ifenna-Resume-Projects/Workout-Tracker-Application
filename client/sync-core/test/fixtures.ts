import type { Env, ExercisePayload, PushRequest, SyncState, WorkoutPayload } from "../src/index.js";
import { initialMeta } from "../src/index.js";

/** Deterministic IDs and a clock that moves one second per call. */
export function testEnv(): Env & { ids: string[] } {
  let n = 0;
  let t = Date.parse("2026-12-20T10:00:00Z");
  const ids: string[] = [];
  return {
    ids,
    newId: () => {
      const id = `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
      ids.push(id);
      return id;
    },
    now: () => new Date((t += 1000)),
  };
}

export function emptyState(): SyncState {
  return { meta: initialMeta("client-1"), queue: [], inflight: null, entities: new Map() };
}

export const EX1 = "e0000000-0000-4000-8000-000000000001";
export const EX2 = "e0000000-0000-4000-8000-000000000002";
export const W1 = "a0000000-0000-4000-8000-000000000001";

export function exercise(name = "Squat"): ExercisePayload {
  return { name, exercise_type: "weight_reps", equipment: "barbell", primary_muscle: "quadriceps" };
}

export function workout(exerciseId = EX1, name = "Leg day"): WorkoutPayload {
  return {
    name,
    notes: "",
    routine_id: null,
    performed_at: "2026-12-20T09:00:00Z",
    ended_at: "2026-12-20T10:00:00Z",
    time_zone: "Europe/London",
    exercises: [
      {
        exercise_id: exerciseId,
        superset_group: null,
        notes: "",
        sets: [
          {
            id: "5e700000-0000-4000-8000-000000000001",
            set_type: "normal",
            weight_kg: 100,
            reps: 5,
            duration_seconds: null,
            distance_m: null,
            rpe: null,
          },
        ],
      },
    ],
  };
}

export function sent(body: string): PushRequest {
  return JSON.parse(body) as PushRequest;
}
