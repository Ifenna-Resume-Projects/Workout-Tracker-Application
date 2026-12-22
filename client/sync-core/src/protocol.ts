// Wire types for POST /api/v1/sync/mutations. They mirror docs/api/openapi.yaml; the
// rules behind them are in docs/sync-protocol.md.

export type EntityType = "exercise" | "routine" | "workout";
export type Operation = "create" | "update" | "delete";

export type ExerciseType =
  | "weight_reps"
  | "reps_only"
  | "weighted_bodyweight"
  | "assisted_bodyweight"
  | "duration"
  | "weight_duration"
  | "distance_duration"
  | "weight_distance";

export interface ExercisePayload {
  name: string;
  exercise_type: ExerciseType;
  equipment: string;
  primary_muscle: string;
}

export interface SetValues {
  set_type: "normal" | "warmup" | "dropset" | "failure";
  weight_kg: number | null;
  reps: number | null;
  duration_seconds: number | null;
  distance_m: number | null;
}

export interface RoutinePayload {
  name: string;
  notes: string;
  /** Groups routines on screen ("Default routines"). Absent or null: no folder. */
  folder?: string | null;
  exercises: {
    exercise_id: string;
    superset_group: number | null;
    rest_seconds: number | null;
    notes: string;
    planned_sets: SetValues[];
  }[];
}

export interface WorkoutSet extends SetValues {
  /** Generated on the device and kept across edits. Never reuse one for another set. */
  id: string;
  rpe: number | null;
}

export interface WorkoutPayload {
  name: string;
  notes: string;
  routine_id: string | null;
  performed_at: string;
  ended_at: string;
  time_zone: string;
  exercises: {
    exercise_id: string;
    superset_group: number | null;
    notes: string;
    sets: WorkoutSet[];
  }[];
}

export interface PayloadFor {
  exercise: ExercisePayload;
  routine: RoutinePayload;
  workout: WorkoutPayload;
}

export type Payload = ExercisePayload | RoutinePayload | WorkoutPayload;

export interface WireMutation {
  mutation_id: string;
  entity: EntityType;
  op: Operation;
  entity_id: string;
  base_version: number | null;
  client_created_at: string;
  payload: Payload | null;
}

export interface PushRequest {
  client_id: string;
  mutations: WireMutation[];
}

export type ConflictReason =
  | "version_mismatch"
  | "deleted"
  | "not_found"
  | "already_exists"
  | "duplicate_name"
  | "missing_reference";

export interface EntityState {
  id: string;
  version: number;
  deleted: boolean;
  updated_at: string;
  data: Payload | null;
}

export interface Conflict {
  reason: ConflictReason;
  server_version: number | null;
  server_entity: EntityState | null;
  missing_ids?: string[];
}

/** Server codes, plus too_large, which the client assigns to a mutation the server can never accept. */
export type ErrorCode = "invalid_payload" | "read_only" | "id_taken" | "mutation_id_reused" | "too_large";

export interface MutationError {
  code: ErrorCode;
  message: string;
  path?: string | null;
}

export type MutationResult =
  | { mutation_id: string; status: "APPLIED" | "DUPLICATE"; entity_version?: number }
  | { mutation_id: string; status: "CONFLICT"; conflict: Conflict }
  | { mutation_id: string; status: "REJECTED"; error: MutationError };

export interface PushResponse {
  results: MutationResult[];
  server_time: string;
}

/** One entry of GET /api/v1/sync/changes. */
export interface Change {
  entity: EntityType;
  change_seq: number;
  state: EntityState;
}

export interface PullResponse {
  changes: Change[];
  cursor: number;
  has_more: boolean;
  server_time: string;
}

export const MAX_BATCH_MUTATIONS = 100;
/** Below the server's 1 MiB limit, leaving room for the envelope. */
export const MAX_BATCH_BYTES = 1_000_000;

/** IDs of the exercises a payload uses, plus a workout's routine. */
export function referencesOf(entity: EntityType, payload: Payload | null): { type: EntityType; id: string }[] {
  if (payload === null || entity === "exercise") return [];
  const refs: { type: EntityType; id: string }[] = [];
  const seen = new Set<string>();
  for (const exercise of (payload as RoutinePayload | WorkoutPayload).exercises) {
    if (!seen.has(exercise.exercise_id)) {
      seen.add(exercise.exercise_id);
      refs.push({ type: "exercise", id: exercise.exercise_id });
    }
  }
  if (entity === "workout") {
    const routineId = (payload as WorkoutPayload).routine_id;
    if (routineId !== null) refs.push({ type: "routine", id: routineId });
  }
  return refs;
}
