import { describe, expect, it } from "vitest";
import { backoffDelay, parseRetryAfter, retryWait } from "../src/index.js";

describe("backoff", () => {
  it("is full jitter between 0 and 2s × 2^attempt", () => {
    expect(backoffDelay(0, () => 0)).toBe(0);
    expect(backoffDelay(0, () => 0.999999)).toBe(1999);
    expect(backoffDelay(3, () => 0.5)).toBe(8000);
  });

  it("is capped at 5 minutes, even for huge attempt counts", () => {
    expect(backoffDelay(20, () => 0.999999)).toBe(299_999);
    expect(backoffDelay(10_000, () => 0.5)).toBe(150_000);
  });

  it("never waits less than Retry-After", () => {
    expect(retryWait(0, 5000, () => 0)).toBe(5000);
    expect(retryWait(10, 5000, () => 0.5)).toBe(150_000);
    expect(retryWait(1, null, () => 0.5)).toBe(2000);
  });

  it("parses Retry-After as seconds or an HTTP date", () => {
    const now = Date.parse("2026-12-20T10:00:00Z");
    expect(parseRetryAfter("5", now)).toBe(5000);
    expect(parseRetryAfter("Sun, 20 Dec 2026 10:00:30 GMT", now)).toBe(30_000);
    expect(parseRetryAfter("Sun, 20 Dec 2026 09:00:00 GMT", now)).toBe(0);
    expect(parseRetryAfter(null, now)).toBeNull();
    expect(parseRetryAfter("soon", now)).toBeNull();
  });
});
