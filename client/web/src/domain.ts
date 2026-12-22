import type { WeightUnit } from "./ui/units";
import type { ExercisePayload, ExerciseType, RoutinePayload, SetValues, WorkoutPayload, WorkoutSet } from "@workout-tracker/sync-core";

// Mirrors the server's rules (backend domain/*), so mistakes show up while typing rather than
// as a rejected sync later. The server still decides.

export type SetField = "weight_kg" | "reps" | "duration_seconds" | "distance_m";

export const SET_FIELDS: Record<ExerciseType, SetField[]> = {
  weight_reps: ["weight_kg", "reps"],
  reps_only: ["reps"],
  weighted_bodyweight: ["weight_kg", "reps"],
  assisted_bodyweight: ["weight_kg", "reps"],
  duration: ["duration_seconds"],
  weight_duration: ["weight_kg", "duration_seconds"],
  distance_duration: ["distance_m", "duration_seconds"],
  weight_distance: ["weight_kg", "distance_m"],
};

export const EXERCISE_TYPES: { value: ExerciseType; label: string }[] = [
  { value: "weight_reps", label: "Weight and reps" },
  { value: "reps_only", label: "Reps only" },
  { value: "weighted_bodyweight", label: "Bodyweight plus weight" },
  { value: "assisted_bodyweight", label: "Assisted bodyweight" },
  { value: "duration", label: "Duration" },
  { value: "weight_duration", label: "Weight and duration" },
  { value: "distance_duration", label: "Distance and duration" },
  { value: "weight_distance", label: "Weight and distance" },
];

export const EQUIPMENT = ["none", "barbell", "dumbbell", "kettlebell", "machine", "cable", "plate", "band", "other"] as const;

export const MUSCLES = [
  "chest", "upper_back", "lats", "lower_back", "shoulders", "biceps", "triceps", "forearms",
  "abdominals", "quadriceps", "hamstrings", "glutes", "calves", "full_body", "cardio", "other",
] as const;

export const FIELD_LABELS: Record<SetField, string> = {
  weight_kg: "kg",
  reps: "Reps",
  duration_seconds: "Time",
  distance_m: "Metres",
};

/** The weight column's heading: "kg", or "+lb" for the extra weight on a weighted pull-up. */
export function weightLabel(type: ExerciseType, unit: WeightUnit = "kg"): string {
  if (type === "weighted_bodyweight") return `+${unit}`;
  if (type === "assisted_bodyweight") return `−${unit}`;
  return unit;
}

/** A field's name in labels and messages, with weight in the unit on screen. */
export function fieldLabel(field: SetField, unit: WeightUnit = "kg"): string {
  return field === "weight_kg" ? unit : FIELD_LABELS[field];
}

