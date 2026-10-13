import { randomUUID } from 'node:crypto';
import { hashPassword } from './../src/auth/password.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

/**
 * First Attempt's own GST details are one row for the whole agency (T-501), shared by every e2e
 * file that raises an invoice and running in parallel. So the row is never deleted: each file
 * makes sure it exists with these values, and a file that changes it gives it back to the
 * fixture user afterwards, so it can delete its own test users.
 */
export const COMPANY_GSTIN = '27AAPFU0939F1ZV';
export const COMPANY_STATE = 'Maharashtra';
const FIXTURE_EMAIL = 'company-settings-fixture@example.test';

/** An archived Accounts user that owns the settings row between runs. Never deleted. */
async function fixtureUserId(prisma: PrismaService): Promise<string> {
  const existing = await prisma.user.findUnique({
    where: { email: FIXTURE_EMAIL },
    select: { id: true },
  });
  if (existing) return existing.id;
  try {
    const created = await prisma.user.create({
      data: {
        name: 'Deepa',
        email: FIXTURE_EMAIL,
        passwordHash: await hashPassword(randomUUID()),
        role: 'ACCOUNTS',
        archivedAt: new Date(),
      },
      select: { id: true },
    });
    return created.id;
  } catch {
    // A parallel file created it first.
    const raced = await prisma.user.findUniqueOrThrow({
      where: { email: FIXTURE_EMAIL },
      select: { id: true },
    });
    return raced.id;
  }
}

/** Makes sure the settings row exists. An existing row is left alone. */
export async function ensureCompanySettings(
  prisma: PrismaService,
): Promise<void> {
  const updatedById = await fixtureUserId(prisma);
  await prisma.companySettings.upsert({
    where: { singleton: true },
    create: {
      singleton: true,
      gstin: COMPANY_GSTIN,
      state: COMPANY_STATE,
      updatedById,
    },
    update: {},
  });
}

/** Puts the row back to the fixture values and the fixture user, before a file deletes its users. */
export async function restoreCompanySettings(
  prisma: PrismaService,
): Promise<void> {
  const updatedById = await fixtureUserId(prisma);
  await prisma.companySettings.updateMany({
    data: { gstin: COMPANY_GSTIN, state: COMPANY_STATE, updatedById },
  });
}
