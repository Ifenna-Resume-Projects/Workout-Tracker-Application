import { describe, expect, it } from "vitest";
import { localLocks, RefreshingTokens, type Session, type SessionStorage } from "../src/index.js";

class Storage implements SessionStorage {
  constructor(public session: Session | null) {}
  async load() {
    return this.session === null ? null : { ...this.session };
  }
  async save(session: Session | null) {
    this.session = session;
  }
}

function refreshServer(status = 200) {
  let issued = 0;
  const bodies: string[] = [];
  const fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    bodies.push(String(init?.body));
    await new Promise((r) => setTimeout(r, 5));
    if (status !== 200) return new Response("{}", { status });
    issued++;
    return new Response(JSON.stringify({ access_token: `access-${issued}`, expires_in: 900, refresh_token: `refresh-${issued}` }), {
      status: 200,
    });
  }) as typeof globalThis.fetch;
  return { fetch, bodies, issued: () => issued };
}

const NOW = 1_000_000;
const expired: Session = { accessToken: "access-0", accessExpiresAt: NOW - 1, refreshToken: "refresh-0" };

describe("RefreshingTokens", () => {
  it("returns a valid stored token without refreshing", async () => {
    const server = refreshServer();
    const storage = new Storage({ ...expired, accessExpiresAt: NOW + 60_000 });
    const tokens = new RefreshingTokens({ baseUrl: "x", storage, fetch: server.fetch, locks: localLocks(), now: () => NOW });
    expect(await tokens.accessToken()).toBe("access-0");
    expect(server.issued()).toBe(0);
  });

  it("refreshes an expired token and stores the rotated refresh token", async () => {
    const server = refreshServer();
    const storage = new Storage(expired);
    const tokens = new RefreshingTokens({ baseUrl: "x", storage, fetch: server.fetch, locks: localLocks(), now: () => NOW });
    expect(await tokens.accessToken()).toBe("access-1");
    expect(JSON.parse(server.bodies[0]!)).toEqual({ refresh_token: "refresh-0" });
    expect(storage.session).toEqual({ accessToken: "access-1", accessExpiresAt: NOW + 900_000, refreshToken: "refresh-1" });
  });

  it("refreshes once when several callers, as in several tabs, find the token rejected", async () => {
    const server = refreshServer();
    const storage = new Storage(expired);
    const locks = localLocks();
    const tab = () => new RefreshingTokens({ baseUrl: "x", storage, fetch: server.fetch, locks, now: () => NOW });
    const results = await Promise.all([tab().refresh("access-0"), tab().refresh("access-0"), tab().refresh("access-0")]);
    expect(results).toEqual(["access-1", "access-1", "access-1"]);
    expect(server.issued()).toBe(1);
  });

  it("signs out when the refresh token is refused", async () => {
    const storage = new Storage(expired);
    const tokens = new RefreshingTokens({ baseUrl: "x", storage, fetch: refreshServer(401).fetch, locks: localLocks(), now: () => NOW });
    expect(await tokens.accessToken()).toBeNull();
    expect(storage.session).toBeNull();
  });

  it("keeps the session when the refresh fails for another reason", async () => {
    const storage = new Storage(expired);
    const tokens = new RefreshingTokens({ baseUrl: "x", storage, fetch: refreshServer(503).fetch, locks: localLocks(), now: () => NOW });
    await expect(tokens.accessToken()).rejects.toThrow("HTTP 503");
    expect(storage.session).toEqual(expired);
  });

  it("is signed out with no session", async () => {
    const tokens = new RefreshingTokens({ baseUrl: "x", storage: new Storage(null), fetch: refreshServer().fetch, locks: localLocks() });
    expect(await tokens.accessToken()).toBeNull();
  });
});
