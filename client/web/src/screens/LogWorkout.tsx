import { useEffect, useState } from "react";
import type { WorkoutPayload } from "@workout-tracker/sync-core";
import { formatDuration, isBlankSet, validateWorkout, withoutBlankSets, type Errors } from "../domain";
import { clearDraft, loadDraft, saveDraft, type Draft } from "../data/drafts";
import { useAppData, useLive } from "../data/hooks";
import { navigate } from "../router";
import { Field } from "../ui/Field";
import { WorkoutEditor } from "./WorkoutEditor";

function useNow(intervalMs: number): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

/** The workout in progress. Every change is kept as a draft until Finish or Discard. */
export function LogWorkoutScreen() {
  const data = useAppData();
  const [draft, setDraft] = useState<Draft | null>(() => loadDraft(data.user.userId));
  const [errors, setErrors] = useState<Errors>({});
  const exercises = useLive((d) => d.exercises());
  const now = useNow(1000);

  useEffect(() => {
    if (draft === null) navigate("/", { replace: true });
  }, [draft]);
  if (draft === null) return null;

  const update = (next: WorkoutPayload) => {
    const updated = { ...draft, data: next };
    saveDraft(data.user.userId, updated);
    setDraft(updated);
  };

  async function finish() {
    if (draft === null) return;
    const done: WorkoutPayload = { ...draft.data, name: draft.data.name.trim(), ended_at: new Date().toISOString() };
    const typeOf = (id: string) => exercises?.get(id)?.data.exercise_type;
    // Sets left blank were not done (a routine plans them ahead); they are left out, not errors.
    const { workout: cleaned, blankSets, emptyExercises } = withoutBlankSets(done, typeOf);
    // Validate what is on screen, so error paths match the rows the user sees.
    const found = validateWorkout(done, typeOf);
    done.exercises.forEach((exercise, e) =>
      exercise.sets.forEach((set, s) => {
        if (isBlankSet(set, typeOf(exercise.exercise_id))) for (const key of Object.keys(found)) if (key.startsWith(`/exercises/${e}/sets/${s}/`)) delete found[key];
      }),
    );
    if (cleaned.exercises.length === 0) found["/exercises"] = "Log at least one set first";
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const skipped = [blankSets > 0 ? `${blankSets} empty set(s)` : "", emptyExercises > 0 ? `${emptyExercises} exercise(s) with no sets` : ""].filter(Boolean);
    if (skipped.length > 0 && !window.confirm(`${skipped.join(" and ")} will be left out. Finish?`)) return;
    await data.saveWorkout(draft.id, cleaned);
    clearDraft(data.user.userId);
    navigate(`/`, { replace: true });
  }

  function discard() {
    if (!window.confirm("Discard this workout? Its sets will be lost.")) return;
    clearDraft(data.user.userId);
    setDraft(null);
  }

  const elapsed = Math.max(0, (now - Date.parse(draft.data.performed_at)) / 1000);
  const errorCount = Object.keys(errors).length;
  return (
    <section className="stack">
      <div className="row between sticky-actions">
        <div>
          <div className="muted small">In progress</div>
          <div className="timer" aria-live="off">
            {formatDuration(elapsed)}
          </div>
        </div>
        <button type="button" className="primary" onClick={() => void finish()}>
          Finish
        </button>
      </div>
      <Field label="Workout name" error={errors["/name"]}>
        {(c) => <input {...c} value={draft.data.name} maxLength={200} onChange={(e) => update({ ...draft.data, name: e.target.value })} />}
      </Field>
      <WorkoutEditor value={draft.data} onChange={update} errors={errors} workoutId={draft.id} />
      <Field label="Notes" error={errors["/notes"]}>
        {(c) => <textarea {...c} value={draft.data.notes} onChange={(e) => update({ ...draft.data, notes: e.target.value })} />}
      </Field>
      {errorCount > 0 ? (
        <p className="error" role="alert">
          {errors["/exercises"] ?? "Some sets need fixing. They're marked in red."}
        </p>
      ) : null}
      <button type="button" className="danger" onClick={discard}>
        Discard workout
      </button>
    </section>
  );
}
