import type { ExercisePayload } from "@workout-tracker/sync-core";
import { fetchCatalog } from "../api";

const KEY = "wt.catalog";

export interface BuiltIn {
  id: string;
  data: ExercisePayload;
}

interface Cached {
  etag: string | null;
  exercises: BuiltIn[];
}

/** The built-in exercises, kept in localStorage so they work offline and revalidated by ETag. */
export class Catalog {
  private cached: Cached;

  constructor(private readonly storage: Storage = localStorage) {
    const raw = storage.getItem(KEY);
    this.cached = raw === null ? { etag: null, exercises: [] } : (JSON.parse(raw) as Cached);
  }

  get exercises(): BuiltIn[] {
    return this.cached.exercises;
  }

  /** True if the list changed. Throws if the server can't be reached; the cached list stays. */
  async refresh(accessToken: string): Promise<boolean> {
    const result = await fetchCatalog(accessToken, this.cached.etag);
    if (result === null) return false;
    this.cached = {
      etag: result.etag,
      exercises: result.body.exercises.map(({ id, ...data }) => ({ id, data })),
    };
    this.storage.setItem(KEY, JSON.stringify(this.cached));
    return true;
  }
}
