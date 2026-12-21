import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AutoSync, localLocks, MemoryStore, SyncEngine } from "../src/index.js";
import { FakeServer, FakeTokens } from "./fake-server.js";
import { EX1, EX2, exercise, testEnv } from "./fixtures.js";

class Target extends EventTarget {
  visibilityState = "visible";
}

describe("AutoSync", () => {
  beforeEach(() => vi.useFakeTimers({ now: 1_000_000 }));
  afterEach(() => vi.useRealTimers());

  function setup() {
    const server = new FakeServer();
    const engine = new SyncEngine({
      store: new MemoryStore("client-1"),
      transport: server,
      tokens: new FakeTokens(server),
      env: testEnv(),
      locks: localLocks(),
      random: () => 0.5,
      isOnline: () => true,
    });
    const win = new Target();
    const doc = new Target();
    const auto = new AutoSync(engine, { window: win, document: doc, pollMs: 60_000 });
    return { server, engine, win, doc, auto };
  }

  it("syncs 2 seconds after the last local change", async () => {
    const { server, engine, auto } = setup();
    auto.start();
    await vi.advanceTimersByTimeAsync(0);
    await engine.save("exercise", EX1, exercise());
    await vi.advanceTimersByTimeAsync(1500);
    await engine.save("exercise", EX2, exercise("Bench"));
    await vi.advanceTimersByTimeAsync(1500);
    expect(server.calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(600);
    expect(server.calls).toHaveLength(1);
    auto.stop();
  });

  it("retries at the time the engine asks for", async () => {
    const { server, engine, auto } = setup();
    await engine.save("exercise", EX1, exercise());
    server.faults.push({ kind: "status", status: 503, retryAfterSeconds: 30 });
    auto.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(server.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(29_000);
    expect(server.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(server.calls).toHaveLength(2);
    expect(engine.status).toMatchObject({ phase: "idle", pending: 0 });
    auto.stop();
  });

  it("syncs at once on coming back online or becoming visible, whatever the backoff", async () => {
    const { server, engine, win, doc, auto } = setup();
    await engine.save("exercise", EX1, exercise());
    server.faults.push({ kind: "status", status: 503, retryAfterSeconds: 300 }, { kind: "status", status: 503, retryAfterSeconds: 300 });
    auto.start();
    await vi.advanceTimersByTimeAsync(0);
    win.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(0);
    expect(server.calls).toHaveLength(2);
    doc.visibilityState = "hidden";
    doc.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    expect(server.calls).toHaveLength(2);
    doc.visibilityState = "visible";
    doc.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    expect(server.calls).toHaveLength(3);
    auto.stop();
  });

  it("does nothing after stop", async () => {
    const { server, engine, win, auto } = setup();
    auto.start();
    await vi.advanceTimersByTimeAsync(0);
    auto.stop();
    await engine.save("exercise", EX1, exercise());
    win.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(server.calls).toHaveLength(0);
  });

  it("pulls every poll interval while visible, and stops polling while hidden", async () => {
    const { server, doc, auto } = setup();
    auto.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(server.pullCalls).toBe(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.pullCalls).toBe(2);
    doc.visibilityState = "hidden";
    await vi.advanceTimersByTimeAsync(180_000);
    expect(server.pullCalls).toBe(2);
    doc.visibilityState = "visible";
    doc.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    expect(server.pullCalls).toBe(3);
    auto.stop();
  });
});
