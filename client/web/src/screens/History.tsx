import { formatDuration, setCount, volumeKg } from "../domain";
import { useLive } from "../data/hooks";

const dateFormat = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

/** Workouts, newest first. */
export function HistoryScreen() {
  const workouts = useLive((d) => d.workouts());
  const exercises = useLive((d) => d.exercises());

  if (workouts === undefined) return <p className="muted">Loading…</p>;
  return (
    <section className="stack">
      <h1>History</h1>
      {workouts.length === 0 ? (
        <div className="card empty">
          <p>No workouts yet.</p>
          <p className="muted">Workouts you log on any device appear here.</p>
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
                    <span>{volumeKg(data).toLocaleString()} kg</span>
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
