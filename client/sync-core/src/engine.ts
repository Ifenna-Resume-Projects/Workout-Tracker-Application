import { retryWait } from "./backoff.js";
import type { TokenProvider } from "./auth.js";
import { defaultLocks, type Locks } from "./locks.js";
import { defaultEnv, entityKey, parked, type EntityKey, type Env, type InflightBatch } from "./model.js";
import type { EntityType, PayloadFor } from "./protocol.js";
import { applyPulled, pulledKeys } from "./pull.js";
import { abandonInflight, applyResponse, deleteEntity, nextBatch, recordRetry, saveEntity, splitInflight } from "./queue.js";
import { resolve as resolveMutation, type Resolution } from "./resolve.js";
import type { SyncStore } from "./store.js";
import type { PullOutcome, PushOutcome, Transport } from "./transport.js";

/**
 * - `idle`: nothing left to send (parked mutations may still wait for the user).
 * - `syncing`: this tab or another one is sending.
 * - `waiting`: the server answered with a retryable error; next try at `nextAttemptAt`.
 * - `offline`: the server couldn't be reached; next try at `nextAttemptAt`.
 * - `signed_out`: no valid session. Sign in again; the queue is kept.
 * - `error`: the server refused a batch as malformed (400 or 422): a client bug. Syncing stops
 *   until the app restarts; the queue is kept.
 */
export type SyncPhase = "idle" | "syncing" | "waiting" | "offline" | "signed_out" | "error";

export interface SyncStatus {
  phase: SyncPhase;
  /** Mutations queued or in flight. */
  pending: number;
  /** Conflicts and rejections waiting for the user. */
  parked: number;
  nextAttemptAt: number | null;
  error: string | null;
  lastSyncedAt: number | null;
}

export interface SyncEngineOptions {
  store: SyncStore;
  transport: Transport;
  tokens: TokenProvider;
  env?: Env;
  locks?: Locks;
  random?: () => number;
  clock?: () => number;
  /** Call health first when the server hasn't been heard from for this long (free tiers sleep). */
  warmUpAfterMs?: number;
  isOnline?: () => boolean;
}

const SYNC_LOCK = "workout-tracker-sync";

type PassResult = Pick<SyncStatus, "phase" | "nextAttemptAt" | "error">;

/**
 * Sends the queue to the server, then pulls what changed elsewhere. One tab at a time syncs,
 * under a Web Lock; the others see `syncing`. Local changes go through `save`, `delete` and `resolve` so they are queued in
 * the same transaction as the change itself.
 */
export class SyncEngine {
  private readonly store: SyncStore;
  private readonly transport: Transport;
  private readonly tokens: TokenProvider;
  private readonly env: Env;
  private readonly locks: Locks;
  private readonly random: () => number;
  private readonly clock: () => number;
  private readonly warmUpAfterMs: number;
  private readonly isOnline: () => boolean;

  private running: Promise<SyncStatus> | null = null;
  private rerun = false;
  private rerunIgnoresBackoff = false;
  private lastContact: number | null = null;
  private fatal: string | null = null;
  private current: SyncStatus = { phase: "idle", pending: 0, parked: 0, nextAttemptAt: null, error: null, lastSyncedAt: null };
  private readonly statusListeners = new Set<(status: SyncStatus) => void>();
  private readonly changeListeners = new Set<() => void>();
  private readonly remoteListeners = new Set<(keys: EntityKey[]) => void>();
  private pullAttempt = 0;
  private pullRetryAt: number | null = null;

  constructor(options: SyncEngineOptions) {
    this.store = options.store;
    this.transport = options.transport;
    this.tokens = options.tokens;
    this.env = options.env ?? defaultEnv;
    this.locks = options.locks ?? defaultLocks();
    this.random = options.random ?? Math.random;
    this.clock = options.clock ?? Date.now;
    this.warmUpAfterMs = options.warmUpAfterMs ?? 10 * 60_000;
    this.isOnline = options.isOnline ?? (() => (globalThis as { navigator?: { onLine?: boolean } }).navigator?.onLine ?? true);
  }

  get status(): SyncStatus {
    return this.current;
  }

  /** Resolves once no sync is running, without starting one. Await it before closing the store. */
  async whenIdle(): Promise<void> {
    while (this.running !== null) await this.running.catch(() => undefined);
  }

