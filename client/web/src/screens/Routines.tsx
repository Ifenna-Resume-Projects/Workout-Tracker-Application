import { useEffect, useState } from "react";
import type { ExerciseType, RoutinePayload, SetValues } from "@workout-tracker/sync-core";
import { byFolder, fieldLabel, NO_FOLDER, SET_FIELDS, SET_TYPES, validateRoutine, weightLabel, type Errors } from "../domain";
import type { AppData } from "../data/app-data";
import { loadDraft, newDraft, saveDraft } from "../data/drafts";
import { useAppData, useLive } from "../data/hooks";
import { navigate } from "../router";
import { Field } from "../ui/Field";
import { NumberInput } from "../ui/NumberInput";
import { shownValue, storedValue, useWeightUnit } from "../ui/units";
import { ExercisePicker } from "./ExercisePicker";

/** Starts a workout laid out like the routine. Planned values become the sets' starting values. */
export function startFromRoutine(data: AppData, routineId: string, routine: RoutinePayload, types: (id: string) => ExerciseType): boolean {
  if (loadDraft(data.user.userId) !== null && !window.confirm("A workout is already in progress. Replace it with this routine?")) return false;
  const draft = newDraft();
  draft.data.name = routine.name;
  draft.data.routine_id = routineId;
  draft.data.exercises = routine.exercises.map((e) => {
    const fields = SET_FIELDS[types(e.exercise_id)];
    return {
      exercise_id: e.exercise_id,
      superset_group: e.superset_group,
      notes: "",
      sets: e.planned_sets.map((p) => ({
        id: crypto.randomUUID(),
        set_type: p.set_type,
        weight_kg: fields.includes("weight_kg") ? p.weight_kg : null,
        reps: fields.includes("reps") ? p.reps : null,
        duration_seconds: fields.includes("duration_seconds") ? p.duration_seconds : null,
        distance_m: fields.includes("distance_m") ? p.distance_m : null,
        rpe: null,
      })),
    };
  });
  for (const e of routine.exercises) if (e.rest_seconds !== null) draft.rest[e.exercise_id] = e.rest_seconds;
  saveDraft(data.user.userId, draft);
  navigate("/log");
  return true;
}

