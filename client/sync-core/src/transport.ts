import { parseRetryAfter } from "./backoff.js";
import type { PullResponse, PushResponse } from "./protocol.js";

export const SYNC_PATH = "/api/v1/sync/mutations";
export const HEALTH_PATH = "/api/v1/health";
export const CHANGES_PATH = "/api/v1/sync/changes";

/**
 * - `ok`: a final 200. Apply it.
 * - `retry`: resend the same key and body later.
 * - `split`: 413. Nothing was applied; send smaller batches with new keys.
 * - `unauthorized`: 401. Refresh the token, then resend the same key and body.
 * - `fatal`: 400, 422 or another answer that resending won't change. A client bug.
 */
export type PushOutcome =
  | { kind: "ok"; response: PushResponse }
  | { kind: "retry"; retryAfterMs: number | null; reason: string; reachedServer: boolean }
  | { kind: "split" }
  | { kind: "unauthorized" }
  | { kind: "fatal"; status: number; detail: string };

/** Like PushOutcome; a pull has no `split`, and changes nothing, so it can always be retried. */
export type PullOutcome =
  | { kind: "ok"; response: PullResponse }
  | Extract<PushOutcome, { kind: "retry" | "unauthorized" | "fatal" }>;

export interface Transport {
  push(idempotencyKey: string, body: string, accessToken: string): Promise<PushOutcome>;
  pull(cursor: number, accessToken: string): Promise<PullOutcome>;
  /** True if the server answered. Doesn't touch the database, so it only wakes the API. */
  health(): Promise<boolean>;
}

export interface HttpTransportOptions {
  baseUrl: string;
  /** Long enough for a free-tier cold start (Render can take a minute to wake). */
  timeoutMs?: number;
  fetch?: typeof fetch;
  now?: () => number;
}

const RETRYABLE = new Set([408, 409, 429, 500, 502, 503, 504]);

export class HttpTransport implements Transport {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;

  constructor(options: HttpTransportOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.timeoutMs = options.timeoutMs ?? 90_000;
    this.fetchFn = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.now = options.now ?? Date.now;
  }

  push(idempotencyKey: string, body: string, accessToken: string): Promise<PushOutcome> {
    return this.call<PushResponse>(SYNC_PATH, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: `Bearer ${accessToken}`,
        "Idempotency-Key": idempotencyKey,
      },
      body,
    });
  }

  async pull(cursor: number, accessToken: string): Promise<PullOutcome> {
    const outcome = await this.call<PullResponse>(`${CHANGES_PATH}?cursor=${cursor}`, {
      method: "GET",
      headers: { Accept: "application/json", Authorization: `Bearer ${accessToken}` },
    });
    // A pull is never too large to send, so a 413 can only be a server bug.
    return outcome.kind === "split" ? { kind: "fatal", status: 413, detail: "Unexpected 413 on pull" } : outcome;
  }

  private async call<T>(path: string, init: RequestInit): Promise<
    { kind: "ok"; response: T } | Exclude<PushOutcome, { kind: "ok" }>
  > {
    let response: Response;
    try {
      response = await this.request(path, init);
    } catch (error) {
      return { kind: "retry", retryAfterMs: null, reason: describe(error), reachedServer: false };
    }

    const status = response.status;
    if (status === 200) {
      try {
        return { kind: "ok", response: (await response.json()) as T };
      } catch (error) {
        // The connection broke mid-body. Repeating the request is safe: a push replays its key.
        return { kind: "retry", retryAfterMs: null, reason: describe(error), reachedServer: true };
      }
    }
    const retryAfterMs = parseRetryAfter(response.headers.get("Retry-After"), this.now());
    if (status === 401) return { kind: "unauthorized" };
    if (status === 413) return { kind: "split" };
    if (RETRYABLE.has(status) || status >= 500) {
      return { kind: "retry", retryAfterMs, reason: `HTTP ${status}`, reachedServer: true };
    }
    return { kind: "fatal", status, detail: await problemDetail(response) };
  }

  async health(): Promise<boolean> {
    try {
      const response = await this.request(HEALTH_PATH, { method: "GET" });
      return response.ok;
    } catch {
      return false;
    }
  }

  private async request(path: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error(`No answer within ${this.timeoutMs} ms`)), this.timeoutMs);
    try {
      return await this.fetchFn(this.baseUrl + path, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }
}

async function problemDetail(response: Response): Promise<string> {
  try {
    const problem = (await response.json()) as { detail?: string; title?: string };
    return problem.detail ?? problem.title ?? `HTTP ${response.status}`;
  } catch {
    return `HTTP ${response.status}`;
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
