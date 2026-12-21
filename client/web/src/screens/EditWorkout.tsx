import { useEffect, useState } from "react";
import type { WorkoutPayload } from "@workout-tracker/sync-core";
import { validateWorkout, type Errors } from "../domain";
import { useAppData, useLive } from "../data/hooks";
import { navigate } from "../router";
import { Field } from "../ui/Field";
import { WorkoutEditor } from "./WorkoutEditor";

/** "2026-12-20T18:00:00Z" → "2026-12-20T13:00" in the browser's zone, for datetime-local. */
export function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromLocalInput(value: string): string {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString();
}

/** A logged workout: change anything, or delete it. */
export function EditWorkoutScreen({ id }: { id: string }) {
  const data = useAppData();
  const stored = useLive((d) => d.workout(id), [id]);
  const exercises = useLive((d) => d.exercises());
  const [form, setForm] = useState<WorkoutPayload | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    // Take the stored copy until the user starts editing; after that, theirs wins.
    if (stored?.data && !stored.deleted && !dirty) setForm(stored.data as WorkoutPayload);
  }, [stored, dirty]);

  if (stored === undefined && form === null) return <p className="muted">Loading…</p>;
  if (form === null || stored?.deleted) {
    return (
      <div className="card empty">
        <p>{stored?.deleted ? "This workout was deleted." : "Workout not found."}</p>
        <a href="#/">Back to history</a>
      </div>
    );
  }

  const change = (next: WorkoutPayload) => {
    setDirty(true);
    setForm(next);
  };

  async function save() {
    if (form === null) return;
    const clean = { ...form, name: form.name.trim() };
    const found = validateWorkout(clean, (x) => exercises?.get(x)?.data.exercise_type);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    await data.saveWorkout(id, clean);
    navigate("/");
  }

  async function remove() {
    if (!window.confirm("Delete this workout? This can't be undone.")) return;
    await data.remove("workout", id);
    navigate("/");
  }

  return (
    <section className="stack">
      <div className="row between sticky-actions">
        <a href="#/">← History</a>
        <div className="row">
          <button type="button" onClick={() => navigate("/")}>
            {dirty ? "Cancel" : "Close"}
          </button>
          <button type="button" className="primary" disabled={!dirty} onClick={() => void save()}>
            Save
          </button>
        </div>
      </div>
      <Field label="Workout name" error={errors["/name"]}>
        {(c) => <input {...c} value={form.name} maxLength={200} onChange={(e) => change({ ...form, name: e.target.value })} />}
      </Field>
      <div className="row">
        <Field label="Started" className="grow" error={errors["/performed_at"]}>
          {(c) => (
            <input {...c} type="datetime-local" value={toLocalInput(form.performed_at)} onChange={(e) => change({ ...form, performed_at: fromLocalInput(e.target.value) })} />
          )}
        </Field>
        <Field label="Finished" className="grow" error={errors["/ended_at"]}>
          {(c) => (
            <input {...c} type="datetime-local" value={toLocalInput(form.ended_at)} onChange={(e) => change({ ...form, ended_at: fromLocalInput(e.target.value) })} />
          )}
        </Field>
      </div>
      <WorkoutEditor value={form} onChange={change} errors={errors} workoutId={id} />
      <Field label="Notes" error={errors["/notes"]}>
        {(c) => <textarea {...c} value={form.notes} onChange={(e) => change({ ...form, notes: e.target.value })} />}
      </Field>
      {Object.keys(errors).length > 0 ? (
        <p className="error" role="alert">
          Some fields need fixing. They're marked in red.
        </p>
      ) : null}
      <button type="button" className="danger" onClick={() => void remove()}>
        Delete workout
      </button>
    </section>
  );
}
