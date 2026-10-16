import { existsSync } from 'node:fs';
import { assertSeedAllowed } from './../src/prisma/seed.js';

/**
 * Runs once before the e2e suite (vitest `globalSetup`). The specs create and delete rows and
 * `seed.e2e-spec.ts` resets the seed Owner's password, so they get the same guard as `pnpm db:seed`
 * (T-715): no `NODE_ENV=production`, no non-loopback `DATABASE_URL` unless `SEED_ALLOW_REMOTE=1`.
 * Vitest does not load `.env`, so read the same files `ConfigModule` reads; variables already in
 * the environment win.
 */
export default function setup() {
  for (const file of ['.env', '../../.env']) {
    if (existsSync(file)) process.loadEnvFile(file);
  }
  assertSeedAllowed(process.env);
}
