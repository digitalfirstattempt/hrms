export type HeaderEntry = { key: string; value: string };

/** Sent in every environment. The app uses no camera, microphone or location. */
const ALWAYS: HeaderEntry[] = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

/**
 * Production only, so the dev server can still be embedded (the built-in browser preview).
 * `frame-ancestors 'none'` plus `X-Frame-Options` (for old browsers) stop the login pages and the app
 * being framed (clickjacking). There is no `script-src` or `connect-src` on purpose: a static header
 * cannot carry a per-request nonce, and the API is on another origin.
 */
const PRODUCTION_ONLY: HeaderEntry[] = [
  { key: "X-Frame-Options", value: "DENY" },
  {
    key: "Content-Security-Policy",
    value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
  },
];

export function securityHeaders(production: boolean): HeaderEntry[] {
  return production ? [...ALWAYS, ...PRODUCTION_ONLY] : [...ALWAYS];
}
