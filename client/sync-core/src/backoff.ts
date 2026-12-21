export interface BackoffOptions {
  baseMs?: number;
  capMs?: number;
}

/**
 * "Full jitter": a random wait between 0 and min(cap, base × 2^attempt). Spreading retries
 * out stops every device hammering a server that has just woken up.
 */
export function backoffDelay(attempt: number, random: () => number = Math.random, options: BackoffOptions = {}): number {
  const base = options.baseMs ?? 2_000;
  const cap = options.capMs ?? 5 * 60_000;
  const ceiling = Math.min(cap, base * 2 ** Math.min(attempt, 30));
  return Math.floor(random() * ceiling);
}

/** The wait before the next attempt: the backoff, but never less than the server asked for. */
export function retryWait(
  attempt: number,
  retryAfterMs: number | null,
  random: () => number = Math.random,
  options: BackoffOptions = {},
): number {
  return Math.max(backoffDelay(attempt, random, options), retryAfterMs ?? 0);
}

/** Parses a Retry-After header (seconds, or an HTTP date) into milliseconds. */
export function parseRetryAfter(header: string | null, nowMs: number): number | null {
  if (header === null || header.trim() === "") return null;
  const value = header.trim();
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - nowMs);
}
