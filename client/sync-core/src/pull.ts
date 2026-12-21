import { entityKey, keyOf, type EntityKey, type SyncState } from "./model.js";
import type { PullResponse } from "./protocol.js";

/** The entities a page names, to load them with the store. */
export function pulledKeys(page: PullResponse): EntityKey[] {
  return page.changes.map((c) => entityKey(c.entity, c.state.id));
}

/**
 * Stores one page from the change feed and advances the cursor, in the caller's transaction.
 * An entity with queued or parked mutations is left alone: those changes are newer from this
 * device's point of view, and the push settles any conflict. Returns the entities that changed.
 */
export function applyPulled(state: SyncState, page: PullResponse): EntityKey[] {
  const pending = new Set(state.queue.map(keyOf));
  const changed: EntityKey[] = [];
  for (const change of page.changes) {
    const key = entityKey(change.entity, change.state.id);
    if (pending.has(key)) continue;
    const local = state.entities.get(key);
    const server = change.state;
    if (local !== undefined && local.serverVersion !== null) {
      if (local.serverVersion > server.version) continue; // an older copy arriving late
      if (local.serverVersion === server.version && local.deleted === server.deleted) continue; // nothing new
    }
    state.entities.set(key, {
      type: change.entity,
      id: server.id,
      // A tombstone has no data; keep the last content so the UI can still show what it was.
      data: server.data ?? local?.data ?? null,
      deleted: server.deleted,
      serverVersion: server.version,
    });
    changed.push(key);
  }
  state.meta.pullCursor = Math.max(state.meta.pullCursor, page.cursor);
  return changed;
}