  /** Calls `listener` with every new status. Returns a function that unsubscribes. */
  subscribe(listener: (status: SyncStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  /** Calls `listener` after each local change, so a scheduler can sync soon after. */
  onLocalChange(listener: () => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  /** Calls `listener` with the entities a pull changed, so the UI can reload them. */
  onRemoteChange(listener: (keys: EntityKey[]) => void): () => void {
    this.remoteListeners.add(listener);
    return () => this.remoteListeners.delete(listener);
  }

  async save<T extends EntityType>(type: T, id: string, data: PayloadFor[T]): Promise<void> {
    await this.store.update([entityKey(type, id)], (s) => saveEntity(s, this.env, type, id, data));
    await this.changed();
  }

  async delete(type: EntityType, id: string): Promise<void> {
    await this.store.update([entityKey(type, id)], (s) => deleteEntity(s, this.env, type, id));
    await this.changed();
  }

  /** Applies the user's choice for a parked mutation. Returns the new workout ID for keepBoth. */
  async resolve(mutationId: string, choice: Resolution): Promise<{ newEntityId?: string }> {
    // useExisting writes the server's exercise, which may already be stored locally.
    const extra = await this.store.read([], (s) => {
      const existing = s.queue.find((m) => m.mutationId === mutationId)?.conflict?.server_entity;
      return existing ? [entityKey("exercise", existing.id)] : [];
    });
    const result = await this.store.update(extra as EntityKey[], (s) => resolveMutation(s, this.env, mutationId, choice));
    await this.changed();
    return result;
  }

  /**
   * Sends everything that can be sent, then resolves with the resulting status. Calls made while
   * a sync runs share it, and one more pass follows to pick up what changed meanwhile.
   * `ignoreBackoff` sends at once even if a retry is scheduled for later (on app open, coming
   * back online, the page becoming visible, or after a local change).
   */
  sync(options: { ignoreBackoff?: boolean } = {}): Promise<SyncStatus> {
    if (this.running !== null) {
      this.rerun = true;
      this.rerunIgnoresBackoff ||= options.ignoreBackoff ?? false;
      return this.running;
    }
    this.running = (async () => {
      let ignoreBackoff = options.ignoreBackoff ?? false;
      let result: PassResult;
      do {
        this.rerun = false;
        result = await this.pass(ignoreBackoff);
        ignoreBackoff = this.rerunIgnoresBackoff;
        this.rerunIgnoresBackoff = false;
      } while (this.rerun && (result.phase === "idle" || ignoreBackoff));
      return this.publish(result);
    })().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async pass(ignoreBackoff: boolean): Promise<PassResult> {
    if (this.fatal !== null) return { phase: "error", nextAttemptAt: null, error: this.fatal };
    if (!this.isOnline()) return { phase: "offline", nextAttemptAt: null, error: null };
    await this.publish({ phase: "syncing", nextAttemptAt: null, error: null });
    const result = await this.locks.run(SYNC_LOCK, { ifAvailable: true }, async () => {
      const pushed = await this.drain(ignoreBackoff);
      return pushed.phase === "idle" ? this.pullAll(ignoreBackoff) : pushed;
    });
    // Null: another tab holds the lock and is sending this same queue.
    return result ?? { phase: "syncing", nextAttemptAt: null, error: null };
  }

  private async drain(ignoreBackoff: boolean): Promise<PassResult> {
    let skipBackoff = ignoreBackoff;
    for (;;) {
      const batch = await this.store.update([], (s) => nextBatch(s, this.env));
      if (batch === null) return { phase: "idle", nextAttemptAt: null, error: null };
      if (!skipBackoff && batch.notBefore > this.clock()) {
        return { phase: "waiting", nextAttemptAt: batch.notBefore, error: null };
      }
      skipBackoff = false;

      if (!(await this.warmUp())) {
        return this.retryLater(batch, { kind: "retry", retryAfterMs: null, reason: "health check failed", reachedServer: false });
      }

      const outcome = await this.send(batch);
      if (outcome === "signed_out") return { phase: "signed_out", nextAttemptAt: null, error: null };

      switch (outcome.kind) {
        case "ok":
          await this.store.update([], (s) => applyResponse(s, this.env, batch.key, outcome.response));
          this.lastContact = this.clock();
          this.current = { ...this.current, lastSyncedAt: this.lastContact };
          continue;
        case "split":
          await this.store.update([], splitInflight);
          continue;
        case "retry":
          return this.retryLater(batch, outcome);
        case "unauthorized":
          return { phase: "signed_out", nextAttemptAt: null, error: null };
        case "fatal":
          await this.store.update([], abandonInflight);
          this.fatal = `The server refused a sync request (HTTP ${outcome.status}): ${outcome.detail}`;
          return { phase: "error", nextAttemptAt: null, error: this.fatal };
      }
    }
  }

  /** Pulls every page after the stored cursor. Each page and its cursor commit together. */
  private async pullAll(ignoreBackoff: boolean): Promise<PassResult> {
    if (!ignoreBackoff && this.pullRetryAt !== null && this.pullRetryAt > this.clock()) {
      return { phase: "waiting", nextAttemptAt: this.pullRetryAt, error: null };
    }
    for (;;) {
      if (!(await this.warmUp())) return this.pullFailed({ kind: "retry", retryAfterMs: null, reason: "health check failed", reachedServer: false });
      const cursor = await this.store.read([], (s) => s.meta.pullCursor);
      const outcome = await this.authorized((token) => this.transport.pull(cursor, token));
      if (outcome === "signed_out" || outcome.kind === "unauthorized") return { phase: "signed_out", nextAttemptAt: null, error: null };
      if (outcome.kind === "retry") return this.pullFailed(outcome);
      if (outcome.kind === "fatal") {
        // Not a reason to stop pushing; report it and try again on the next trigger.
        return { phase: "error", nextAttemptAt: null, error: `The server refused a pull (HTTP ${outcome.status}): ${outcome.detail}` };
      }
      const page = outcome.response;
      const changed = await this.store.update(pulledKeys(page), (s) => applyPulled(s, page));
      this.lastContact = this.clock();
      this.pullAttempt = 0;
      this.pullRetryAt = null;
      this.current = { ...this.current, lastSyncedAt: this.lastContact };
      if (changed.length > 0) for (const listener of this.remoteListeners) listener(changed);
      if (!page.has_more || page.changes.length === 0) return { phase: "idle", nextAttemptAt: null, error: null };
    }
  }

  private pullFailed(outcome: Extract<PullOutcome, { kind: "retry" }>): PassResult {
    if (outcome.reachedServer) this.lastContact = this.clock();
    const wait = retryWait(this.pullAttempt++, outcome.retryAfterMs, this.random);
    this.pullRetryAt = this.clock() + wait;
    return { phase: outcome.reachedServer ? "waiting" : "offline", nextAttemptAt: this.pullRetryAt, error: null };
  }

  /** Calls health first if the server may be asleep. False if it couldn't be reached. */
  private async warmUp(): Promise<boolean> {
    if (this.lastContact !== null && this.clock() - this.lastContact <= this.warmUpAfterMs) return true;
    if (!(await this.transport.health())) return false;
    this.lastContact = this.clock();
    return true;
  }

  /** Sends a batch, refreshing the token once after a 401 and resending the same key and body. */
  private send(batch: InflightBatch): Promise<PushOutcome | "signed_out"> {
    return this.authorized((token) => this.transport.push(batch.key, batch.body, token));
  }

  /** Runs a request with the access token, refreshing it once after a 401. */
  private async authorized<O extends { kind: string }>(
    request: (token: string) => Promise<O>,
  ): Promise<O | "signed_out" | Extract<PushOutcome, { kind: "retry" }>> {
    try {
      const token = await this.tokens.accessToken();
      if (token === null) return "signed_out";
      const outcome = await request(token);
      if (outcome.kind !== "unauthorized") return outcome;
      const fresh = await this.tokens.refresh(token);
      if (fresh === null) return "signed_out";
      return await request(fresh);
    } catch (error) {
      // A token refresh that couldn't reach the server.
      return { kind: "retry", retryAfterMs: null, reason: String(error), reachedServer: false };
    }
  }

  private async retryLater(batch: InflightBatch, outcome: Extract<PushOutcome, { kind: "retry" }>): Promise<PassResult> {
    if (outcome.reachedServer) this.lastContact = this.clock();
    const wait = retryWait(batch.attempt, outcome.retryAfterMs, this.random);
    const now = this.clock();
    await this.store.update([], (s) => recordRetry(s, wait, now));
    return { phase: outcome.reachedServer ? "waiting" : "offline", nextAttemptAt: now + wait, error: null };
  }

  private async changed(): Promise<void> {
    await this.publish({ phase: this.current.phase, nextAttemptAt: this.current.nextAttemptAt, error: this.current.error });
    for (const listener of this.changeListeners) listener();
  }

  private async publish(result: PassResult): Promise<SyncStatus> {
    const counts = await this.store.read([], (s) => ({
      pending: s.queue.filter((m) => m.state === "queued" || m.state === "in_flight").length,
      parked: parked(s).length,
    }));
    this.current = { ...this.current, ...result, ...counts };
    for (const listener of this.statusListeners) listener(this.current);
    return this.current;
  }
}
