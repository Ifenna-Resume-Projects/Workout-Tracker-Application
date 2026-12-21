/** The part of the Web Locks API sync-core uses. */
export interface Locks {
  /** Runs `fn` holding the named lock, or returns null at once if `ifAvailable` and it's taken. */
  run<T>(name: string, options: { ifAvailable: boolean }, fn: () => Promise<T>): Promise<T | null>;
}

interface WebLockManager {
  request(name: string, options: { ifAvailable?: boolean }, callback: (lock: unknown) => Promise<unknown>): Promise<unknown>;
}

/** Locks shared by every tab of the origin, through `navigator.locks`. */
export function webLocks(manager: WebLockManager): Locks {
  return {
    async run(name, options, fn) {
      let ran = false;
      let result: Awaited<ReturnType<typeof fn>> | null = null;
      await manager.request(name, { ifAvailable: options.ifAvailable }, async (lock) => {
        if (lock === null) return;
        ran = true;
        result = await fn();
      });
      return ran ? result : null;
    },
  };
}

/** Locks within this JavaScript realm only. For tests, and browsers without Web Locks. */
export function localLocks(): Locks {
  const held = new Map<string, Promise<unknown>>();
  return {
    async run(name, options, fn) {
      const previous = held.get(name);
      if (previous !== undefined && options.ifAvailable) return null;
      const run = (previous ?? Promise.resolve()).catch(() => undefined).then(fn);
      const tail = run.catch(() => undefined);
      held.set(name, tail);
      try {
        return await run;
      } finally {
        if (held.get(name) === tail) held.delete(name);
      }
    },
  };
}

/** Web Locks when the platform has them, otherwise locks for this tab only. */
export function defaultLocks(): Locks {
  const manager = (globalThis as { navigator?: { locks?: WebLockManager } }).navigator?.locks;
  // Some environments define navigator.locks as null rather than leaving it out.
  return manager != null && typeof manager.request === "function" ? webLocks(manager) : localLocks();
}
