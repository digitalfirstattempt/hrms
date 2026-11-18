import { randomUUID } from 'node:crypto';
import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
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
/**
 * The statutory values an invoice prints (T-518, D-098), fake. A raise refuses without them, so the
 * fixture row always has them; a file that changes one gives it back.
 */
export const COMPANY_STATUTORY = {
  legalName: 'Deepa Staffing Private Limited',
  address: '12 Test Road, Pune, Maharashtra 411001',
  bankHolder: 'Deepa Staffing Private Limited',
  bankName: 'Test Bank',
  bankBranch: 'Pune Main',
  bankAccountNumber: '000123456789',
  bankIfsc: 'TEST0000001',
  sacCode: '998512',
  terms: 'Payment within 30 days of the invoice date.',
  signatoryName: 'Deepa',
  signatoryTitle: 'Director',
} as const;
const FIXTURE_EMAIL = 'company-settings-fixture@example.test';

/** An archived Accounts user that owns the settings row between runs. Never deleted. */
async function fixtureUserId(prisma: PrismaService): Promise<string> {
  const existing = await prisma.user.findUnique({
    where: {
      agencyId_email: { agencyId: BOOTSTRAP_AGENCY_ID, email: FIXTURE_EMAIL },
    },
    select: { id: true },
  });
  if (existing) return existing.id;
  try {
    const created = await prisma.user.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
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
      where: {
        agencyId_email: { agencyId: BOOTSTRAP_AGENCY_ID, email: FIXTURE_EMAIL },
      },
      select: { id: true },
    });
    return raced.id;
  }
}

/**
 * Makes sure the settings row exists. An existing row is left alone. `agencyId` is a spec's own agency
 * (`useOwnAgency`, T-2134); that spec deletes its row before `deleteOwnAgency`.
 */
export async function ensureCompanySettings(
  prisma: PrismaService,
  agencyId: string = BOOTSTRAP_AGENCY_ID,
): Promise<void> {
  const updatedById = await fixtureUserId(prisma);
  await prisma.companySettings.upsert({
    where: {
      agencyId_singleton: { agencyId, singleton: true },
    },
    create: {
      agencyId,
      singleton: true,
      gstin: COMPANY_GSTIN,
      state: COMPANY_STATE,
      ...COMPANY_STATUTORY,
      updatedById,
    },
    update: {},
  });
  // A row made before T-518 has no statutory values: fill the empty ones so a raise is not refused.
  await prisma.companySettings.updateMany({
    where: {
      OR: Object.keys(COMPANY_STATUTORY).map((key) => ({ [key]: null })),
    },
    data: { ...COMPANY_STATUTORY },
  });
}

/** Puts the row back to the fixture values and the fixture user, before a file deletes its users. */
export async function restoreCompanySettings(
  prisma: PrismaService,
): Promise<void> {
  const updatedById = await fixtureUserId(prisma);
  await prisma.companySettings.updateMany({
    data: {
      gstin: COMPANY_GSTIN,
      state: COMPANY_STATE,
      ...COMPANY_STATUTORY,
      updatedById,
    },
  });
}

/**
 * The platform's own seller details (T-1584, D-816): issuing a platform invoice refuses without them.
 * One row for the platform agency, shared by every file that issues one, so it is never deleted and an
 * existing row is left alone.
 */
export async function ensurePlatformSellerProfile(
  prisma: PrismaService,
): Promise<void> {
  await prisma.platformSellerProfile.upsert({
    where: { agencyId: BOOTSTRAP_AGENCY_ID },
    create: {
      agencyId: BOOTSTRAP_AGENCY_ID,
      gstin: COMPANY_GSTIN,
      legalName: COMPANY_STATUTORY.legalName,
      address: COMPANY_STATUTORY.address,
    },
    update: {},
  });
}
