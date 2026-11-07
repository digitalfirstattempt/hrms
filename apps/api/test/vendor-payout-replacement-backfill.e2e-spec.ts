import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import { toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { type TestUser, bootApp, createDeepa, userIds } from './helpers.js';

// T-995 (D-390): the migration's backfill gives an existing payout joining date + the replacement days of its terms.

const SQL = readFileSync(
  new URL(
    './../prisma/migrations/20261106150000_vendor_payout_replacement_ends/migration.sql',
    import.meta.url,
  ),
  'utf8',
);
const BACKFILL = SQL.slice(SQL.indexOf('UPDATE "vendor_payouts"'));

class Rollback extends Error {}

function phone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

describe('vendor payout replacement end backfill (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let boss: TestUser;
  const run = randomUUID().slice(0, 8);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
  });

  afterAll(async () => {
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('counts the joining date plus the days of the vendor, or of the agreement version the row was raised under', async () => {
    let seen: Record<string, string | null> = {};
    await prisma
      .$transaction(async (tx) => {
        const client = await tx.client.create({
          data: {
            agencyId: BOOTSTRAP_AGENCY_ID,
            name: `Deepa ${run} Textiles`,
            managerId: boss.id,
            createdById: boss.id,
          },
          select: { id: true },
        });
        const requirement = await tx.requirement.create({
          data: {
            clientId: client.id,
            title: `Telecaller ${run}`,
            createdById: boss.id,
          },
          select: { id: true },
        });
        const vendor = (replacementDays: number | null) =>
          tx.vendor.create({
            data: {
              agencyId: BOOTSTRAP_AGENCY_ID,
              name: `Deepa ${run} ${randomUUID().slice(0, 4)}`,
              city: 'Pune',
              contactName: 'Deepa',
              contactPhone: phone(),
              ownerId: boss.id,
              createdById: boss.id,
              payoutKind: 'FLAT',
              payoutFlatPaise: 5_000_000,
              payoutDays: 0,
              replacementDays,
            },
            select: { id: true },
          });
        const payout = async (vendorId: string, agreementId: string | null) => {
          const candidate = await tx.candidate.create({
            data: {
              agencyId: BOOTSTRAP_AGENCY_ID,
              name: `Deepa ${run}`,
              phone: phone(),
              ownerId: boss.id,
              vendorId,
              vendorConsentAt: new Date(),
            },
            select: { id: true },
          });
          const submission = await tx.submission.create({
            data: {
              candidateId: candidate.id,
              requirementId: requirement.id,
              ownerId: boss.id,
              stage: 'JOINED',
            },
            select: { id: true },
          });
          const joining = await tx.joining.create({
            data: {
              submissionId: submission.id,
              joiningDate: toDbDate('2026-11-03'),
              createdById: boss.id,
            },
            select: { id: true },
          });
          return (
            await tx.vendorPayout.create({
              data: {
                vendorId,
                joiningId: joining.id,
                agreementId,
                kind: 'FLAT',
                flatPaise: 5_000_000,
                amountPaise: 5_000_000,
                dueOn: toDbDate('2026-11-03'),
              },
              select: { id: true },
            })
          ).id;
        };
        const standard = await vendor(60);
        const none = await vendor(null);
        const versioned = await vendor(60);
        const agreement = await tx.vendorCommercialAgreement.create({
          data: {
            vendorId: versioned.id,
            version: 1,
            effectiveFrom: toDbDate('2026-01-01'),
            payoutKind: 'FLAT',
            payoutFlatPaise: 5_000_000,
            payoutDays: 0,
            replacementDays: 30,
            createdById: boss.id,
          },
          select: { id: true },
        });
        const noneVersion = await tx.vendorCommercialAgreement.create({
          data: {
            vendorId: versioned.id,
            version: 2,
            effectiveFrom: toDbDate('2026-06-01'),
            payoutKind: 'FLAT',
            payoutFlatPaise: 5_000_000,
            payoutDays: 0,
            replacementDays: null,
            createdById: boss.id,
          },
          select: { id: true },
        });
        const ids = {
          standard: await payout(standard.id, null),
          none: await payout(none.id, null),
          versioned: await payout(versioned.id, agreement.id),
          versionedNone: await payout(versioned.id, noneVersion.id),
        };
        await tx.$executeRawUnsafe(BACKFILL);
        const rows = await tx.vendorPayout.findMany({
          where: { id: { in: Object.values(ids) } },
          select: { id: true, replacementEndsOn: true },
        });
        const by = new Map(rows.map((r) => [r.id, r.replacementEndsOn]));
        const day = (d: Date | null | undefined) =>
          d?.toISOString().slice(0, 10) ?? null;
        seen = {
          standard: day(by.get(ids.standard)),
          none: day(by.get(ids.none)),
          versioned: day(by.get(ids.versioned)),
          versionedNone: day(by.get(ids.versionedNone)),
        };
        throw new Rollback();
      })
      .catch((error: unknown) => {
        if (!(error instanceof Rollback)) throw error;
      });
    expect(seen).toEqual({
      standard: '2027-01-02',
      none: null,
      versioned: '2026-12-03',
      versionedNone: null,
    });
  });
});
