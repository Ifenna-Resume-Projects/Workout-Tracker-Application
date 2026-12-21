import { useState } from "react";
import type { ExercisePayload, Payload, ResolutionKind, RoutinePayload, WorkoutPayload } from "@workout-tracker/sync-core";
import { setCount } from "../domain";
import type { ReviewItem } from "../data/app-data";
import { useAppData, useLive } from "../data/hooks";
import { navigate } from "../router";

const NOUN = { exercise: "exercise", routine: "routine", workout: "workout" } as const;

function title(item: ReviewItem): string {
  const data = (item.local ?? item.server) as { name?: string } | null;
  return data?.name ?? `A ${NOUN[item.entity]}`;
}

/** What happened, in words a lifter would use. */
function explain(item: ReviewItem): string {
  const noun = NOUN[item.entity];
  switch (item.reason) {
    case "version_mismatch":
    case "already_exists":
      return item.op === "delete"
        ? `You deleted this ${noun}, but it was changed on another device first.`
        : `This ${noun} was changed on another device while you edited it here.`;
    case "deleted":
      return `This ${noun} was deleted on another device while you edited it here.`;
    case "not_found":
      return `The server doesn't have this ${noun} any more.`;
    case "duplicate_name":
      return `You already have an exercise called "${(item.server as ExercisePayload | null)?.name ?? title(item)}", created on another device.`;
    case "missing_reference":
      return `This ${noun} uses an exercise or routine the server doesn't know about.`;
    case "rejected":
      return `The server couldn't accept this change: ${item.error?.message ?? "unknown reason"}${item.error?.path ? ` (at ${item.error.path})` : ""}.`;
  }
}

function summary(entity: ReviewItem["entity"], data: Payload | null, deleted: boolean): string {
  if (deleted || data === null) return "Deleted";
  if (entity === "workout") {
    const w = data as WorkoutPayload;
    return `${w.name} · ${w.exercises.length} exercises · ${setCount(w)} sets`;
  }
  if (entity === "routine") return `${(data as RoutinePayload).name} · ${(data as RoutinePayload).exercises.length} exercises`;
  return (data as ExercisePayload).name;
}

const LABELS: Record<ResolutionKind, (item: ReviewItem) => string> = {
  keepTheirs: (i) => (i.server !== null || i.serverDeleted ? "Use the other device's version" : "Discard my change"),
  keepMine: (i) =>
    i.reason === "deleted" ? "Restore my version" : i.reason === "not_found" ? "Create it again" : i.reason === "rejected" ? "Send my fixed version" : "Keep my version",
  keepBoth: () => "Keep both",
  useExisting: () => "Use the existing exercise",
};

/** Conflicts and rejected changes, each with the choices that make sense for it. */
export function ReviewScreen() {
  const items = useLive((d) => d.review());
  if (items === undefined) return <p className="muted">Loading…</p>;
  return (
    <section className="stack">
      <h1>Review</h1>
      {items.length === 0 ? (
        <div className="card empty">
          <p>Nothing to review.</p>
          <p className="muted">Everything you logged has reached the server.</p>
        </div>
      ) : (
        <>
          <p className="muted">These changes couldn't be synced as they are. Nothing is lost until you choose.</p>
          <ul className="list">
            {items.map((item) => (
              <ReviewCard key={item.mutationId} item={item} />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function ReviewCard({ item }: { item: ReviewItem }) {
  const data = useAppData();
  const [busy, setBusy] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(title(item));

  async function choose(kind: ResolutionKind, payload?: Payload) {
    setBusy(true);
    try {
      const created = await data.resolve(item.mutationId, kind, payload);
      if (created) navigate(`/workout/${created}`);
    } finally {
      setBusy(false);
    }
  }

  const choices = item.choices.filter((c) => !(c === "keepMine" && (item.reason === "duplicate_name" || item.reason === "rejected")));
  return (
    <li className="card stack review">
      <div>
        <strong>{title(item)}</strong>
        <p className="muted small">{explain(item)}</p>
      </div>
      {item.server !== null || item.serverDeleted ? (
        <dl className="compare">
          <dt>On this device</dt>
          <dd>{summary(item.entity, item.local, item.localDeleted)}</dd>
          <dt>{item.reason === "duplicate_name" ? "Existing exercise" : "On the server"}</dt>
          <dd>{summary(item.entity, item.server, item.serverDeleted)}</dd>
        </dl>
      ) : null}
      <div className="row">
        {choices.map((kind) => (
          <button key={kind} type="button" className={kind === "keepMine" ? "primary" : undefined} disabled={busy} onClick={() => void choose(kind)}>
            {LABELS[kind](item)}
          </button>
        ))}
        {item.reason === "duplicate_name" && !renaming ? (
          <button type="button" disabled={busy} onClick={() => setRenaming(true)}>
            Rename mine
          </button>
        ) : null}
        {item.reason === "rejected" && item.entity !== "exercise" ? (
          <button type="button" onClick={() => navigate(`/${item.entity}/${item.entityId}`)}>
            Open to fix
          </button>
        ) : null}
        {item.reason === "rejected" && item.local !== null ? (
          <button type="button" className="primary" disabled={busy} onClick={() => void choose("keepMine", item.local!)}>
            {LABELS.keepMine(item)}
          </button>
        ) : null}
      </div>
      {renaming ? (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            const clean = name.trim();
            if (clean !== "") void choose("keepMine", { ...(item.local as ExercisePayload), name: clean });
          }}
        >
          <input aria-label="New name" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} className="grow" autoFocus />
          <button type="submit" className="primary" disabled={busy}>
            Save name
          </button>
        </form>
      ) : null}
    </li>
  );
}
