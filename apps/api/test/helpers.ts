import { hashPassword } from './../src/auth/password.js';

/** The one password every e2e test user signs in with. */
export const PASSWORD = 'correct-horse-battery';

let hash: Promise<string> | undefined;

/**
 * The argon2id hash of `PASSWORD`, computed once per test file (T-031). Every test user shares
 * the password, so hashing it per user only burned CPU: argon2id is memory-hard, and with every
 * spec file running in parallel, an `org()` of five people made some tests pass the 5 s limit.
 */
export function testPasswordHash(): Promise<string> {
  hash ??= hashPassword(PASSWORD);
  return hash;
}
