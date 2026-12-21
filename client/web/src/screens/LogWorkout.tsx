import { useEffect, useState } from "react";
import type { WorkoutPayload, WorkoutSet } from "@workout-tracker/sync-core";
import { DEFAULT_REST_SECONDS, formatDuration, onlyDoneSets, validateSetValues, validateWorkout, type Errors } from "../domain";
import { clearDraft, loadDraft, saveDraft, type Draft } from "../data/drafts";
import { useAppData, useLive } from "../data/hooks";
import { navigate } from "../router";
import { Field } from "../ui/Field";
import { formatClock } from "../ui/NumberInput";
import { cancelRestAlarm, scheduleRestAlarm } from "../ui/rest-alarm";
import { WorkoutEditor } from "./WorkoutEditor";

function useNow(intervalMs: number): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

/** Errors without the ones for this set. */
function withoutSet(errors: Errors, e: number, s: number): Errors {
  const prefix = `/exercises/${e}/sets/${s}/`;
  return Object.fromEntries(Object.entries(errors).filter(([key]) => !key.startsWith(prefix)));
}

/**
 * The workout in progress. Every change is kept as a draft until Finish or Discard. Ticking a
 * set done starts the rest timer; Finish saves only the ticked sets.
 */
export function LogWorkoutScreen() {
  const data = useAppData();
  const [draft, setDraft] = useState<Draft | null>(() => loadDraft(data.user.userId));
  const [errors, setErrors] = useState<Errors>({});
  const exercises = useLive((d) => d.exercises());
  const now = useNow(draft?.timer ? 250 : 1000);

  useEffect(() => {
    if (draft === null) navigate("/", { replace: true });
  }, [draft]);

  // The rest timer ran out: clear it, and buzz where the browser can (not iOS).
  const timerOver = draft?.timer != null && now >= draft.timer.endsAt;
  useEffect(() => {
    if (!timerOver || draft === null) return;
    navigator.vibrate?.([200, 100, 200]);
    persist({ ...draft, timer: null });
  }, [timerOver]);

  if (draft === null) return null;
  const done = new Set(draft.done);
  const typeOf = (id: string) => exercises?.get(id)?.data.exercise_type;

  function persist(next: Draft) {
    saveDraft(data.user.userId, next);
    setDraft(next);
  }

  const update = (next: WorkoutPayload) => persist({ ...draft, data: next });

  function toggleDone(e: number, s: number, filled: WorkoutSet) {
    if (draft === null) return;
    if (done.has(filled.id)) {
      persist({ ...draft, done: draft.done.filter((id) => id !== filled.id) });
      return;
    }
    const exercise = draft.data.exercises[e]!;
    const found: Errors = {};
    validateSetValues(found, `/exercises/${e}/sets/${s}`, filled, typeOf(exercise.exercise_id));
    const others = withoutSet(errors, e, s);
    setErrors({ ...others, ...found });
    if (Object.keys(found).length > 0) return;

    const seconds = draft.rest[exercise.exercise_id] ?? DEFAULT_REST_SECONDS;
    const sets = exercise.sets.map((set, i) => (i === s ? filled : set));
    persist({
      ...draft,
      data: { ...draft.data, exercises: draft.data.exercises.map((x, i) => (i === e ? { ...x, sets } : x)) },
      done: [...draft.done, filled.id],
      timer: seconds > 0 ? { endsAt: Date.now() + seconds * 1000, seconds } : draft.timer,
    });
    if (seconds > 0) scheduleRestAlarm(seconds);
  }

  function adjustRest(by: number) {
    if (draft?.timer == null) return;
    const endsAt = draft.timer.endsAt + by * 1000;
    const left = (endsAt - Date.now()) / 1000;
    if (left <= 0) return skipRest();
    persist({ ...draft, timer: { endsAt, seconds: Math.max(1, draft.timer.seconds + by) } });
    scheduleRestAlarm(left);
  }

  function skipRest() {
    if (draft === null) return;
    cancelRestAlarm();
    persist({ ...draft, timer: null });
  }

  async function finish() {
    if (draft === null) return;
    const finished: WorkoutPayload = { ...draft.data, name: draft.data.name.trim(), ended_at: new Date().toISOString() };
    // Validate what is on screen, so error paths match the rows the user sees. Sets not ticked
    // aren't saved, so their mistakes don't matter.
    const found = validateWorkout(finished, typeOf);
    finished.exercises.forEach((exercise, e) =>
      exercise.sets.forEach((set, s) => {
        if (done.has(set.id)) return;
        for (const key of Object.keys(found)) if (key.startsWith(`/exercises/${e}/sets/${s}/`)) delete found[key];
      }),
    );
    const { workout: saved, skipped } = onlyDoneSets(finished, done);
    if (saved.exercises.length === 0) found["/exercises"] = "Tick ✓ on at least one set first";
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    if (skipped > 0 && !window.confirm(`${skipped} set(s) not ticked ✓ will be left out. Finish?`)) return;
    cancelRestAlarm();
    await data.saveWorkout(draft.id, saved);
    clearDraft(data.user.userId);
    navigate(`/`, { replace: true });
  }

  function discard() {
    if (!window.confirm("Discard this workout? Its sets will be lost.")) return;
    cancelRestAlarm();
    clearDraft(data.user.userId);
    setDraft(null);
  }

  const elapsed = Math.max(0, (now - Date.parse(draft.data.performed_at)) / 1000);
  const errorCount = Object.keys(errors).length;
  const timer = draft.timer !== null && now < draft.timer.endsAt ? draft.timer : null;
  // `now` can be up to a tick behind the tap that started the timer, so cap it at the full length.
  const left = timer === null ? 0 : Math.min(timer.seconds, Math.ceil((timer.endsAt - now) / 1000));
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
      {draft.data.exercises.length > 0 && draft.done.length === 0 ? (
        <p className="muted small">Tap ✓ when you finish a set. That logs it and starts your rest timer.</p>
      ) : null}
      <WorkoutEditor value={draft.data} onChange={update} errors={errors} workoutId={draft.id} done={done} onToggleDone={toggleDone} />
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
      {timer !== null ? (
        <div className="rest-bar" role="timer" aria-label="Rest timer">
          <div>
            <div className="muted small">Rest</div>
            <div className="timer">{formatClock(left)}</div>
          </div>
          <div className="track" aria-hidden="true">
            <div className="fill" style={{ width: `${Math.min(100, (left / timer.seconds) * 100)}%` }} />
          </div>
          <button type="button" onClick={() => adjustRest(-15)} aria-label="15 seconds less">
            −15
          </button>
          <button type="button" onClick={() => adjustRest(15)} aria-label="15 seconds more">
            +15
          </button>
          <button type="button" className="primary" onClick={skipRest}>
            Skip
          </button>
        </div>
      ) : null}
    </section>
  );
}
