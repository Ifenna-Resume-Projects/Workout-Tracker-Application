export interface Exercise {
  id: number;
  name: string;
}

export interface WorkoutSet {
  id: number;
  exercise_id: number;
  reps: number;
  weight_kg: number;
}

export interface Workout {
  id: number;
  performed_on: string; // YYYY-MM-DD
  notes: string;
  sets: WorkoutSet[];
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method };
  if (body !== undefined) {
    init.headers = { "Content-Type": "application/json" };
    init.body = JSON.stringify(body);
  }

  let response: Response;
  try {
    response = await fetch(path, init);
  } catch {
    throw new ApiError(0, "Can't reach the server. Check your connection and try again.");
  }

  const text = await response.text();
  let data: unknown;
  try {
    data = text === "" ? undefined : JSON.parse(text);
  } catch {
    // Not from our API, for example a proxy's own error page.
    throw new ApiError(response.status, `Unexpected reply from the server (${response.status}).`);
  }
  if (!response.ok) {
    const message = (data as { error?: string } | undefined)?.error;
    throw new ApiError(response.status, message ?? `Request failed (${response.status}).`);
  }
  return data as T;
}

export const listExercises = () => request<Exercise[]>("GET", "/exercises");

export const createExercise = (name: string) => request<Exercise>("POST", "/exercises", { name });

export const listWorkouts = () => request<Workout[]>("GET", "/workouts");

export const createWorkout = (performed_on: string, notes: string) =>
  request<Workout>("POST", "/workouts", { performed_on, notes });

export const addSet = (workoutId: number, set: Omit<WorkoutSet, "id">) =>
  request<WorkoutSet>("POST", `/workouts/${workoutId}/sets`, set);
