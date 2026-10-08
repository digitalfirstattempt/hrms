import { pathToFileURL } from 'node:url';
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
  };
  return prisma.user.upsert({
    where: { email },
    create: { email, ...data },
    update: data,
    select: { id: true, email: true, role: true },
  });
}

async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('The dev seed does not run when NODE_ENV=production.');
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set.');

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
