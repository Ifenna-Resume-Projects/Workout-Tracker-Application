import { describe, expect, it } from "vitest";
import { HttpTransport } from "../src/index.js";

function fakeFetch(respond: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    return respond(String(input), init ?? {});
  }) as typeof fetch;
  return { fn, calls };
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

describe("HttpTransport", () => {
  it("posts the body with the key and token", async () => {
    const f = fakeFetch(() => json(200, { results: [], server_time: "t" }));
    const transport = new HttpTransport({ baseUrl: "https://api.example/", fetch: f.fn });
    const outcome = await transport.push("key-12345", '{"a":1}', "tok");
    expect(outcome).toEqual({ kind: "ok", response: { results: [], server_time: "t" } });
    expect(f.calls[0]!.url).toBe("https://api.example/api/v1/sync/mutations");
    expect(f.calls[0]!.init.body).toBe('{"a":1}');
    expect(f.calls[0]!.init.headers).toMatchObject({ "Idempotency-Key": "key-12345", Authorization: "Bearer tok" });
  });

  it.each([
    [409, "3", 3000],
    [429, "10", 10_000],
    [503, "5", 5000],
    [500, null, null],
    [502, null, null],
    [408, null, null],
  ])("retries on %i with Retry-After %s", async (status, header, ms) => {
    const headers: Record<string, string> = header === null ? {} : { "Retry-After": header };
    const transport = new HttpTransport({ baseUrl: "x", fetch: fakeFetch(() => json(status, {}, headers)).fn });
    expect(await transport.push("k", "{}", "t")).toMatchObject({ kind: "retry", retryAfterMs: ms, reachedServer: true });
  });

  it("maps 401, 413, 400 and 422", async () => {
    const outcome = async (status: number) =>
      new HttpTransport({ baseUrl: "x", fetch: fakeFetch(() => json(status, { detail: "why" })).fn }).push("k", "{}", "t");
    expect(await outcome(401)).toEqual({ kind: "unauthorized" });
    expect(await outcome(413)).toEqual({ kind: "split" });
    expect(await outcome(400)).toEqual({ kind: "fatal", status: 400, detail: "why" });
    expect(await outcome(422)).toEqual({ kind: "fatal", status: 422, detail: "why" });
  });

  it("retries after a network error, without counting it as contact", async () => {
    const transport = new HttpTransport({
      baseUrl: "x",
      fetch: fakeFetch(() => {
        throw new TypeError("Failed to fetch");
      }).fn,
    });
    expect(await transport.push("k", "{}", "t")).toMatchObject({ kind: "retry", reachedServer: false, reason: "Failed to fetch" });
  });

  it("gives up waiting after the timeout and retries", async () => {
    const transport = new HttpTransport({
      baseUrl: "x",
      timeoutMs: 20,
      fetch: fakeFetch(
        (_url, init) =>
          new Promise<Response>((_resolve, reject) => init.signal!.addEventListener("abort", () => reject(init.signal!.reason))),
      ).fn,
    });
    expect(await transport.push("k", "{}", "t")).toMatchObject({ kind: "retry", reachedServer: false, reason: "No answer within 20 ms" });
  });

  it("treats a broken 200 body as retryable", async () => {
    const transport = new HttpTransport({ baseUrl: "x", fetch: fakeFetch(() => new Response("{", { status: 200 })).fn });
    expect(await transport.push("k", "{}", "t")).toMatchObject({ kind: "retry", reachedServer: true });
  });

  it("pulls from the cursor with the token", async () => {
    const page = { changes: [], cursor: 7, has_more: false, server_time: "t" };
    const f = fakeFetch(() => json(200, page));
    const transport = new HttpTransport({ baseUrl: "https://api.example", fetch: f.fn });
    expect(await transport.pull(7, "tok")).toEqual({ kind: "ok", response: page });
    expect(f.calls[0]!.url).toBe("https://api.example/api/v1/sync/changes?cursor=7");
    expect(f.calls[0]!.init.method).toBe("GET");
    expect(f.calls[0]!.init.headers).toMatchObject({ Authorization: "Bearer tok" });
    const failing = new HttpTransport({ baseUrl: "x", fetch: fakeFetch(() => json(503, {}, { "Retry-After": "5" })).fn });
    expect(await failing.pull(0, "t")).toMatchObject({ kind: "retry", retryAfterMs: 5000 });
  });

  it("checks health without throwing", async () => {
    expect(await new HttpTransport({ baseUrl: "x", fetch: fakeFetch(() => json(200, { status: "UP" })).fn }).health()).toBe(true);
    const down = fakeFetch(() => {
      throw new TypeError("offline");
    });
    expect(await new HttpTransport({ baseUrl: "x", fetch: down.fn }).health()).toBe(false);
  });
});
