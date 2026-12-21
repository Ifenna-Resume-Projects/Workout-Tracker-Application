/** The API's origin. Empty means the page's own origin (the Vite proxy in development). */
export const API_URL: string = (import.meta.env.VITE_API_URL ?? "").replace(/\/+$/, "");
