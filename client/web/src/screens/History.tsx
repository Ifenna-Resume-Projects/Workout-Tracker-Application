import { formatDuration, setCount, volumeKg } from "../domain";
import { loadDraft, newDraft, saveDraft } from "../data/drafts";
import { useAppData, useLive } from "../data/hooks";
import { navigate } from "../router";
import { toUnit, useWeightUnit } from "../ui/units";

const dateFormat = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

/** Workouts, newest first. */
export function HistoryScreen() {
  const data = useAppData();
  const workouts = useLive((d) => d.workouts());
  const draft = loadDraft(data.user.userId);

  function start() {
    if (draft === null) saveDraft(data.user.userId, newDraft());
    navigate("/log");
  }
  const exercises = useLive((d) => d.exercises());
  const unit = useWeightUnit();

  if (workouts === undefined) return <p className="muted">Loading…</p>;
  return (
    <section className="stack">
      <div className="row between">
        <h1>History</h1>
        <button className="primary" type="button" onClick={start}>
          {draft ? "Resume workout" : "Start workout"}
        </button>
      </div>
      {draft ? (
        <a className="card resume" href="#/log">
          <strong>{draft.data.name}</strong> is in progress · {draft.data.exercises.length} exercises. Tap to continue.
        </a>
      ) : null}
      {workouts.length === 0 ? (
        <div className="card empty">
          <p>No workouts yet.</p>
          <p className="muted">Start one and log your sets. It works without a connection.</p>
        </div>
      ) : (
        <ul className="list">
          {workouts.map(({ id, data, status }) => {
            const start = new Date(data.performed_at);
            const seconds = (Date.parse(data.ended_at) - start.getTime()) / 1000;
            const names = data.exercises.map((e) => exercises?.get(e.exercise_id)?.data.name ?? "Exercise");
            return (
              <li key={id}>
                <a className="card workout-row" href={`#/workout/${id}`}>
                  <div className="row between">
                    <strong>{data.name}</strong>
                    {status !== "synced" ? <span className={`badge badge-${status}`}>{status === "pending" ? "Not synced" : "Needs review"}</span> : null}
                  </div>
                  <div className="muted small">
                    {dateFormat.format(start)} · {timeFormat.format(start)}
                  </div>
                  <div className="stats">
                    <span>{formatDuration(Math.max(0, seconds))}</span>
                    <span>{setCount(data)} sets</span>
                    <span>{(Math.round(toUnit(volumeKg(data), unit) * 10) / 10).toLocaleString()} {unit}</span>
                  </div>
                  {names.length > 0 ? <div className="muted small clip">{names.join(" · ")}</div> : null}
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