/** "upper_back" → "Upper back". */
export function humanize(value: string): string {
  const text = value.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export type Errors = Record<string, string>;

function decimals(value: number): number {
  const text = String(value);
  const dot = text.indexOf(".");
  return dot === -1 ? 0 : text.length - dot - 1;
}

function checkRange(errors: Errors, path: string, value: number | null, min: number, max: number, scale = 0): void {
  if (value === null) return;
  if (!Number.isFinite(value) || value < min || value > max) errors[path] = `Must be from ${min} to ${max}`;
  else if (decimals(value) > scale) errors[path] = scale === 0 ? "Must be a whole number" : `At most ${scale} decimal places`;
}

function checkText(errors: Errors, path: string, value: string, min: number, max: number, what: string): void {
  const length = [...value].length;
  if (value.trim() !== value) errors[path] = `${what} can't start or end with a space`;
  else if (length < min) errors[path] = `${what} is required`;
  else if (length > max) errors[path] = `${what} must be at most ${max} characters`;
}

export function validateSetValues(errors: Errors, path: string, values: SetValues, type: ExerciseType | undefined): void {
  checkRange(errors, `${path}/weight_kg`, values.weight_kg, 0, 2000, 3);
  if (errors[`${path}/weight_kg`]?.startsWith("Must be from")) errors[`${path}/weight_kg`] = "Must be from 0 to 2000 kg (4409 lb)";
  checkRange(errors, `${path}/reps`, values.reps, 1, 9999);
  checkRange(errors, `${path}/duration_seconds`, values.duration_seconds, 1, 86400);
  checkRange(errors, `${path}/distance_m`, values.distance_m, 0, 1_000_000, 2);
  if (type === undefined) return;
  for (const field of SET_FIELDS[type]) {
    if (values[field] === null && errors[`${path}/${field}`] === undefined) errors[`${path}/${field}`] = "Required";
  }
}

export function validateExercise(data: ExercisePayload): Errors {
  const errors: Errors = {};
  checkText(errors, "/name", data.name, 1, 100, "Name");
  return errors;
}

/** Mirrors RoutineData.validate on the server. Planned values are optional, so only ranges are checked. */
export function validateRoutine(data: RoutinePayload): Errors {
  const errors: Errors = {};
  checkText(errors, "/name", data.name, 1, 100, "Name");
  if (data.folder != null) checkText(errors, "/folder", data.folder, 1, 50, "Folder");
  if ([...data.notes].length > 5000) errors["/notes"] = "Notes must be at most 5000 characters";
  if (data.exercises.length > 100) errors["/exercises"] = "At most 100 exercises";
  data.exercises.forEach((exercise, e) => {
    const path = `/exercises/${e}`;
    checkRange(errors, `${path}/rest_seconds`, exercise.rest_seconds, 0, 3600);
    if (errors[`${path}/rest_seconds`] !== undefined) errors[`${path}/rest_seconds`] = "Rest is 0:00 to 60:00";
    if (exercise.planned_sets.length > 50) errors[`${path}/planned_sets`] = "At most 50 sets";
    exercise.planned_sets.forEach((set, s) => validateSetValues(errors, `${path}/planned_sets/${s}`, set, undefined));
  });
  return errors;
}

/** Where routines without a folder are listed. */
export const NO_FOLDER = "My routines";

/**
 * Routines grouped by folder for the list: "My routines" (no folder) first, then the folders
 * by name. An empty "My routines" is left out when there are other folders.
 */
export function byFolder<T extends { data: RoutinePayload }>(routines: T[]): { folder: string; routines: T[] }[] {
  const groups = new Map<string, T[]>();
  for (const routine of routines) {
    const folder = routine.data.folder ?? NO_FOLDER;
    groups.set(folder, [...(groups.get(folder) ?? []), routine]);
  }
  const folders = [...groups.keys()].filter((f) => f !== NO_FOLDER).sort((a, b) => a.localeCompare(b));
  const mine = groups.get(NO_FOLDER) ?? [];
  return [...(mine.length > 0 || folders.length === 0 ? [{ folder: NO_FOLDER, routines: mine }] : []), ...folders.map((folder) => ({ folder, routines: groups.get(folder)! }))];
}

/** Rest after a set when the routine doesn't say: 90 seconds. */
export const DEFAULT_REST_SECONDS = 90;

/**
 * A set as it is when ticked done: open values are taken from the same set last time (what the
 * placeholders show), and an open extra or assisting weight on a bodyweight exercise is 0 kg.
 */
export function fillForDone(set: WorkoutSet, type: ExerciseType, previous?: SetValues): WorkoutSet {
  const filled = { ...set };
  for (const field of SET_FIELDS[type]) {
    if (filled[field] === null && previous !== undefined) filled[field] = previous[field];
  }
  if (filled.weight_kg === null && (type === "weighted_bodyweight" || type === "assisted_bodyweight")) filled.weight_kg = 0;
  return filled;
}

/** The workout as Finish saves it: only the sets ticked done, then exercises left with none. */
export function onlyDoneSets(workout: WorkoutPayload, done: ReadonlySet<string>): { workout: WorkoutPayload; skipped: number } {
  let skipped = 0;
  const exercises = workout.exercises
    .map((exercise) => {
      const sets = exercise.sets.filter((set) => done.has(set.id));
      skipped += exercise.sets.length - sets.length;
      return { ...exercise, sets };
    })
    .filter((e) => e.sets.length > 0);
  return { workout: { ...workout, exercises }, skipped };
}

/** Set types in the order a tap on the set number cycles through them. */
export const SET_TYPES: { value: SetValues["set_type"]; short: string; label: string }[] = [
  { value: "normal", short: "", label: "Working set" },
  { value: "warmup", short: "W", label: "Warm-up" },
  { value: "dropset", short: "D", label: "Drop set" },
  { value: "failure", short: "F", label: "To failure" },
];

const RPE = new Set([6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10]);

export function validateWorkout(data: WorkoutPayload, types: (exerciseId: string) => ExerciseType | undefined): Errors {
  const errors: Errors = {};
  checkText(errors, "/name", data.name, 1, 200, "Name");
  if ([...data.notes].length > 10_000) errors["/notes"] = "Notes must be at most 10000 characters";
  const start = Date.parse(data.performed_at);
  const end = Date.parse(data.ended_at);
  if (Number.isNaN(start)) errors["/performed_at"] = "Pick a start time";
  if (Number.isNaN(end)) errors["/ended_at"] = "Pick an end time";
  else if (end < start) errors["/ended_at"] = "Must not be before the start";
  else if (end - start > 24 * 3600_000) errors["/ended_at"] = "Must be within 24 hours of the start";
  if (data.exercises.length > 100) errors["/exercises"] = "At most 100 exercises";
  data.exercises.forEach((exercise, e) => {
    if (exercise.sets.length > 100) errors[`/exercises/${e}/sets`] = "At most 100 sets";
    exercise.sets.forEach((set: WorkoutSet, s) => {
      const path = `/exercises/${e}/sets/${s}`;
      validateSetValues(errors, path, set, types(exercise.exercise_id));
      if (set.rpe !== null && !RPE.has(set.rpe)) errors[`${path}/rpe`] = "RPE is 6 to 10 in steps of 0.5";
    });
  });
  return errors;
}

/** Total kg moved: weight × reps over working sets that record both. */
export function volumeKg(workout: WorkoutPayload): number {
  let total = 0;
  for (const exercise of workout.exercises) {
    for (const set of exercise.sets) {
      if (set.set_type !== "warmup" && set.weight_kg !== null && set.reps !== null) total += set.weight_kg * set.reps;
    }
  }
  return Math.round(total * 10) / 10;
}

export function setCount(workout: WorkoutPayload): number {
  return workout.exercises.reduce((n, e) => n + e.sets.length, 0);
}

/** 3725 → "1h 2m"; 95 → "1m 35s". */
export function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return s > 0 && m < 10 ? `${m}m ${s}s` : `${m}m`;
  return `${s}s`;
}

export function blankSet(type: ExerciseType, id: string, from?: SetValues): WorkoutSet {
  const fields = SET_FIELDS[type];
  const pick = (field: SetField) => (fields.includes(field) ? (from?.[field] ?? null) : null);
  return {
    id,
    set_type: from?.set_type ?? "normal",
    weight_kg: pick("weight_kg"),
    reps: pick("reps"),
    duration_seconds: pick("duration_seconds"),
    distance_m: pick("distance_m"),
    rpe: null,
  };
}
