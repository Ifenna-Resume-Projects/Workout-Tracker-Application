import { API_URL } from "./config";

export interface TokenResponse {
  user_id: string;
  token_type: string;
  access_token: string;
  expires_in: number;
  refresh_token: string;
  refresh_expires_in: number;
}

export interface FieldError {
  path: string;
  message: string;
}

/** An RFC 9457 problem from the API. */
export class ApiError extends Error {
  override name = "ApiError";
  constructor(
    readonly status: number,
    message: string,
    readonly errors: FieldError[] = [],
  ) {
    super(message);
  }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(API_URL + path, {
      ...init,
      headers: { "Content-Type": "application/json", Accept: "application/json", ...init.headers },
    });
  } catch {
    throw new ApiError(0, "Can't reach the server. Check your connection and try again.");
  }
  if (response.status === 204) return undefined as T;
  const body = (await response.json().catch(() => null)) as
    | (T & { detail?: string; title?: string; errors?: FieldError[] })
    | null;
  if (!response.ok) {
    const message = body?.detail ?? body?.title ?? `The server answered ${response.status}.`;
    throw new ApiError(response.status, message, body?.errors ?? []);
  }
  return body as T;
}

export function register(email: string, password: string, displayName: string): Promise<TokenResponse> {
  return call("/api/v1/auth/register", {
    method: "POST",
    body: JSON.stringify({ email, password, display_name: displayName }),
  });
}

export function logIn(email: string, password: string): Promise<TokenResponse> {
  return call("/api/v1/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
}

export function logOut(refreshToken: string): Promise<void> {
  return call("/api/v1/auth/logout", { method: "POST", body: JSON.stringify({ refresh_token: refreshToken }) });
}

export interface CatalogResponse {
  exercises: ({ id: string } & import("@workout-tracker/sync-core").ExercisePayload)[];
}

/** The built-in exercises, or null when `etag` still matches. */
export async function fetchCatalog(accessToken: string, etag: string | null): Promise<{ body: CatalogResponse; etag: string | null } | null> {
  const headers: Record<string, string> = { Authorization: `Bearer ${accessToken}`, Accept: "application/json" };
  if (etag !== null) headers["If-None-Match"] = etag;
  const response = await fetch(`${API_URL}/api/v1/catalog/exercises`, { headers });
  if (response.status === 304) return null;
  if (!response.ok) throw new ApiError(response.status, `Couldn't load the exercise catalog (${response.status}).`);
  return { body: (await response.json()) as CatalogResponse, etag: response.headers.get("ETag") };
}
