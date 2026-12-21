import { defaultLocks, type Locks } from "./locks.js";

export interface Session {
  accessToken: string;
  /** Epoch ms. */
  accessExpiresAt: number;
  refreshToken: string;
}

/** Where the session lives, shared by every tab (for example localStorage or IndexedDB). */
export interface SessionStorage {
  load(): Promise<Session | null>;
  save(session: Session | null): Promise<void>;
}

export interface TokenProvider {
  /** A token to send, refreshed first if it has expired. Null when signed out. */
  accessToken(): Promise<string | null>;
  /** Called after `rejected` got a 401. Returns a newer token, or null when signed out. */
  refresh(rejected: string): Promise<string | null>;
}

export class SignedOutError extends Error {
  override name = "SignedOutError";
}

export interface RefreshingTokensOptions {
  baseUrl: string;
  storage: SessionStorage;
  fetch?: typeof fetch;
  locks?: Locks;
  now?: () => number;
  /** Refresh this long before expiry. */
  skewMs?: number;
  timeoutMs?: number;
}

interface TokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token: string;
}

const LOCK = "workout-tracker-auth";

/**
 * Refresh tokens rotate on every use, and reusing an old one signs the user out everywhere. So
 * refreshing happens under a lock shared by all tabs, and inside it the stored session is
 * read again: if another tab has already refreshed, its token is used.
 */
export class RefreshingTokens implements TokenProvider {
  private readonly o: Required<Omit<RefreshingTokensOptions, "fetch">> & { fetch: typeof fetch };

  constructor(options: RefreshingTokensOptions) {
    this.o = {
      skewMs: 30_000,
      timeoutMs: 90_000,
      now: Date.now,
      locks: defaultLocks(),
      ...options,
      baseUrl: options.baseUrl.replace(/\/+$/, ""),
      fetch: options.fetch ?? ((input, init) => globalThis.fetch(input, init)),
    };
  }

  /** Stores the tokens from a register or login response. */
  async signIn(response: TokenResponse): Promise<void> {
    await this.o.storage.save(this.toSession(response));
  }

  async accessToken(): Promise<string | null> {
    const session = await this.o.storage.load();
    if (session === null) return null;
    if (session.accessExpiresAt - this.o.skewMs > this.o.now()) return session.accessToken;
    return this.refresh(session.accessToken);
  }

  async refresh(rejected: string): Promise<string | null> {
    const result = await this.o.locks.run(LOCK, { ifAvailable: false }, async () => {
      const session = await this.o.storage.load();
      if (session === null) return null;
      const fresh = session.accessExpiresAt - this.o.skewMs > this.o.now();
      if (session.accessToken !== rejected && fresh) return session.accessToken;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.o.timeoutMs);
      let response: Response;
      try {
        response = await this.o.fetch(`${this.o.baseUrl}/api/v1/auth/refresh`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ refresh_token: session.refreshToken }),
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }
      if (response.status === 401) {
        await this.o.storage.save(null);
        return null;
      }
      if (!response.ok) throw new Error(`Token refresh failed: HTTP ${response.status}`);
      const next = this.toSession((await response.json()) as TokenResponse);
      await this.o.storage.save(next);
      return next.accessToken;
    });
    return result ?? null;
  }

  private toSession(response: TokenResponse): Session {
    return {
      accessToken: response.access_token,
      accessExpiresAt: this.o.now() + response.expires_in * 1000,
      refreshToken: response.refresh_token,
    };
  }
}
