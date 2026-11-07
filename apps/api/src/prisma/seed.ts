import { pathToFileURL } from 'node:url';
import { PLATFORM_AGENCY_ID } from '@fa/shared';
import { PrismaPg } from '@prisma/adapter-pg';
import { normalizeEmail } from '../auth/email.js';
import { hashPassword } from '../auth/password.js';
import { PrismaClient, Role } from '../generated/prisma/client.js';

/**
 * Dev seed (T-107): a first Owner, so a fresh database can log in.
 * Dev-only test credentials. Never reuse them anywhere real.
 * Run with `pnpm db:seed` from the repo root.
 */
export const SEED_OWNER = {
  name: 'Deepa',
  email: 'deepa@firstattempt.test',
  password: 'deepa-dev-password',
} as const;

/** Creates the seed Owner, or resets it to the seed values. Safe to run again. */
export async function seedOwner(prisma: PrismaClient) {
  const email = normalizeEmail(SEED_OWNER.email);
  const data = {
    name: SEED_OWNER.name,
    role: Role.BOSS,
    passwordHash: await hashPassword(SEED_OWNER.password),
    archivedAt: null,
    platformAdmin: true,
  };
  return prisma.user.upsert({
    where: { agencyId_email: { agencyId: PLATFORM_AGENCY_ID, email } },
    create: { agencyId: PLATFORM_AGENCY_ID, email, ...data },
    update: data,
    select: { id: true, email: true, role: true },
  });
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return LOOPBACK_HOSTS.has(host) || host.endsWith('.localhost');
}

/**
 * Refuses to seed anything but a local development database (T-715): the seed resets the Owner's
 * password to the published dev value and un-archives the account, so against a real database it
 * would hand out the Owner login. Refused: `NODE_ENV=production`; a `DATABASE_URL` whose host is
 * not loopback (`localhost`, `127.0.0.1`, `::1`, `*.localhost`), including a socket URL with no
 * host and a `host=` override in the query; set `SEED_ALLOW_REMOTE=1` to seed a remote database
 * on purpose. It checks the host name only: a tunnel to a real database on localhost still passes,
 * so never forward one to the port the dev database uses. Returns the URL to connect to.
 */
export function assertSeedAllowed(
  env: Readonly<Record<string, string | undefined>>,
): string {
  if (env.NODE_ENV === 'production') {
    throw new Error('The dev seed does not run when NODE_ENV=production.');
  }
  const url = env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set.');
  if (env.SEED_ALLOW_REMOTE === '1') return url;

  let local = false;
  try {
    const parsed = new URL(url);
    local =
      isLoopbackHost(parsed.hostname) &&
      !parsed.searchParams.has('host') &&
      !parsed.searchParams.has('hostaddr');
  } catch {
    local = false;
  }
  if (!local) {
    throw new Error(
      'The dev seed only runs against a local database (localhost, 127.0.0.1 or ::1). Set SEED_ALLOW_REMOTE=1 to seed another database on purpose.',
    );
  }
  return url;
}

async function main() {
  const url = assertSeedAllowed(process.env);

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: url }),
  });
  try {
    const owner = await seedOwner(prisma);
    console.log(`Seeded Owner ${owner.email} (${owner.role}).`);
  } finally {
    await prisma.$disconnect();
  }
}

// Run only when executed directly (`prisma db seed`), not when a test imports seedOwner.
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await main();
}