export function RoutinesScreen() {
  const data = useAppData();
  const routines = useLive((d) => d.routines());
  const exercises = useLive((d) => d.exercises());
  if (routines === undefined) return <p className="muted">Loading…</p>;
  const typeOf = (id: string) => exercises?.get(id)?.data.exercise_type ?? "weight_reps";
  return (
    <section className="stack">
      <div className="row between">
        <h1>Routines</h1>
        <button className="primary" type="button" onClick={() => navigate("/routine/new")}>
          New routine
        </button>
      </div>
      {routines.length === 0 ? (
        <div className="card empty">
          <p>No routines yet.</p>
          <p className="muted">Save the exercises and sets you repeat, then start a workout from them in one tap.</p>
        </div>
      ) : (
        byFolder(routines).map(({ folder, routines: group }) => (
          <section key={folder} className="stack">
            <h2 className="folder-heading">{folder}</h2>
            <ul className="list">
              {group.map(({ id, data: routine, status }) => (
                <li key={id} className="card stack routine-row">
                  <div className="row between">
                    <a href={`#/routine/${id}`}>
                      <strong>{routine.name}</strong>
                    </a>
                    {status !== "synced" ? <span className={`badge badge-${status}`}>{status === "pending" ? "Not synced" : "Needs review"}</span> : null}
                  </div>
                  <div className="muted small clip">
                    {routine.exercises.map((e) => exercises?.get(e.exercise_id)?.data.name ?? "Exercise").join(" · ") || "No exercises"}
                  </div>
                  <div className="row">
                    <button type="button" className="primary grow" disabled={routine.exercises.length === 0} onClick={() => startFromRoutine(data, id, routine, typeOf)}>
                      Start workout
                    </button>
                    <button type="button" aria-label={`Edit ${routine.name}`} onClick={() => navigate(`/routine/${id}`)}>
                      Edit
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </section>
  );
}


/** Create or edit a routine. */
export function RoutineEditScreen({ id }: { id: string }) {
  const data = useAppData();
  const isNew = id === "new";
  const stored = useLive((d) => (isNew ? Promise.resolve(undefined) : d.routine(id)), [id]);
  const exercises = useLive((d) => d.exercises());
  const folders = useLive((d) => d.routines().then((all) => [...new Set(all.flatMap((r) => (r.data.folder ? [r.data.folder] : [])))].sort()));
  const [form, setForm] = useState<RoutinePayload | null>(isNew ? { name: "", notes: "", exercises: [] } : null);
  const [errors, setErrors] = useState<Errors>({});
  const [picking, setPicking] = useState(false);
  const [dirty, setDirty] = useState(false);
  const unit = useWeightUnit();

  useEffect(() => {
    if (!isNew && stored?.data && !stored.deleted && !dirty) setForm(stored.data as RoutinePayload);
  }, [stored, isNew, dirty]);

  if (form === null) {
    return stored === undefined ? (
      <p className="muted">Loading…</p>
    ) : (
      <div className="card empty">
        <p>Routine not found.</p>
        <a href="#/routines">Back to routines</a>
      </div>
    );
  }

  const typeOf = (x: string): ExerciseType => exercises?.get(x)?.data.exercise_type ?? "weight_reps";
  const change = (next: RoutinePayload) => {
    setDirty(true);
    setForm(next);
  };
  const updateExercise = (i: number, patch: Partial<RoutinePayload["exercises"][number]>) =>
    change({ ...form, exercises: form.exercises.map((e, k) => (k === i ? { ...e, ...patch } : e)) });
  const updateSet = (i: number, j: number, patch: Partial<SetValues>) =>
    updateExercise(i, { planned_sets: form.exercises[i]!.planned_sets.map((s, k) => (k === j ? { ...s, ...patch } : s)) });
  const move = (i: number, by: number) => {
    const next = [...form.exercises];
    const [item] = next.splice(i, 1);
    next.splice(i + by, 0, item!);
    change({ ...form, exercises: next });
  };

  async function save(): Promise<string | null> {
    if (form === null) return null;
    const folder = form.folder?.trim() || null;
    // No folder is sent as no field, which servers from before folders also accept.
    const { folder: _, ...rest } = form;
    const clean: RoutinePayload = { ...rest, name: form.name.trim(), ...(folder === null ? {} : { folder }) };
    const found = validateRoutine(clean);
    setErrors(found);
    if (Object.keys(found).length > 0) return null;
    const routineId = isNew ? crypto.randomUUID() : id;
    await data.saveRoutine(routineId, clean);
    setDirty(false);
    return routineId;
  }

  async function remove() {
    if (!window.confirm("Delete this routine? Workouts started from it are kept.")) return;
    await data.remove("routine", id);
    navigate("/routines");
  }

  return (
    <section className="stack">
      <div className="row between sticky-actions">
        <a href="#/routines">← Routines</a>
        <div className="row">
          <button
            type="button"
            disabled={form.exercises.length === 0}
            onClick={async () => {
              const saved = dirty || isNew ? await save() : id;
              if (saved !== null) startFromRoutine(data, saved, { ...form, name: form.name.trim() }, typeOf);
            }}
          >
            Start
          </button>
          <button
            type="button"
            className="primary"
            disabled={!dirty && !isNew}
            onClick={async () => {
              if ((await save()) !== null) navigate("/routines");
            }}
          >
            Save
          </button>
        </div>
      </div>
      <Field label="Routine name" error={errors["/name"]}>
        {(c) => <input {...c} value={form.name} maxLength={100} placeholder="Push day" onChange={(e) => change({ ...form, name: e.target.value })} />}
      </Field>
      <Field label="Folder" error={errors["/folder"]}>
        {(c) => (
          <>
            <input {...c} value={form.folder ?? ""} maxLength={50} placeholder={NO_FOLDER} list="routine-folders" onChange={(e) => change({ ...form, folder: e.target.value })} />
            <datalist id="routine-folders">
              {(folders ?? []).map((f) => (
                <option key={f} value={f} />
              ))}
            </datalist>
          </>
        )}
      </Field>
      {form.exercises.map((exercise, i) => {
        const type = typeOf(exercise.exercise_id);
        const fields = SET_FIELDS[type];
        const name = exercises?.get(exercise.exercise_id)?.data.name ?? "Unknown exercise";
        return (
          <section key={`${exercise.exercise_id}-${i}`} className="card exercise-card" aria-label={name}>
            <div className="row between">
              <h3>{name}</h3>
              <div className="row tight">
                <button type="button" className="icon" aria-label={`Move ${name} up`} disabled={i === 0} onClick={() => move(i, -1)}>
                  ↑
                </button>
                <button type="button" className="icon" aria-label={`Move ${name} down`} disabled={i === form.exercises.length - 1} onClick={() => move(i, 1)}>
                  ↓
                </button>
                <button type="button" className="icon danger" aria-label={`Remove ${name}`} onClick={() => change({ ...form, exercises: form.exercises.filter((_, k) => k !== i) })}>
                  ×
                </button>
              </div>
            </div>
            <table className="sets">
              <thead>
                <tr>
                  <th scope="col">Set</th>
                  {fields.map((f) => (
                    <th key={f} scope="col">
                      {f === "weight_kg" ? weightLabel(type, unit) : fieldLabel(f)}
                    </th>
                  ))}
                  <th scope="col">
                    <span className="visually-hidden">Remove</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {exercise.planned_sets.map((set, j) => {
                  const kind = SET_TYPES.find((t) => t.value === set.set_type)!;
                  const working = exercise.planned_sets.slice(0, j + 1).filter((x) => x.set_type !== "warmup").length;
                  return (
                    <tr key={j} className={set.set_type === "warmup" ? "warmup" : undefined}>
                      <td>
                        <button
                          type="button"
                          className="set-kind"
                          title={`${kind.label}. Tap to change.`}
                          aria-label={`Set ${j + 1}: ${kind.label}. Change type`}
                          onClick={() => updateSet(i, j, { set_type: SET_TYPES[(SET_TYPES.indexOf(kind) + 1) % SET_TYPES.length]!.value })}
                        >
                          {kind.short || working}
                        </button>
                      </td>
                      {fields.map((f) => (
                        <td key={f}>
                          <NumberInput
                            value={shownValue(f, set[f], unit)}
                            onValue={(v) => updateSet(i, j, { [f]: storedValue(f, v, unit) })}
                            format={f === "duration_seconds" ? "duration" : "number"}
                            placeholder="–"
                            aria-label={`Set ${j + 1} ${fieldLabel(f, unit)}`}
                            aria-invalid={errors[`/exercises/${i}/planned_sets/${j}/${f}`] !== undefined}
                          />
                        </td>
                      ))}
                      <td>
                        <button
                          type="button"
                          className="icon subtle"
                          aria-label={`Remove set ${j + 1}`}
                          onClick={() => updateExercise(i, { planned_sets: exercise.planned_sets.filter((_, k) => k !== j) })}
                        >
                          ×
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="row between">
              <button
                type="button"
                onClick={() => {
                  const last = exercise.planned_sets.at(-1);
                  updateExercise(i, {
                    planned_sets: [
                      ...exercise.planned_sets,
                      last ? { ...last, set_type: "normal" } : { set_type: "normal", weight_kg: null, reps: null, duration_seconds: null, distance_m: null },
                    ],
                  });
                }}
              >
                + Add set
              </button>
              <Field label="Rest" className="rest" error={errors[`/exercises/${i}/rest_seconds`]}>
                {(c) => <NumberInput {...c} value={exercise.rest_seconds} onValue={(v) => updateExercise(i, { rest_seconds: v })} format="duration" placeholder="–" />}
              </Field>
            </div>
          </section>
        );
      })}
      {Object.keys(errors).some((k) => k.startsWith("/exercises")) ? (
        <p className="error" role="alert">
          Some values are out of range. They're marked in red.
        </p>
      ) : null}
      <button type="button" className="wide" onClick={() => setPicking(true)}>
        + Add exercises
      </button>
      <Field label="Notes" error={errors["/notes"]}>
        {(c) => <textarea {...c} value={form.notes} maxLength={5000} onChange={(e) => change({ ...form, notes: e.target.value })} />}
      </Field>
      {!isNew ? (
        <button type="button" className="danger" onClick={() => void remove()}>
          Delete routine
        </button>
      ) : null}
      {picking ? (
        <ExercisePicker
          onClose={() => setPicking(false)}
          onPick={(ids) => {
            setPicking(false);
            change({
              ...form,
              exercises: [
                ...form.exercises,
                ...ids.map((x) => ({
                  exercise_id: x,
                  superset_group: null,
                  rest_seconds: null,
                  notes: "",
                  planned_sets: [1, 2, 3].map(() => ({ set_type: "normal" as const, weight_kg: null, reps: null, duration_seconds: null, distance_m: null })),
                })),
              ],
            });
          }}
        />
      ) : null}
    </section>
  );
}
