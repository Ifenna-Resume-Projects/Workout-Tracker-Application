/**
 * Writes Cloudflare Pages' _headers file into the build. The API's origin is only known at
 * build time (VITE_API_URL), and the Content-Security-Policy has to name it, so the file is
 * generated rather than kept in public/.
 */
export function contentSecurityPolicy(apiUrl: string | undefined): string {
  let api = "";
  if (apiUrl) {
    const url = new URL(apiUrl);
    if (url.protocol !== "https:" && url.hostname !== "localhost") throw new Error(`VITE_API_URL must be https: ${apiUrl}`);
    api = ` ${url.origin}`;
  }
  const csp = [
    "default-src 'self'",
    `connect-src 'self'${api}`,
    "img-src 'self' data:",
    "script-src 'self'",
    "style-src 'self'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
  ].join("; ");
  return csp;
}

export function pagesHeaders(apiUrl: string | undefined): string {
  return `/*
  Content-Security-Policy: ${contentSecurityPolicy(apiUrl)}
  Referrer-Policy: no-referrer
  X-Content-Type-Options: nosniff
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  Cross-Origin-Opener-Policy: same-origin

/assets/*
  Cache-Control: public, max-age=31536000, immutable

/index.html
  Cache-Control: no-cache
`;
}
