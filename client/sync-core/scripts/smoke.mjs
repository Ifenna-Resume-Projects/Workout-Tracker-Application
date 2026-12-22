// End-to-end check against a running backend: node scripts/smoke.mjs http://localhost:8080
// Uses the built package (npm run build) with IndexedDB from fake-indexeddb. It registers a
// throwaway user, so run it only against a local or test server.
import { IDBFactory } from "fake-indexeddb";
import assert from "node:assert/strict";
import {
  entityKey,
  HttpTransport,
  IndexedDbStore,
  localLocks,
  RefreshingTokens,
  SyncEngine,
} from "../dist/index.js";

const baseUrl = process.argv[2] ?? "http://localhost:8080";
const id = () => crypto.randomUUID();
const step = (text) => console.log(`ok  ${text}`);

const email = `smoke-${id()}@example.test`;
const registered = await fetch(`${baseUrl}/api/v1/auth/register`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email, password: "correct horse battery staple", display_name: "Smoke" }),
});
assert.equal(registered.status, 201, await registered.clone().text());
const tokensBody = await registered.json();
step("registered a throwaway user");

let saved = null;
const storage = { load: async () => saved && { ...saved }, save: async (s) => void (saved = s) };
const locks = localLocks();
const tokens = new RefreshingTokens({ baseUrl, storage, locks });
await tokens.signIn(tokensBody);

async function device(name) {
  const store = await IndexedDbStore.open({ indexedDB: new IDBFactory(), name });
  const transport = new HttpTransport({ baseUrl });
  return { store, transport, engine: new SyncEngine({ store, transport, tokens, locks, isOnline: () => true }) };
}

const exercise = (name) => ({ name, exercise_type: "weight_reps", equipment: "barbell", primary_muscle: "quadriceps" });
const workout = (exerciseId, name) => ({
  name,
  notes: "",
  routine_id: null,
  performed_at: "2026-12-20T09:00:00Z",
  ended_at: "2026-12-20T10:00:00Z",
  time_zone: "Europe/London",
  exercises: [
    {
      exercise_id: exerciseId,
      superset_group: null,
      notes: "",
      sets: [{ id: id(), set_type: "normal", weight_kg: 100, reps: 5, duration_seconds: null, distance_m: null, rpe: null }],
    },
  ],
});

// 1. Offline edits on one device, synced in one go.
const a = await device("device-a");
const squat = id();
const legDay = id();
const squatName = `Smoke squat ${id().slice(0, 8)}`;
await a.engine.save("exercise", squat, exercise(squatName));
await a.engine.save("workout", legDay, workout(squat, "Leg day"));
await a.engine.save("workout", legDay, workout(squat, "Leg day (edited)"));
let status = await a.engine.sync();
assert.equal(status.phase, "idle");
assert.equal(status.pending, 0);
assert.equal((await a.store.getEntity(entityKey("workout", legDay))).serverVersion, 1);
step("device A synced an exercise and a workout that references it");

// 2. Device B starts empty and pulls what A pushed.
const b = await device("device-b");
const remote = [];
b.engine.onRemoteChange((keys) => remote.push(...keys));
assert.equal((await b.engine.sync()).phase, "idle");
// New accounts also start with the server's starter routines (Day 1: Push, and so on).
const ours = remote.filter((key) => !key.startsWith("routine:"));
assert.deepEqual(ours.sort(), [entityKey("exercise", squat), entityKey("workout", legDay)].sort());
assert.equal(remote.length - ours.length, 3, "the three starter routines");
const pulled = await b.store.getEntity(entityKey("workout", legDay));
assert.equal(pulled.serverVersion, 1);
assert.equal(pulled.data.name, "Leg day (edited)");
step("device B pulled A's exercise and workout");

// 3. Version conflict: B edits first.
await b.engine.save("workout", legDay, workout(squat, "Edited on B"));
assert.equal((await b.engine.sync()).pending, 0);
await a.engine.save("workout", legDay, workout(squat, "Edited on A"));
status = await a.engine.sync();
assert.equal(status.parked, 1);
const parked = await a.store.read([], (s) => s.queue[0]);
assert.equal(parked.conflict.reason, "version_mismatch");
assert.equal(parked.conflict.server_version, 2);
step("device A's stale edit was parked as version_mismatch");
await a.engine.resolve(parked.mutationId, { kind: "keepMine" });
status = await a.engine.sync();
assert.deepEqual([status.pending, status.parked], [0, 0]);
assert.equal((await a.store.getEntity(entityKey("workout", legDay))).serverVersion, 3);
step("keep mine resent it against version 2 and it applied as version 3");

// 4. Duplicate exercise name across devices: use the existing one.
const otherSquat = id();
const benchDay = id();
await b.engine.save("exercise", otherSquat, exercise(squatName.toUpperCase()));
await b.engine.save("workout", benchDay, workout(otherSquat, "B's workout"));
status = await b.engine.sync();
assert.deepEqual([status.pending, status.parked], [1, 1]);
const dup = await b.store.read([], (s) => s.queue.find((m) => m.state === "conflict"));
assert.equal(dup.conflict.reason, "duplicate_name");
assert.equal(dup.conflict.server_entity.id, squat);
step("device B's exercise got duplicate_name; its workout waited instead of failing");
await b.engine.resolve(dup.mutationId, { kind: "useExisting" });
status = await b.engine.sync();
assert.deepEqual([status.pending, status.parked], [0, 0]);
assert.equal((await b.store.getEntity(entityKey("workout", benchDay))).data.exercises[0].exercise_id, squat);
step("use existing rewrote the workout to the server's exercise and it applied");

// 5. Delete converges to a tombstone.
await a.engine.delete("workout", legDay);
assert.equal((await a.engine.sync()).pending, 0);
const tombstone = await a.store.getEntity(entityKey("workout", legDay));
assert.deepEqual([tombstone.deleted, tombstone.serverVersion], [true, 4]);
step("delete applied as a tombstone at version 4");
await b.engine.sync();
const seenByB = await b.store.getEntity(entityKey("workout", legDay));
assert.deepEqual([seenByB.deleted, seenByB.serverVersion, seenByB.data.name], [true, 4, "Edited on A"]);
step("device B pulled the tombstone and kept the last content");

// 6. An expired access token is refreshed (and the refresh token rotated) before sending.
const before = saved.refreshToken;
saved = { ...saved, accessExpiresAt: Date.now() - 1 };
await a.engine.save("exercise", squat, exercise(`${squatName} (renamed)`));
assert.equal((await a.engine.sync()).pending, 0);
assert.notEqual(saved.refreshToken, before);
step("expired access token refreshed and refresh token rotated");

// 7. The same key and body sent twice: the second answer is a replay.
const replayBody = JSON.stringify({
  client_id: id(),
  mutations: [{ mutation_id: id(), entity: "exercise", op: "create", entity_id: id(), base_version: null, client_created_at: new Date().toISOString(), payload: exercise(`Smoke row ${id().slice(0, 8)}`) }],
});
const key = id();
const token = await tokens.accessToken();
const first = await a.transport.push(key, replayBody, token);
const second = await a.transport.push(key, replayBody, token);
assert.equal(first.kind, "ok");
assert.equal(first.response.results[0].status, "APPLIED");
assert.deepEqual(second, first);
step("a resent batch with the same Idempotency-Key got the stored answer");

console.log("\nsmoke test passed");
