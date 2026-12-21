import { describe, expect, it } from "vitest";
import { entityKey, localLocks, MemoryStore, SyncEngine, type ExercisePayload, type WorkoutPayload } from "../src/index.js";
import { FakeServer, FakeTokens } from "./fake-server.js";
import { EX1, EX2, exercise, sent, testEnv, W1, workout } from "./fixtures.js";

function setup(options: { store?: MemoryStore; server?: FakeServer; locks?: ReturnType<typeof localLocks> } = {}) {
  const store = options.store ?? new MemoryStore("client-1");
  const server = options.server ?? new FakeServer();
  const tokens = new FakeTokens(server);
  let now = 1_000_000;
  const engine = new SyncEngine({
    store,
    transport: server,
    tokens,
    env: testEnv(),
    locks: options.locks ?? localLocks(),
    random: () => 0.5,
    clock: () => now,
    isOnline: () => true,
  });
  return { store, server, tokens, engine, advance: (ms: number) => (now += ms), now: () => now };
}

describe("SyncEngine", () => {
  it("syncs offline edits in order, chaining versions, and empties the queue", async () => {
    const { engine, server, store } = setup();
    await engine.save("exercise", EX1, exercise("Squat"));
    await engine.save("workout", W1, workout(EX1, "Monday"));
    await engine.save("workout", W1, workout(EX1, "Monday (edited)"));
    const status = await engine.sync();
    expect(status).toMatchObject({ phase: "idle", pending: 0, parked: 0 });
    // create+update merged before sending: one batch, two creates.
    expect(server.calls).toHaveLength(1);
    expect(server.rows.get(W1)).toMatchObject({ version: 1, data: { name: "Monday (edited)" } });

    await engine.save("workout", W1, workout(EX1, "v2"));
    await engine.sync();
    await engine.save("workout", W1, workout(EX1, "v3"));
    await engine.sync();
    expect(server.rows.get(W1)).toMatchObject({ version: 3, data: { name: "v3" } });
    expect(await store.getEntity(entityKey("workout", W1))).toMatchObject({ serverVersion: 3 });
  });

  it("warms the server up with a health call first, then not again while it's awake", async () => {
    const { engine, server, advance } = setup();
    await engine.save("exercise", EX1, exercise());
    await engine.sync();
    await engine.save("exercise", EX1, exercise("Front squat"));
    await engine.sync();
    expect(server.healthCalls).toBe(1);
    advance(11 * 60_000);
    await engine.save("exercise", EX1, exercise("Back squat"));
    await engine.sync();
    expect(server.healthCalls).toBe(2);
  });

  it("warms the server up before the first pull too", async () => {
    const { engine, server } = setup();
    expect(await engine.sync()).toMatchObject({ phase: "idle" });
    expect(server.healthCalls).toBe(1);
    expect(server.pullCalls).toBe(1);
  });

  it("resends the same key and body after a lost response, and the change applies once", async () => {
    const { engine, server, advance } = setup();
    await engine.save("exercise", EX1, exercise());
    server.faults.push({ kind: "lostResponse" });
    const first = await engine.sync();
    expect(first.phase).toBe("waiting");
    expect(first.nextAttemptAt).toBeGreaterThan(0);
    // A change made meanwhile doesn't alter the stored batch.
    await engine.save("exercise", EX1, exercise("Renamed"));
    advance(10_000);
    expect(await engine.sync()).toMatchObject({ phase: "idle", pending: 0 });
    expect(server.calls[1]!.key).toBe(server.calls[0]!.key);
    expect(server.calls[1]!.body).toBe(server.calls[0]!.body);
    expect(server.rows.get(EX1)).toMatchObject({ version: 2, data: { name: "Renamed" } });
  });

  it("waits for Retry-After and backs off, unless told to ignore the backoff", async () => {
    const { engine, server, now } = setup();
    await engine.save("exercise", EX1, exercise());
    server.faults.push({ kind: "status", status: 503, retryAfterSeconds: 5 });
    const waiting = await engine.sync();
    // attempt 0 with random 0.5 gives 1 s of backoff; Retry-After raises it to 5 s.
    expect(waiting).toMatchObject({ phase: "waiting", nextAttemptAt: now() + 5000 });
    expect(await engine.sync()).toMatchObject({ phase: "waiting" });
    expect(server.calls).toHaveLength(1);
    expect(await engine.sync({ ignoreBackoff: true })).toMatchObject({ phase: "idle", pending: 0 });
    expect(server.calls).toHaveLength(2);
  });

  it("grows the backoff with each failed attempt", async () => {
    const { engine, server, advance, now } = setup();
    await engine.save("exercise", EX1, exercise());
    const waits: number[] = [];
    for (let i = 0; i < 4; i++) {
      server.faults.push({ kind: "status", status: 500 });
      const status = await engine.sync({ ignoreBackoff: true });
      waits.push(status.nextAttemptAt! - now());
      advance(1);
    }
    expect(waits).toEqual([1000, 2000, 4000, 8000]);
  });

  it("reports offline when the server can't be reached", async () => {
    const { engine, server } = setup();
    await engine.save("exercise", EX1, exercise());
    server.up = false;
    expect(await engine.sync()).toMatchObject({ phase: "offline", pending: 1 });
    expect(server.calls).toHaveLength(0);
    server.up = true;
    expect(await engine.sync({ ignoreBackoff: true })).toMatchObject({ phase: "idle", pending: 0 });
  });

  it("refreshes the token once after a 401 and resends the same key and body", async () => {
    const { engine, server, tokens } = setup();
    await engine.save("exercise", EX1, exercise());
    server.validTokens.clear();
    expect(await engine.sync()).toMatchObject({ phase: "idle", pending: 0 });
    expect(tokens.refreshes).toBe(1);
    expect(server.calls.map((c) => c.token)).toEqual(["token-1", "token-2"]);
    expect(server.calls[1]!.key).toBe(server.calls[0]!.key);
  });

  it("is signed out when a refreshed token is refused too, and keeps the queue", async () => {
    const { engine, server } = setup();
    await engine.save("exercise", EX1, exercise());
    server.faults.push({ kind: "unauthorized" }, { kind: "unauthorized" });
    expect(await engine.sync()).toMatchObject({ phase: "signed_out", pending: 1 });
  });

  it("splits a batch after 413 until it fits", async () => {
    const { engine, server, store } = setup();
    server.maxMutations = 3;
    const env = testEnv();
    for (let i = 0; i < 10; i++) await engine.save("exercise", env.newId(), exercise(`E${i}`));
    expect(await engine.sync()).toMatchObject({ phase: "idle", pending: 0 });
    expect(server.rows.size).toBe(10);
    // 10 and 5 are refused; then 2 and 3 go, 4 is refused (back to 2), and 2 and 3 finish.
    expect(server.calls.map((c) => sent(c.body).mutations.length)).toEqual([10, 5, 2, 3, 4, 2, 3]);
    expect(await store.read([], (s) => s.meta.batchLimit)).toBe(4);
  });

  it("stops with an error on 422 and keeps every change", async () => {
    const { engine, server } = setup();
    await engine.save("exercise", EX1, exercise());
    server.faults.push({ kind: "status", status: 422 });
    const status = await engine.sync();
    expect(status).toMatchObject({ phase: "error", pending: 1 });
    expect(status.error).toContain("422");
    expect(await engine.sync({ ignoreBackoff: true })).toMatchObject({ phase: "error" });
    expect(server.calls).toHaveLength(1);
  });

  it("shares one run between concurrent calls and picks up changes made during it", async () => {
    const { engine, server } = setup();
    await engine.save("exercise", EX1, exercise());
    const a = engine.sync();
    const b = engine.sync();
    await engine.save("exercise", EX2, exercise("Bench"));
    const [sa, sb] = await Promise.all([a, b]);
    expect(sa).toBe(sb);
    expect(sa).toMatchObject({ phase: "idle", pending: 0 });
    expect(server.rows.has(EX2)).toBe(true);
  });

  it("lets only one tab sync at a time", async () => {
    const store = new MemoryStore("client-1");
    const server = new FakeServer();
    const locks = localLocks();
    const tab1 = setup({ store, server, locks });
    const tab2 = setup({ store, server, locks });
    await tab1.engine.save("exercise", EX1, exercise());
    const [s1, s2] = await Promise.all([tab1.engine.sync(), tab2.engine.sync()]);
    expect([s1.phase, s2.phase].sort()).toEqual(["idle", "syncing"]);
    expect(server.calls).toHaveLength(1);
  });

  it("parks a conflict from another device and resolves it with keep mine", async () => {
    const { engine, server, store } = setup();
    await engine.save("workout", W1, workout(EX1));
    await engine.save("exercise", EX1, exercise());
    await engine.sync();
    server.edit(W1, workout(EX1, "Edited on the phone"));
    await engine.save("workout", W1, workout(EX1, "Edited on the laptop"));
    const status = await engine.sync();
    expect(status).toMatchObject({ phase: "idle", pending: 0, parked: 1 });

    const mutationId = await store.read([], (s) => s.queue[0]!.mutationId);
    await engine.resolve(mutationId, { kind: "keepMine" });
    expect(await engine.sync()).toMatchObject({ pending: 0, parked: 0 });
    expect(server.rows.get(W1)).toMatchObject({ version: 3, data: { name: "Edited on the laptop" } });
  });

  it("resolves a duplicate exercise name by using the server's exercise", async () => {
    const { engine, server, store } = setup();
    server.add("exercise", EX2, exercise("Squat"));
    await engine.save("exercise", EX1, exercise("squat"));
    await engine.save("workout", W1, workout(EX1));
    expect(await engine.sync()).toMatchObject({ pending: 1, parked: 1 });

    const mutationId = await store.read([], (s) => s.queue.find((m) => m.state === "conflict")!.mutationId);
    await engine.resolve(mutationId, { kind: "useExisting" });
    expect(await engine.sync()).toMatchObject({ pending: 0, parked: 0 });
    expect((server.rows.get(W1)!.data as WorkoutPayload).exercises[0]!.exercise_id).toBe(EX2);
    expect(await store.getEntity(entityKey("exercise", EX2))).toMatchObject({ serverVersion: 1 });
    expect(((await store.getEntity(entityKey("exercise", EX2)))!.data as ExercisePayload).name).toBe("Squat");
  });

  it("restores a workout deleted on another device", async () => {
    const { engine, server } = setup();
    await engine.save("exercise", EX1, exercise());
    await engine.save("workout", W1, workout(EX1));
    await engine.sync();
    server.remove(W1);
    await engine.save("workout", W1, workout(EX1, "Still mine"));
    await engine.sync();
    const { store } = { store: (engine as unknown as { store: MemoryStore }).store };
    const id = await store.read([], (s) => s.queue[0]!.mutationId);
    await engine.resolve(id, { kind: "keepMine" });
    await engine.sync();
    expect(server.rows.get(W1)).toMatchObject({ deleted: false, version: 3, data: { name: "Still mine" } });
  });

  it("tells subscribers about each status", async () => {
    const { engine } = setup();
    const phases: string[] = [];
    engine.subscribe((s) => phases.push(`${s.phase}:${s.pending}`));
    await engine.save("exercise", EX1, exercise());
    await engine.sync();
    expect(phases).toEqual(["idle:1", "syncing:1", "idle:0"]);
  });
});

