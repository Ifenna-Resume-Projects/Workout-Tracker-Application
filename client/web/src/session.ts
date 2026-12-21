import type { Session, SessionStorage } from "@workout-tracker/sync-core";

const SESSION_KEY = "wt.session";
const USER_KEY = "wt.user";

export interface SignedInUser {
  userId: string;
  email: string;
}

/**
 * The session in localStorage, shared by every tab. sync-core refreshes it under a Web Lock,
 * so tabs never spend the same refresh token twice.
 */
export const localSession: SessionStorage = {
  async load() {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw === null ? null : (JSON.parse(raw) as Session);
  },
  async save(session) {
    if (session === null) localStorage.removeItem(SESSION_KEY);
    else localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  },
};

export function loadUser(): SignedInUser | null {
  const raw = localStorage.getItem(USER_KEY);
  return raw === null || localStorage.getItem(SESSION_KEY) === null ? null : (JSON.parse(raw) as SignedInUser);
}

export function saveUser(user: SignedInUser | null): void {
  if (user === null) localStorage.removeItem(USER_KEY);
  else localStorage.setItem(USER_KEY, JSON.stringify(user));
}
