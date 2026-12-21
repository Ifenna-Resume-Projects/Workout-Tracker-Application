import type { SyncEngine } from "./engine.js";

interface EventSource {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

export interface AutoSyncOptions {
  /** Sync this long after the last local change. */
  debounceMs?: number;
  /**
   * While the page is visible, sync this long after the last sync, to pick up other devices'
   * changes. It also keeps a free-tier server awake while someone uses the app; null turns it off.
   */
  pollMs?: number | null;
  /** Receives `online`. Defaults to `globalThis` (the window). */
  window?: EventSource;
  /** Receives `visibilitychange`. Defaults to `globalThis.document`. */
  document?: EventSource & { visibilityState: string };
}

/**
 * Decides when to sync: at once on start, on coming back online and when the page becomes
 * visible; shortly after local changes; at the retry time the engine reports; and every few
 * minutes while the page is visible.
 */
export class AutoSync {
  private readonly debounceMs: number;
  private readonly pollMs: number | null;
  private readonly win: EventSource | undefined;
  private readonly doc: (EventSource & { visibilityState: string }) | undefined;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private unsubscribe: (() => void) | null = null;
  private started = false;

  constructor(
    private readonly engine: SyncEngine,
    options: AutoSyncOptions = {},
  ) {
    this.debounceMs = options.debounceMs ?? 2_000;
    this.pollMs = options.pollMs === undefined ? 5 * 60_000 : options.pollMs;
    this.win = options.window ?? (typeof (globalThis as Partial<EventSource>).addEventListener === "function" ? (globalThis as unknown as EventSource) : undefined);
    this.doc = options.document ?? (globalThis as { document?: EventSource & { visibilityState: string } }).document;
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.win?.addEventListener("online", this.onOnline);
    this.doc?.addEventListener("visibilitychange", this.onVisibility);
    this.unsubscribe = this.engine.onLocalChange(this.onLocalChange);
    void this.run(true);
  }

  stop(): void {
    if (!this.started) return;
    this.started = false;
    this.win?.removeEventListener("online", this.onOnline);
    this.doc?.removeEventListener("visibilitychange", this.onVisibility);
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.clear();
  }

  private readonly onOnline = () => void this.run(true);

  private readonly onVisibility = () => {
    if (this.doc?.visibilityState === "visible") void this.run(true);
  };

  private readonly onLocalChange = () => {
    if (this.debounceTimer !== null) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.run(true);
    }, this.debounceMs);
  };

  private async run(ignoreBackoff: boolean): Promise<void> {
    if (!this.started) return;
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    const status = await this.engine.sync({ ignoreBackoff });
    if (!this.started || this.retryTimer !== null) return;
    let delay: number;
    if (status.nextAttemptAt !== null) delay = Math.max(0, status.nextAttemptAt - Date.now());
    else if (this.pollMs !== null && status.phase !== "signed_out" && status.phase !== "error") delay = this.pollMs;
    else return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      // A hidden page waits for visibilitychange instead of polling.
      if (status.nextAttemptAt === null && this.doc !== undefined && this.doc.visibilityState !== "visible") return;
      void this.run(false);
    }, delay);
  }

  private clear(): void {
    if (this.debounceTimer !== null) clearTimeout(this.debounceTimer);
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.debounceTimer = null;
    this.retryTimer = null;
  }
}