describe("SyncEngine pull", () => {
  it("pulls other devices' changes after pushing, page by page, and reports what changed", async () => {
    const { engine, server, store } = setup();
    server.pageSize = 2;
    for (const id of [EX1, EX2]) server.add("exercise", id, exercise(`Remote ${id.slice(-1)}`));
    server.add("workout", W1, workout(EX1, "From the phone"));
    const changed: string[][] = [];
    engine.onRemoteChange((keys) => changed.push(keys));

    expect(await engine.sync()).toMatchObject({ phase: "idle" });
    expect(server.pullCalls).toBe(2);
    expect(changed).toEqual([[`exercise:${EX1}`, `exercise:${EX2}`], [`workout:${W1}`]]);
    expect(await store.getEntity(entityKey("workout", W1))).toMatchObject({ serverVersion: 1, data: { name: "From the phone" } });
    expect(await store.read([], (s) => s.meta.pullCursor)).toBe(3);

    // Only what changed since is fetched next time.
    server.remove(W1);
    await engine.sync();
    expect(changed.at(-1)).toEqual([`workout:${W1}`]);
    expect(await store.getEntity(entityKey("workout", W1))).toMatchObject({ deleted: true, serverVersion: 2, data: { name: "From the phone" } });
  });

  it("doesn't report a device's own pushes coming back as remote changes", async () => {
    const { engine } = setup();
    const changed: string[][] = [];
    engine.onRemoteChange((keys) => changed.push(keys));
    await engine.save("exercise", EX1, exercise());
    await engine.sync();
    await engine.sync();
    expect(changed).toEqual([]);
  });

  it("never overwrites an entity with unsent local changes", async () => {
    const { engine, server, store } = setup();
    await engine.save("exercise", EX1, exercise("Squat"));
    await engine.sync();
    server.edit(EX1, exercise("Renamed on the phone"));
    server.up = false;
    await engine.save("exercise", EX1, exercise("Renamed here"));
    server.up = true;
    // The push conflicts and parks; the pull must leave the local copy alone.
    expect(await engine.sync({ ignoreBackoff: true })).toMatchObject({ parked: 1 });
    expect(((await store.getEntity(entityKey("exercise", EX1)))!.data as ExercisePayload).name).toBe("Renamed here");
  });

  it("backs off a failing pull without blocking pushes", async () => {
    const { engine, server, now } = setup();
    server.pullFaults.push({ kind: "status", status: 503 });
    expect(await engine.sync()).toMatchObject({ phase: "waiting", nextAttemptAt: now() + 1000 });
    expect(await engine.sync()).toMatchObject({ phase: "waiting" });
    expect(server.pullCalls).toBe(1);
    await engine.save("exercise", EX1, exercise());
    await engine.sync();
    expect(server.rows.has(EX1)).toBe(true);
    expect(await engine.sync({ ignoreBackoff: true })).toMatchObject({ phase: "idle" });
    expect(server.pullCalls).toBe(2);
  });

  it("refreshes the token for a pull too", async () => {
    const { engine, server, tokens } = setup();
    server.pullFaults.push({ kind: "unauthorized" });
    expect(await engine.sync()).toMatchObject({ phase: "idle" });
    expect(tokens.refreshes).toBe(1);
  });
});

describe("defaultLocks", () => {
  it("falls back to in-tab locks when navigator.locks is null", async () => {
    const { defaultLocks } = await import("../src/index.js");
    const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    Object.defineProperty(globalThis, "navigator", { value: { locks: null }, configurable: true });
    try {
      expect(await defaultLocks().run("x", { ifAvailable: false }, async () => 42)).toBe(42);
    } finally {
      if (original) Object.defineProperty(globalThis, "navigator", original);
    }
  });
});

describe("SyncEngine.whenIdle", () => {
  it("waits for a running sync without starting another", async () => {
    const { engine, server } = setup();
    await engine.whenIdle();
    expect(server.pullCalls).toBe(0);
    await engine.save("exercise", EX1, exercise());
    const running = engine.sync();
    await engine.whenIdle();
    expect(server.rows.has(EX1)).toBe(true);
    await running;
  });
});
