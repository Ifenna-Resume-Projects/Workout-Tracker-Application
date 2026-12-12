import type { Exercise, WorkoutSet } from "./api.js";

// Today in the user's own time zone, as YYYY-MM-DD.
export function today(now = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

export function formatDate(isoDate: string): string {
  // Formatting as UTC stops the day shifting in time zones behind it.
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString(undefined, {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatSet(set: WorkoutSet): string {
  const text = set.weight_kg === 0 ? `${set.reps} reps` : `${set.weight_kg} kg × ${set.reps}`;
  return text.replaceAll(" ", "\u00a0"); // never break a line inside a set
}

// One line per exercise, such as "Squat: 100 kg × 5, 105 kg × 3", in the order first done.
export function summarizeSets(sets: WorkoutSet[], exercises: Exercise[]): string[] {
  const names = new Map(exercises.map((exercise) => [exercise.id, exercise.name]));
  const byExercise = new Map<number, string[]>();
  for (const set of sets) {
    const group = byExercise.get(set.exercise_id) ?? [];
    group.push(formatSet(set));
    byExercise.set(set.exercise_id, group);
  }
  return [...byExercise].map(([id, group]) => `${names.get(id) ?? "Unknown"}: ${group.join(", ")}`);
}
