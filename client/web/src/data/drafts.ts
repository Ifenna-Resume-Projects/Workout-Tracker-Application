import type { WorkoutPayload } from "@workout-tracker/sync-core";

/** The workout being logged right now. One per user, in localStorage so a reload keeps it. */
export interface Draft {
  id: string;
  data: WorkoutPayload;
  /** Ids of the sets ticked done. Finish saves only these. */
  done: string[];
  /** Rest after a set, in seconds, by exercise id: from the routine the workout started from. */
  rest: Record<string, number>;
  /** The rest timer running now, if any. Kept here so a reload doesn't lose it. */
  timer: RestTimer | null;
}

export interface RestTimer {
  /** Epoch milliseconds. */
  endsAt: number;
  /** Its full length, for the progress bar. */
  seconds: number;
}

const key = (userId: string) => `wt.draft.${userId}`;

export function loadDraft(userId: string): Draft | null {
  const raw = localStorage.getItem(key(userId));
  if (raw === null) return null;
  const draft = JSON.parse(raw) as Partial<Draft> & Pick<Draft, "id" | "data">;
  return {
    id: draft.id,
    data: draft.data,
    // A draft from before sets could be ticked: count every set with a value in it as done,
    // which is what Finish used to save.
    done:
      draft.done ??
      draft.data.exercises.flatMap((e) =>
        e.sets.filter((s) => [s.weight_kg, s.reps, s.duration_seconds, s.distance_m].some((v) => v !== null)).map((s) => s.id),
      ),
    rest: draft.rest ?? {},
    timer: draft.timer ?? null,
  };
}

export function saveDraft(userId: string, draft: Draft): void {
  localStorage.setItem(key(userId), JSON.stringify(draft));
}

export function clearDraft(userId: string): void {
  localStorage.removeItem(key(userId));
}

export function timeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

export function defaultName(start: Date): string {
  const hour = start.getHours();
  if (hour < 5) return "Night workout";
  if (hour < 12) return "Morning workout";
  if (hour < 17) return "Afternoon workout";
  if (hour < 21) return "Evening workout";
  return "Night workout";
}

export function newDraft(now: Date = new Date()): Draft {
  const iso = now.toISOString();
  return {
    id: crypto.randomUUID(),
    data: { name: defaultName(now), notes: "", routine_id: null, performed_at: iso, ended_at: iso, time_zone: timeZone(), exercises: [] },
    done: [],
    rest: {},
    timer: null,
  };
}
