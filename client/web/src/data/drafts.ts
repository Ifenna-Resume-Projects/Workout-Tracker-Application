import type { WorkoutPayload } from "@workout-tracker/sync-core";

/** The workout being logged right now. One per user, in localStorage so a reload keeps it. */
export interface Draft {
  id: string;
  data: WorkoutPayload;
}

const key = (userId: string) => `wt.draft.${userId}`;

export function loadDraft(userId: string): Draft | null {
  const raw = localStorage.getItem(key(userId));
  return raw === null ? null : (JSON.parse(raw) as Draft);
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
  };
}
