import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

// Same repo-root `.env` the apps read (see next.config.ts). Variables already set in the environment win.
const rootEnv = resolve(__dirname, "../../../.env");
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

/** Web app under test. `E2E_WEB_URL`, else `WEB_ORIGIN` (the origin the API allows), else the `pnpm dev` default. */
export const WEB_URL = process.env.E2E_WEB_URL ?? process.env.WEB_ORIGIN ?? "http://localhost:3000";

/** API the browser calls. `E2E_API_URL`, else the web app's own `NEXT_PUBLIC_API_URL`, else the `pnpm dev` default. */
export const API_URL = process.env.E2E_API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4100/api/v1";

/** Every write carries it, as the web client does (D-006). */
export const WRITE_HEADERS = { "X-Requested-With": "XMLHttpRequest" };

/**
 * The seeded Owner (`pnpm db:seed`). Read from `SEED_OWNER` in the API's seed file so the test
 * credentials live in one place; `E2E_OWNER_EMAIL` / `E2E_OWNER_PASSWORD` override it.
 */
export function seedOwner(): { email: string; password: string } {
  const source = readFileSync(resolve(__dirname, "../../api/src/prisma/seed.ts"), "utf8");
  const field = (name: string) => source.match(new RegExp(`SEED_OWNER = \\{[^}]*?\\b${name}: ['"]([^'"]+)['"]`))?.[1];
  const email = process.env.E2E_OWNER_EMAIL ?? field("email");
  const password = process.env.E2E_OWNER_PASSWORD ?? field("password");
  if (!email || !password) {
    throw new Error("Could not read SEED_OWNER from apps/api/src/prisma/seed.ts. Set E2E_OWNER_EMAIL and E2E_OWNER_PASSWORD.");
  }
  return { email, password };
}
