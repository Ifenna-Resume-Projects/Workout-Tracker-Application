import {
  AutoSync,
  choicesFor,
  entityKey,
  entityStatus,
  IndexedDbStore,
  parked,
  RefreshingTokens,
  SyncEngine,
  HttpTransport,
  type EntityKey,
  type EntityStatus,
  type EntityType,
  type ExercisePayload,
  type LocalEntity,
  type ConflictReason,
  type MutationError,
  type Payload,
  type QueuedMutation,
  type ResolutionKind,
  type RoutinePayload,
  type SyncStatus,
  type WorkoutPayload,
} from "@workout-tracker/sync-core";
import { API_URL } from "../config";
import { localSession, type SignedInUser } from "../session";
import { Catalog } from "./catalog";

export interface Exercise {
  id: string;
  data: ExercisePayload;
  builtIn: boolean;
  /** Deleted custom exercises stay listed in old workouts, but not in pickers. */
  deleted: boolean;
}

export interface Item<T> {
  id: string;
  data: T;
  status: EntityStatus;
}

/** A parked mutation, as the review screen shows it. */
export interface ReviewItem {
  mutationId: string;
  entity: EntityType;
  entityId: string;
  op: QueuedMutation["op"];
  reason: ConflictReason | "rejected";
  error: MutationError | null;
  choices: ResolutionKind[];
  /** The local copy now, including edits made after the parked change. */
  local: Payload | null;
  localDeleted: boolean;
  /** The server's copy, when the conflict carried it. */
  server: Payload | null;
  serverDeleted: boolean;
}

/**
 * Everything one signed-in user's screens read and write, over sync-core. Each user has their
 * own IndexedDB database, so signing in as someone else never mixes data.
 */
export class AppData {
  readonly tokens: RefreshingTokens;
  readonly catalog = new Catalog();
  private readonly listeners = new Set<() => void>();
  private readonly cleanups: (() => void)[] = [];
  private auto: AutoSync | null = null;
  private exerciseCache: Map<string, Exercise> | null = null;

  private constructor(
    readonly user: SignedInUser,
    readonly store: IndexedDbStore,
    readonly engine: SyncEngine,
    tokens: RefreshingTokens,
  ) {
    this.tokens = tokens;
    this.cleanups.push(
      engine.onLocalChange(() => this.changed()),
      engine.onRemoteChange(() => this.changed()),
      engine.subscribe(() => this.emit()),
    );
  }

  static async open(user: SignedInUser): Promise<AppData> {
    const tokens = new RefreshingTokens({ baseUrl: API_URL, storage: localSession });
    const store = await IndexedDbStore.open({ name: `workout-tracker-${user.userId}` });
    const engine = new SyncEngine({ store, transport: new HttpTransport({ baseUrl: API_URL }), tokens });
    return new AppData(user, store, engine, tokens);
  }

  /** Starts syncing in the background and refreshes the catalog. */
  start(): void {
    this.auto = new AutoSync(this.engine);
    this.auto.start();
    void this.refreshCatalog();
  }

  /** Stops syncing, lets a sync already running finish, then closes the database. */
  async close(): Promise<void> {
    this.auto?.stop();
    for (const cleanup of this.cleanups) cleanup();
    await this.engine.whenIdle();
    this.store.close();
  }

  /** Called on every change to data or sync status. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  get status(): SyncStatus {
    return this.engine.status;
  }

  async refreshCatalog(): Promise<void> {
    try {
      const token = await this.tokens.accessToken();
      if (token !== null && (await this.catalog.refresh(token))) this.changed();
    } catch {
      // Offline: the cached catalog is used until the next start.
    }
  }

  async exercises(): Promise<Map<string, Exercise>> {
    if (this.exerciseCache === null) {
      const map = new Map<string, Exercise>();
      for (const e of this.catalog.exercises) map.set(e.id, { id: e.id, data: e.data, builtIn: true, deleted: false });
      for (const e of await this.store.listEntities("exercise")) {
        if (e.data !== null) map.set(e.id, { id: e.id, data: e.data as ExercisePayload, builtIn: false, deleted: e.deleted });
      }
      this.exerciseCache = map;
    }
    return this.exerciseCache;
  }

  async workouts(): Promise<Item<WorkoutPayload>[]> {
    const items = await this.items<WorkoutPayload>("workout");
    return items.sort((a, b) => b.data.performed_at.localeCompare(a.data.performed_at));
  }

  async routines(): Promise<Item<RoutinePayload>[]> {
    const items = await this.items<RoutinePayload>("routine");
    return items.sort((a, b) => a.data.name.localeCompare(b.data.name));
  }

  async workout(id: string): Promise<LocalEntity | undefined> {
    return this.store.getEntity(entityKey("workout", id));
  }

  async routine(id: string): Promise<LocalEntity | undefined> {
    return this.store.getEntity(entityKey("routine", id));
  }

  async parked(): Promise<QueuedMutation[]> {
    return this.store.read([], (s) => parked(s));
  }

  async review(): Promise<ReviewItem[]> {
    return this.store.read([], (s) =>
      parked(s).map((m) => {
        const local = s.entities.get(entityKey(m.entity, m.entityId));
        const server = m.conflict?.server_entity ?? null;
        return {
          mutationId: m.mutationId,
          entity: m.entity,
          entityId: m.entityId,
          op: m.op,
          reason: m.state === "rejected" ? "rejected" : m.conflict!.reason,
          error: m.error ?? null,
          choices: choicesFor(s, m),
          local: local?.data ?? m.payload,
          localDeleted: local?.deleted ?? m.op === "delete",
          server: server?.data ?? null,
          serverDeleted: server?.deleted ?? m.conflict?.reason === "deleted",
        };
      }),
    );
  }

  /**
   * Applies the user's choice. For keepMine, `payload` replaces the local copy (a rename, or a
   * fixed version); without it, the local copy as it is now is sent.
   */
  async resolve(mutationId: string, kind: ResolutionKind, payload?: Payload): Promise<string | undefined> {
    const choice =
      kind === "keepMine" ? (payload === undefined ? { kind } : { kind, payload }) : ({ kind } as { kind: "keepTheirs" | "keepBoth" | "useExisting" });
    const result = await this.engine.resolve(mutationId, choice);
    this.syncNow();
    return result.newEntityId;
  }

  saveExercise(id: string, data: ExercisePayload): Promise<void> {
    return this.engine.save("exercise", id, data);
  }

  saveWorkout(id: string, data: WorkoutPayload): Promise<void> {
    return this.engine.save("workout", id, data);
  }

  saveRoutine(id: string, data: RoutinePayload): Promise<void> {
    return this.engine.save("routine", id, data);
  }

  remove(type: EntityType, id: string): Promise<void> {
    return this.engine.delete(type, id);
  }

  /** Syncs now, ignoring any backoff (the user asked). */
  syncNow(): void {
    void this.engine.sync({ ignoreBackoff: true });
  }

  private async items<T>(type: EntityType): Promise<Item<T>[]> {
    const entities = await this.store.listEntities(type);
    const statuses = await this.store.read([], (s) => {
      const map = new Map<EntityKey, EntityStatus>();
      for (const m of s.queue) {
        const key = entityKey(m.entity, m.entityId);
        if (!map.has(key)) map.set(key, entityStatus(s, key));
      }
      return map;
    });
    return entities
      .filter((e) => !e.deleted && e.data !== null)
      .map((e) => ({ id: e.id, data: e.data as T, status: statuses.get(entityKey(type, e.id)) ?? "synced" }));
  }

  private changed(): void {
    this.exerciseCache = null;
    this.emit();
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}
