import { useEffect, useMemo, useRef, useState } from "react";
import { humanize } from "../domain";
import { useLive } from "../data/hooks";
import { ExerciseForm, useExerciseFilter } from "./Exercises";

interface Props {
  onPick(exerciseIds: string[]): void;
  onClose(): void;
}

/** A full-screen list to pick one or more exercises, or create a custom one on the spot. */
export function ExercisePicker({ onPick, onClose }: Props) {
  const exercises = useLive((d) => d.exercises());
  const all = useMemo(() => [...(exercises?.values() ?? [])], [exercises]);
  const { visible, controls } = useExerciseFilter(all);
  const [picked, setPicked] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const dialog = useRef<HTMLDivElement>(null);

  useEffect(() => {
    dialog.current?.querySelector<HTMLInputElement>("input")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  return (
    <div className="overlay">
      <div className="sheet stack" role="dialog" aria-modal="true" aria-labelledby="picker-title" ref={dialog}>
        <div className="row between">
          <h2 id="picker-title">Add exercises</h2>
          <button type="button" className="link" onClick={onClose}>
            Close
          </button>
        </div>
        {creating ? (
          <ExerciseForm
            existing={null}
            others={all.filter((e) => !e.builtIn && !e.deleted)}
            typeLocked={false}
            onDone={() => setCreating(false)}
            onCreated={(id) => setPicked((p) => [...p, id])}
          />
        ) : (
          <button type="button" onClick={() => setCreating(true)}>
            Create a custom exercise
          </button>
        )}
        {controls}
        <ul className="list picker-list">
          {visible.map((e) => {
            const on = picked.includes(e.id);
            return (
              <li key={e.id}>
                <button type="button" className={`pick ${on ? "on" : ""}`} aria-pressed={on} onClick={() => toggle(e.id)}>
                  <span>
                    <strong>{e.data.name}</strong>
                    <span className="muted small"> · {humanize(e.data.primary_muscle)}</span>
                  </span>
                  <span className="check" aria-hidden="true">
                    {on ? picked.indexOf(e.id) + 1 : ""}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        <div className="sheet-footer">
          <button type="button" className="primary wide" disabled={picked.length === 0} onClick={() => onPick(picked)}>
            {picked.length === 0 ? "Pick exercises" : `Add ${picked.length} exercise${picked.length === 1 ? "" : "s"}`}
          </button>
        </div>
      </div>
    </div>
  );
}
