const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return LOOPBACK_HOSTS.has(host) || host.endsWith(".localhost");
}

/**
 * Refuses to run the browser suite against anything but a local API. The suite signs in with the
 * published seed Owner password and adds a test employee per role, so against a real API it
 * would be a login attempt with a known password plus junk users. Allowed: `localhost`,
 * `127.0.0.1`, `::1`, `*.localhost`; `SEED_ALLOW_REMOTE=1` (the dev seed's override) allows any
 * host on purpose. It checks the host name only, like the API's `assertSeedAllowed`.
 */
export function assertLoopbackApi(apiUrl: string, env: Readonly<Record<string, string | undefined>>): void {
  if (env.SEED_ALLOW_REMOTE === "1") return;
  let local = false;
  try {
    local = isLoopbackHost(new URL(apiUrl).hostname);
  } catch {
    local = false;
  }
  if (!local) {
    throw new Error(
      `The browser e2e suite only runs against a local API (localhost, 127.0.0.1 or ::1), not ${apiUrl}. Set SEED_ALLOW_REMOTE=1 to run it against another API on purpose.`,
    );
  }
}
