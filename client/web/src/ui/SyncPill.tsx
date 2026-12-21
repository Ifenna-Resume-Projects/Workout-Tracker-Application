import type { SyncStatus } from "@workout-tracker/sync-core";
import { useAppData, useSyncStatus } from "../data/hooks";
import { navigate } from "../router";

function describe(status: SyncStatus, now: number): { text: string; tone: "ok" | "busy" | "warn" | "bad" } {
  if (status.parked > 0) return { text: `${status.parked} to review`, tone: "bad" };
  switch (status.phase) {
    case "syncing":
      return { text: "Syncing…", tone: "busy" };
    case "offline":
      return { text: status.pending > 0 ? `Offline · ${status.pending} waiting` : "Offline", tone: "warn" };
    case "waiting": {
      const seconds = status.nextAttemptAt === null ? 0 : Math.max(1, Math.round((status.nextAttemptAt - now) / 1000));
      return { text: `Server busy · retry in ${seconds}s`, tone: "warn" };
    }
    case "signed_out":
      return { text: "Signed out", tone: "bad" };
    case "error":
      return { text: "Sync stopped", tone: "bad" };
    case "idle":
      return status.pending > 0 ? { text: `${status.pending} waiting`, tone: "busy" } : { text: "Synced", tone: "ok" };
  }
}

/** Where sync stands, in one glance. Tapping it syncs now, or opens the review screen. */
export function SyncPill() {
  const data = useAppData();
  const status = useSyncStatus();
  const { text, tone } = describe(status, Date.now());
  const title = status.error ?? (status.lastSyncedAt === null ? "Not synced yet" : `Last synced ${new Date(status.lastSyncedAt).toLocaleTimeString()}`);
  return (
    <button
      type="button"
      className={`pill pill-${tone}`}
      title={title}
      onClick={() => (status.parked > 0 ? navigate("/review") : data.syncNow())}
    >
      <span className="dot" aria-hidden="true" />
      {text}
    </button>
  );
}
