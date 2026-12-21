import { useMemo, useState, type FormEvent } from "react";
import type { ExercisePayload, ExerciseType } from "@workout-tracker/sync-core";
import { EQUIPMENT, EXERCISE_TYPES, humanize, MUSCLES, validateExercise, type Errors } from "../domain";
import { useAppData, useLive } from "../data/hooks";
import type { Exercise } from "../data/app-data";
import { Field } from "../ui/Field";

/** Filters exercises by a search box and a muscle; shared with the exercise picker. */
export function useExerciseFilter(all: Exercise[]) {
  const [query, setQuery] = useState("");
  const [muscle, setMuscle] = useState("");
  const visible = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return all
      .filter((e) => !e.deleted)
      .filter((e) => muscle === "" || e.data.primary_muscle === muscle)
      .filter((e) => words.every((w) => e.data.name.toLowerCase().includes(w)))
      .sort((a, b) => a.data.name.localeCompare(b.data.name));
  }, [all, query, muscle]);
  const controls = (
    <div className="row filters">
      <input type="search" placeholder="Search exercises" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search exercises" />
      <select value={muscle} onChange={(e) => setMuscle(e.target.value)} aria-label="Muscle">
        <option value="">All muscles</option>
        {MUSCLES.map((m) => (
          <option key={m} value={m}>
            {humanize(m)}
          </option>
        ))}
      </select>
    </div>
  );
  return { visible, controls };
}

export function ExercisesScreen() {
  const exercises = useLive((d) => d.exercises());
  const usedIds = useLive(async (d) => new Set((await d.workouts()).flatMap((w) => w.data.exercises.map((e) => e.exercise_id))));
  const [editing, setEditing] = useState<Exercise | "new" | null>(null);
  const all = useMemo(() => [...(exercises?.values() ?? [])], [exercises]);
  const { visible, controls } = useExerciseFilter(all);

  if (exercises === undefined) return <p className="muted">Loading…</p>;
  return (
    <section className="stack">
      <div className="row between">
        <h1>Exercises</h1>
        <button className="primary" type="button" onClick={() => setEditing("new")}>
          New exercise
        </button>
      </div>
      {editing !== null ? (
        <ExerciseForm
          key={editing === "new" ? "new" : editing.id}
          existing={editing === "new" ? null : editing}
          others={all.filter((e) => !e.builtIn && !e.deleted && (editing === "new" || e.id !== editing.id))}
          typeLocked={editing !== "new" && (usedIds?.has(editing.id) ?? true)}
          onDone={() => setEditing(null)}
        />
      ) : null}
      {controls}
      {visible.length === 0 ? <p className="muted">No exercises match.</p> : null}
      <ul className="list">
        {visible.map((e) => (
          <li key={e.id} className="card exercise-row">
            <div>
              <strong>{e.data.name}</strong>
              <div className="muted small">
                {humanize(e.data.primary_muscle)} · {humanize(e.data.equipment)}
              </div>
            </div>
            {e.builtIn ? (
              <span className="badge">Built-in</span>
            ) : (
              <button type="button" className="link" onClick={() => setEditing(e)}>
                Edit
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

interface FormProps {
  existing: Exercise | null;
  others: Exercise[];
  /** The type can't change once sets are logged with it. */
  typeLocked: boolean;
  onDone(): void;
  onCreated?(id: string): void;
}

export function ExerciseForm({ existing, others, typeLocked, onDone, onCreated }: FormProps) {
  const data = useAppData();
  const [form, setForm] = useState<ExercisePayload>(
    existing?.data ?? { name: "", exercise_type: "weight_reps", equipment: "barbell", primary_muscle: "chest" },
  );
  const [errors, setErrors] = useState<Errors>({});

  async function submit(event: FormEvent) {
    event.preventDefault();
    const clean = { ...form, name: form.name.trim() };
    const found = validateExercise(clean);
    if (others.some((o) => o.data.name.toLowerCase() === clean.name.toLowerCase())) found["/name"] = "You already have an exercise with this name";
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const id = existing?.id ?? crypto.randomUUID();
    await data.saveExercise(id, clean);
    onCreated?.(id);
    onDone();
  }

  async function remove() {
    if (existing === null || !window.confirm(`Delete ${existing.data.name}? Workouts that used it keep it.`)) return;
    await data.remove("exercise", existing.id);
    onDone();
  }

  return (
    <form className="card stack" onSubmit={submit} noValidate>
      <h2>{existing ? "Edit exercise" : "New exercise"}</h2>
      <Field label="Name" error={errors["/name"]}>
        {(c) => <input {...c} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={100} autoFocus />}
      </Field>
      <Field label="What you record" hint={typeLocked ? "Fixed, because sets are logged with it." : undefined}>
        {(c) => (
          <select
            {...c}
            value={form.exercise_type}
            disabled={typeLocked}
            onChange={(e) => setForm({ ...form, exercise_type: e.target.value as ExerciseType })}
          >
            {EXERCISE_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        )}
      </Field>
      <div className="row">
        <Field label="Equipment" className="grow">
          {(c) => (
            <select {...c} value={form.equipment} onChange={(e) => setForm({ ...form, equipment: e.target.value })}>
              {EQUIPMENT.map((x) => (
                <option key={x} value={x}>
                  {humanize(x)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Main muscle" className="grow">
          {(c) => (
            <select {...c} value={form.primary_muscle} onChange={(e) => setForm({ ...form, primary_muscle: e.target.value })}>
              {MUSCLES.map((x) => (
                <option key={x} value={x}>
                  {humanize(x)}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      <div className="row between">
        <div className="row">
          <button className="primary" type="submit">
            Save
          </button>
          <button type="button" onClick={onDone}>
            Cancel
          </button>
        </div>
        {existing ? (
          <button type="button" className="danger" onClick={remove}>
            Delete
          </button>
        ) : null}
      </div>
    </form>
  );
}
