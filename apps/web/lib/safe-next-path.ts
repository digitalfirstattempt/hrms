const DEFAULT_PATH = "/dashboard";
const BASE = "http://same-origin.invalid";

/**
 * The page to open after sign-in, from the `?next=` value the session guard adds.
 * Only a path on this site is allowed, so a crafted link cannot send the user elsewhere.
 * The value is resolved the way the browser would (which drops tabs and newlines), then its origin is checked.
 */
export function safeNextPath(value: string | undefined): string {
  if (!value?.startsWith("/")) return DEFAULT_PATH;
  let url: URL;
  try {
    url = new URL(value, BASE);
  } catch {
    // `//`, `//[` and `//%zz` read as a host that is not one: not a path on this site.
    return DEFAULT_PATH;
  }
  if (url.origin !== BASE || url.pathname.replace(/\/+$/, "") === "/login") return DEFAULT_PATH;
  const path = url.pathname + url.search + url.hash;
  // Dot segments can collapse into a protocol-relative URL: `/.//evil.com` resolves to the path `//evil.com`.
  if (path.startsWith("//")) return DEFAULT_PATH;
  return path;
}
