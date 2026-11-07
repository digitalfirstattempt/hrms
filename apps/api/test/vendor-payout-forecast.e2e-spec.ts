import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, VENDOR_PAYOUT_FORECAST_NOTE, type Stage } from '@fa/shared';
import request from 'supertest';
import { toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

type Item = {
  id: string;
  candidate: { name: string };
  vendor: { id: string };
  expectedPaise: number | null;
  joiningDate: string | null;
  expectedDueOn: string | null;
};
type Forecast = {
  items: Item[];
  total: number;
  page: number;
  pageSize: number;
  totals: {
    count: number;
    expectedPaise: number;
    unpricedCount: number;
    nextDueOn: string | null;
  };
  note: string;
};

// T-891 (F-158, D-216 to D-218): the vendor payout forecast. Selected placements of vendors with
// terms, priced like a real payout, not payable, in the caller's vendor scope.
describe('Vendor payout forecast (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const vendorIds: string[] = [];
  const candidateIds: string[] = [];
  let clientId: string;
  let requirementId: string;
  let boss: TestUser;
  let manager: TestUser;
  let other: TestUser;
  const c: Record<string, string> = {};
  let vendorA: string;
  let vendorB: string;

  const get = (cookie: string, path: string) =>
    request(app.getHttpServer()).get(`/api/v1${path}`).set('Cookie', cookie);
  const forecast = async (cookie: string, query = 'pageSize=100') => {
    const res = await get(cookie, `/vendor-payouts/forecast?q=${run}&${query}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as Forecast;
  };

  async function vendor(label: string, terms: object, ownerId: string) {
    const row = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} ${label}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId,
        createdById: boss.id,
        ...terms,
      },
      select: { id: true },
    });
    vendorIds.push(row.id);
    return row.id;
  }

  async function placement(
    vendorId: string | null,
    name: string,
    extra: {
      stage?: Stage;
      joiningDate?: string;
      ctc?: number;
      archived?: boolean;
      payout?: 'DUE' | 'CANCELLED';
    } = {},
  ) {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} ${name}`,
        phone: randomPhone(),
        ownerId: manager.id,
        ...(vendorId ? { vendorId, vendorConsentAt: new Date() } : {}),
        ...(extra.archived ? { archivedAt: new Date() } : {}),
      },
      select: { id: true },
    });
    candidateIds.push(candidate.id);
    const submission = await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId,
        ownerId: manager.id,
        stage: extra.stage ?? 'SELECTED',
      },
      select: { id: true },
    });
    if (extra.joiningDate) {
      const joining = await prisma.joining.create({
        data: {
          submissionId: submission.id,
          joiningDate: toDbDate(extra.joiningDate),
          annualCtcPaise: extra.ctc ?? null,
          createdById: manager.id,
        },
        select: { id: true },
      });
      if (extra.payout && vendorId) {
        await prisma.vendorPayout.create({
          data: {
            vendorId,
            joiningId: joining.id,
            kind: 'FLAT',
            flatPaise: 1,
            amountPaise: 1,
            dueOn: toDbDate(extra.joiningDate),
            status: extra.payout,
            ...(extra.payout === 'CANCELLED'
              ? { cancelledReason: 'Left Joined.' }
              : {}),
          },
        });
      }
    }
    return submission.id;
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    other = await createDeepa('MANAGER', boss.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const tl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
    c.other = await sessionFor(other);
    c.accounts = await sessionFor(accounts);
    c.tl = await sessionFor(tl);
    c.rec = await sessionFor(rec);
    clientId = (
      await prisma.client.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa ${run} Textiles`,
          managerId: manager.id,
          createdById: boss.id,
        },
        select: { id: true },
      })
    ).id;
    requirementId = (
      await prisma.requirement.create({
        data: {
          clientId,
          title: `Telecaller ${run}`,
          createdById: manager.id,
        },
        select: { id: true },
      })
    ).id;
    vendorA = await vendor(
      'A',
      { payoutKind: 'PERCENT_OF_CTC', payoutBasisPoints: 833, payoutDays: 30 },
      manager.id,
    );
    vendorB = await vendor(
      'B',
      { payoutKind: 'FLAT', payoutFlatPaise: 500_000, payoutDays: 0 },
      other.id,
    );
    const noTerms = await vendor('C', {}, manager.id);
    await placement(vendorA, 'a1 priced', {
      joiningDate: '2026-11-10',
      ctc: 10_000_000,
    });
    await placement(vendorA, 'a2 no joining');
    await placement(vendorA, 'a3 joined', { stage: 'JOINED' });
    await placement(vendorA, 'a4 archived', { archived: true });
    await placement(vendorA, 'a5 has payout', {
      joiningDate: '2026-11-04',
      ctc: 1_000_000,
      payout: 'DUE',
    });
    await placement(vendorA, 'e1 dropped', {
      stage: 'DROPPED',
      joiningDate: '2026-11-08',
      ctc: 1_000_000,
    });
    const archivedVendor = await vendor(
      'D',
      {
        payoutKind: 'FLAT',
        payoutFlatPaise: 100_000,
        payoutDays: 0,
        archivedAt: new Date(),
      },
      manager.id,
    );
    await placement(archivedVendor, 'g1 archived vendor', {
      joiningDate: '2026-11-09',
    });
    await placement(vendorA, 'f1 cancelled payout', {
      joiningDate: '2026-11-12',
      ctc: 1_000_000,
      payout: 'CANCELLED',
    });
    await placement(vendorB, 'b1 flat', { joiningDate: '2026-11-05' });
    await placement(noTerms, 'c1 no terms', { joiningDate: '2026-11-06' });
    await placement(null, 'd1 direct', { joiningDate: '2026-11-07' });
  });

  afterAll(async () => {
    const joinings = await prisma.joining.findMany({
      where: { submission: { candidateId: { in: candidateIds } } },
      select: { id: true },
    });
    const joiningIds = joinings.map((j) => j.id);
    await prisma.vendorPayoutPayment.deleteMany({
      where: { payout: { joiningId: { in: joiningIds } } },
    });
    await prisma.vendorPayoutAdjustment.deleteMany({
      where: { payout: { joiningId: { in: joiningIds } } },
    });
    await prisma.vendorPayout.deleteMany({
      where: { joiningId: { in: joiningIds } },
    });
    await prisma.joining.deleteMany({ where: { id: { in: joiningIds } } });
    await prisma.submission.deleteMany({
      where: { candidateId: { in: candidateIds } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.requirement.deleteMany({ where: { clientId } });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    await prisma.client.deleteMany({ where: { id: clientId } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('lists selected placements of vendors with terms, priced like a payout, earliest due day first', async () => {
    const res = await forecast(c.boss);
    expect(res.items.map((i) => i.candidate.name.split(' ')[2])).toEqual([
      'b1',
      'a1',
      'f1',
      'a2',
    ]);
    expect(res.items.map((i) => i.expectedPaise)).toEqual([
      500_000,
      833_000,
      83_300,
      null,
    ]);
    expect(res.items.map((i) => i.expectedDueOn)).toEqual([
      '2026-11-05',
      '2026-12-10',
      '2026-12-12',
      null,
    ]);
    expect(res.items[3].joiningDate).toBeNull();
    expect(res.totals).toEqual({
      count: 4,
      expectedPaise: 1_416_300,
      unpricedCount: 1,
      nextDueOn: '2026-11-05',
    });
    expect(res.total).toBe(4);
    expect(res.note).toBe(VENDOR_PAYOUT_FORECAST_NOTE);
  });

  it('follows the vendor scope: Accounts all, a Manager only their own vendors', async () => {
    expect((await forecast(c.accounts)).total).toBe(4);
    const mine = await forecast(c.manager);
    expect(mine.items.every((i) => i.vendor.id === vendorA)).toBe(true);
    expect(mine.total).toBe(3);
    const theirs = await forecast(c.other);
    expect(theirs.items.map((i) => i.vendor.id)).toEqual([vendorB]);
    expect(theirs.totals.expectedPaise).toBe(500_000);
  });

  it('refuses a Team Lead and a Recruiter', async () => {
    await get(c.tl, '/vendor-payouts/forecast').expect(403);
    await get(c.rec, '/vendor-payouts/forecast').expect(403);
  });

  it('pages on the server with totals over every match, and filters by vendor', async () => {
    const second = await forecast(c.boss, 'pageSize=1&page=2');
    expect(second.items).toHaveLength(1);
    expect(second.items[0].candidate.name).toContain('a1 priced');
    expect(second.total).toBe(4);
    expect(second.totals.count).toBe(4);
    const one = await forecast(c.boss, `vendorId=${vendorB}`);
    expect(one.total).toBe(1);
    await get(c.boss, '/vendor-payouts/forecast?vendorId=nope').expect(400);
  });

  it('has no write route and does not raise a payout', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/vendor-payouts/forecast')
      .set('Cookie', c.boss)
      .set('X-Requested-With', 'fetch')
      .send({})
      .expect(404);
    const payouts = await prisma.vendorPayout.count({
      where: { vendorId: { in: [vendorA, vendorB] } },
    });
    expect(payouts).toBe(2);
  });

  it('drops a placement once it is Joined and its payout is raised', async () => {
    await prisma.submission.updateMany({
      where: { candidate: { name: { contains: `${run} b1 flat` } } },
      data: { stage: 'JOINED' },
    });
    expect((await forecast(c.boss)).total).toBe(3);
  });
});
