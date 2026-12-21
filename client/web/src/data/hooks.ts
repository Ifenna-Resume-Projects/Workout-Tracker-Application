import { createContext, useContext, useEffect, useState, useSyncExternalStore } from "react";
import type { SyncStatus } from "@workout-tracker/sync-core";
import type { AppData } from "./app-data";

export const AppDataContext = createContext<AppData | null>(null);

export function useAppData(): AppData {
  const data = useContext(AppDataContext);
  if (data === null) throw new Error("useAppData outside AppDataContext");
  return data;
}

/**
 * Runs an async read now and again after every change, keeping the last result. Undefined
 * until the first read finishes.
 */
export function useLive<T>(read: (data: AppData) => Promise<T>, deps: readonly unknown[] = []): T | undefined {
  const data = useAppData();
  const [value, setValue] = useState<T | undefined>(undefined);
  useEffect(() => {
    let current = true;
    let version = 0;
    const run = () => {
      const mine = ++version;
      void read(data).then((result) => {
        if (current && mine === version) setValue(result);
      });
    };
    run();
    const unsubscribe = data.subscribe(run);
    return () => {
      current = false;
      unsubscribe();
    };
  }, [data, ...deps]);
  return value;
}

export function useSyncStatus(): SyncStatus {
  const data = useAppData();
  return useSyncExternalStore(
    (listener) => data.subscribe(listener),
    () => data.status,
  );
}
