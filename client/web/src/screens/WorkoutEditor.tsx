import { useState } from "react";
import type { ExerciseType, WorkoutPayload, WorkoutSet } from "@workout-tracker/sync-core";
import { blankSet, fieldLabel, fillForDone, SET_FIELDS, SET_TYPES, weightLabel, type Errors, type SetField } from "../domain";
import type { Exercise } from "../data/app-data";
import { useLive } from "../data/hooks";
import { formatClock, NumberInput } from "../ui/NumberInput";
import { shownValue, storedValue, toUnit, useWeightUnit, type WeightUnit } from "../ui/units";
import { ExercisePicker } from "./ExercisePicker";

interface Props {
  value: WorkoutPayload;
  onChange(next: WorkoutPayload): void;
  errors: Errors;
  /** Leave this workout out when looking up "previous" sets. */
  workoutId: string;
  /** While logging: the sets ticked done. Without it there is no ✓ column (editing a past workout). */
  done?: ReadonlySet<string>;
  /** The set's values as they'd be saved: open ones filled from last time. */
  onToggleDone?(exerciseIndex: number, setIndex: number, filled: WorkoutSet): void;
}

/** The exercises and sets of a workout. Name, times and actions belong to the screen around it. */
export function WorkoutEditor({ value, onChange, errors, workoutId, done, onToggleDone }: Props) {
  const exercises = useLive((d) => d.exercises());
  const history = useLive((d) => d.workouts());
  const [picking, setPicking] = useState(false);
  const unit = useWeightUnit();

  const typeOf = (id: string): ExerciseType => exercises?.get(id)?.data.exercise_type ?? "weight_reps";
  const previous = (exerciseId: string): WorkoutSet[] => {
    for (const w of history ?? []) {
      if (w.id === workoutId) continue;
      const found = w.data.exercises.find((e) => e.exercise_id === exerciseId);
      if (found) return found.sets;
    }
    return [];
  };

  const setExercises = (next: WorkoutPayload["exercises"]) => onChange({ ...value, exercises: next });
  const updateExercise = (index: number, change: Partial<WorkoutPayload["exercises"][number]>) =>
    setExercises(value.exercises.map((e, i) => (i === index ? { ...e, ...change } : e)));
  const updateSet = (e: number, s: number, change: Partial<WorkoutSet>) =>
    updateExercise(e, { sets: value.exercises[e]!.sets.map((set, i) => (i === s ? { ...set, ...change } : set)) });
  const move = (index: number, by: number) => {
    const next = [...value.exercises];
    const [item] = next.splice(index, 1);
    next.splice(index + by, 0, item!);
    setExercises(next);
  };

  function add(ids: string[]) {
    setPicking(false);
    setExercises([
      ...value.exercises,
      ...ids.map((id) => {
        const last = previous(id)[0];
        return { exercise_id: id, superset_group: null, notes: "", sets: [blankSet(typeOf(id), crypto.randomUUID(), last)] };
      }),
    ]);
  }

  function addSet(e: number) {
    const exercise = value.exercises[e]!;
    // Start from the same set last session, like a plan; otherwise repeat the set above.
    const lastTime = previous(exercise.exercise_id)[exercise.sets.length];
    const above = exercise.sets.at(-1);
    const template = lastTime ?? (above && { ...above, set_type: "normal" as const });
    updateExercise(e, { sets: [...exercise.sets, blankSet(typeOf(exercise.exercise_id), crypto.randomUUID(), template)] });
  }

  return (
    <div className="stack">
      {value.exercises.map((exercise, e) => {
        const info: Exercise | undefined = exercises?.get(exercise.exercise_id);
        const type = typeOf(exercise.exercise_id);
        const fields = SET_FIELDS[type];
        const prior = previous(exercise.exercise_id);
        const name = info?.data.name ?? "Unknown exercise";
        return (
          <section key={`${exercise.exercise_id}-${e}`} className="card exercise-card" aria-label={name}>
            <div className="row between">
              <h3>{name}</h3>
              <div className="row tight">
                <button type="button" className="icon" aria-label={`Move ${name} up`} disabled={e === 0} onClick={() => move(e, -1)}>
                  ↑
                </button>
                <button type="button" className="icon" aria-label={`Move ${name} down`} disabled={e === value.exercises.length - 1} onClick={() => move(e, 1)}>
                  ↓
                </button>
                <button
                  type="button"
                  className="icon danger"
                  aria-label={`Remove ${name}`}
                  onClick={() => {
                    if (exercise.sets.length === 0 || window.confirm(`Remove ${name} and its ${exercise.sets.length} sets?`)) {
                      setExercises(value.exercises.filter((_, i) => i !== e));
                    }
                  }}
                >
                  ×
                </button>
              </div>
            </div>
            <table className="sets">
              <thead>
                <tr>
                  <th scope="col">Set</th>
                  <th scope="col">Previous</th>
                  {fields.map((f) => (
                    <th key={f} scope="col">
                      {f === "weight_kg" ? weightLabel(type, unit) : fieldLabel(f)}
                    </th>
                  ))}
                  {done ? (
                    <th scope="col" className="done-cell">
                      <span className="visually-hidden">Done</span>
                    </th>
                  ) : null}
                  <th scope="col">
                    <span className="visually-hidden">Remove</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {exercise.sets.map((set, s) => {
                  const kind = SET_TYPES.find((t) => t.value === set.set_type)!;
                  const working = exercise.sets.slice(0, s + 1).filter((x) => x.set_type !== "warmup").length;
                  const isDone = done?.has(set.id) ?? false;
                  const classes = [set.set_type === "warmup" ? "warmup" : "", isDone ? "done" : ""].filter(Boolean).join(" ");
                  return (
                    <tr key={set.id} className={classes || undefined}>
                      <td>
                        <button
                          type="button"
                          className="set-kind"
                          title={`${kind.label}. Tap to change.`}
                          aria-label={`Set ${s + 1}: ${kind.label}. Change type`}
                          onClick={() => {
                            const next = SET_TYPES[(SET_TYPES.indexOf(kind) + 1) % SET_TYPES.length]!;
                            updateSet(e, s, { set_type: next.value });
                          }}
                        >
                          {kind.short || working}
                        </button>
                      </td>
                      <td className="muted small">{describeSet(prior[s], fields, unit)}</td>
                      {fields.map((f) => {
                        const path = `/exercises/${e}/sets/${s}/${f}`;
                        return (
                          <td key={f}>
                            <NumberInput
                              value={shownValue(f, set[f], unit)}
                              onValue={(v) => updateSet(e, s, { [f]: storedValue(f, v, unit) })}
                              format={f === "duration_seconds" ? "duration" : "number"}
                              placeholder={placeholder(prior[s], f, unit)}
                              aria-label={`Set ${s + 1} ${fieldLabel(f, unit)}`}
                              aria-invalid={errors[path] !== undefined}
                              title={errors[path]}
                            />
                          </td>
                        );
                      })}
                      {done ? (
                        <td className="done-cell">
                          <button
                            type="button"
                            className={isDone ? "done-toggle on" : "done-toggle"}
                            aria-pressed={isDone}
                            aria-label={`Set ${s + 1} done`}
                            title={isDone ? "Done. Tap to undo." : "Tap when you finish the set to start resting."}
                            onClick={() => onToggleDone?.(e, s, fillForDone(set, type, prior[s]))}
                          >
                            ✓
                          </button>
                        </td>
                      ) : null}
                      <td>
                        <button
                          type="button"
                          className="icon subtle"
                          aria-label={`Remove set ${s + 1}`}
                          onClick={() => updateExercise(e, { sets: exercise.sets.filter((_, i) => i !== s) })}
                        >
                          ×
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {exercise.sets.map((_, s) =>
              fields.map((f) => {
                const message = errors[`/exercises/${e}/sets/${s}/${f}`];
                return message ? (
                  <p key={`${s}-${f}`} className="field-error">
                    Set {s + 1}, {fieldLabel(f, unit).toLowerCase()}: {message}
                  </p>
                ) : null;
              }),
            )}
            <button type="button" onClick={() => addSet(e)}>
              + Add set
            </button>
          </section>
        );
      })}
      <button type="button" className="wide" onClick={() => setPicking(true)}>
        + Add exercises
      </button>
      {picking ? <ExercisePicker onPick={add} onClose={() => setPicking(false)} /> : null}
    </div>
  );
}

function describeSet(set: WorkoutSet | undefined, fields: SetField[], unit: WeightUnit): string {
  if (set === undefined) return "–";
  return fields
    .map((f) => {
      const v = set[f];
      if (v === null) return "–";
      if (f === "duration_seconds") return formatClock(v);
      if (f === "weight_kg") return `${toUnit(v, unit)}${unit}`;
      if (f === "distance_m") return `${v}m`;
      return String(v);
    })
    .join(" × ");
}

function placeholder(set: WorkoutSet | undefined, field: SetField, unit: WeightUnit): string {
  const v = shownValue(field, set?.[field] ?? null, unit);
  if (v === null || v === undefined) return field === "duration_seconds" ? "0:00" : "0";
  return field === "duration_seconds" ? formatClock(v) : String(v);
}
