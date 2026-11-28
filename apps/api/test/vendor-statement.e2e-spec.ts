import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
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

type Line = {
  key: string;
  date: string;
  kind: string;
  amountPaise: number | null;
  balancePaise: number;
  candidate: { name: string } | null;
  detail: string | null;
};
type Statement = {
  items: Line[];
  total: number;
  page: number;
  pageSize: number;
  vendor: { id: string };
  from: string | null;
  to: string | null;
  forecast: { count: number; expectedPaise: number; unpricedCount: number };
  totals: {
    submissionsCount: number;
    joiningsCount: number;
    ticketsCount: number;
    openingPaise: number;
    earningsPaise: number;
    deductionsPaise: number;
    paidPaise: number;
    closingPaise: number;
  };
};

// T-853 (F-120, D-237 to D-239): the vendor statement. Read-only lines from the vendor's
// submissions, joinings, payouts and tickets with a running balance, in the caller's vendor scope.
describe('Vendor statement (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const vendorIds: string[] = [];
  const candidateIds: string[] = [];
  let clientId: string;
  let requirementId: string;
  let boss: TestUser;
  let manager: TestUser;
  const c: Record<string, string> = {};
  let vendorA: string;
  let vendorB: string;

  const get = (cookie: string, path: string) =>
    request(app.getHttpServer()).get(`/api/v1${path}`).set('Cookie', cookie);
  const statement = async (cookie: string, vendorId: string, query = '') => {
    const res = await get(cookie, `/vendors/${vendorId}/statement?${query}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as Statement;
  };
  const keyKinds = (s: Statement) => s.items.map((l) => l.key.split(':')[0]);

  async function vendor(label: string, ownerId: string, terms: object = {}) {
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
    vendorId: string,
    name: string,
    submittedAt: string,
    extra: {
      joiningDate?: string;
      archived?: boolean;
      payout?: {
        status: 'DUE' | 'PAID' | 'CANCELLED';
        amountPaise: number;
        paidOn?: string;
        tdsPaise?: number;
        cancelledAt?: string;
      };
    } = {},
  ) {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} ${name}`,
        phone: randomPhone(),
        ownerId: manager.id,
        vendorId,
        vendorConsentAt: new Date(),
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
        stage: extra.joiningDate ? 'JOINED' : 'SELECTED',
        createdAt: new Date(`${submittedAt}T10:00:00+05:30`),
      },
      select: { id: true },
    });
    if (!extra.joiningDate) return { candidateId: candidate.id };
    const joining = await prisma.joining.create({
      data: {
        submissionId: submission.id,
        joiningDate: toDbDate(extra.joiningDate),
        createdById: manager.id,
      },
      select: { id: true },
    });
    const p = extra.payout;
    let payoutId: string | null = null;
    if (p) {
      const payout = await prisma.vendorPayout.create({
        data: {
          vendorId,
          joiningId: joining.id,
          kind: 'FLAT',
          flatPaise: p.amountPaise,
          amountPaise: p.amountPaise,
          dueOn: toDbDate(extra.joiningDate),
          status: p.status,
          ...(p.status === 'PAID'
            ? {
                paidPaise: p.amountPaise,
                paidOn: toDbDate(p.paidOn as string),
                method: 'BANK_TRANSFER' as const,
                reference: `UTR-${run}`,
                tdsPaise: p.tdsPaise ?? 0,
                paidById: boss.id,
              }
            : {}),
          ...(p.status === 'CANCELLED'
            ? { cancelledReason: 'Left Joined.' }
            : {}),
        },
        select: { id: true },
      });
      payoutId = payout.id;
      if (p.status === 'PAID') {
        await prisma.vendorPayoutPayment.create({
          data: {
            payoutId,
            amountPaise: p.amountPaise,
            tdsPaise: p.tdsPaise ?? 0,
            paidOn: toDbDate(p.paidOn as string),
            method: 'BANK_TRANSFER',
            reference: `UTR-${run}`,
            paidById: boss.id,
          },
          select: { id: true },
        });
      }
      if (p.cancelledAt) {
        await prisma.vendorPayoutEvent.create({
          data: {
            payoutId,
            kind: 'CANCELLED',
            fromStatus: 'DUE',
            toStatus: 'CANCELLED',
            note: 'Left Joined.',
            byId: boss.id,
            createdAt: new Date(`${p.cancelledAt}T11:00:00+05:30`),
          },
        });
      }
    }
    return { candidateId: candidate.id, payoutId };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    const other = await createDeepa('MANAGER', boss.id);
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
        data: { clientId, title: `Telecaller ${run}`, createdById: manager.id },
        select: { id: true },
      })
    ).id;
    vendorA = await vendor('A', manager.id, {
      payoutKind: 'FLAT',
      payoutFlatPaise: 25_000_00,
      payoutDays: 0,
    });
    vendorB = await vendor('B', other.id);
    await placement(vendorA, 'p1 paid', '2026-03-01', {
      joiningDate: '2026-03-10',
      payout: {
        status: 'PAID',
        amountPaise: 100_00,
        paidOn: '2026-05-01',
        tdsPaise: 10_00,
      },
    });
    await placement(vendorA, 'p2 cancelled', '2026-04-03', {
      joiningDate: '2026-04-20',
      payout: {
        status: 'CANCELLED',
        amountPaise: 50_00,
        cancelledAt: '2026-05-09',
      },
    });
    const p3 = await placement(vendorA, 'p3 due', '2026-05-20', {
      joiningDate: '2026-06-01',
      payout: { status: 'DUE', amountPaise: 70_00 },
    });
    await placement(vendorA, 'p4 selected', '2026-04-05');
    await placement(vendorA, 'p5 archived', '2026-04-06', { archived: true });
    await placement(vendorB, 'b1 other vendor', '2026-04-07', {
      joiningDate: '2026-04-30',
      payout: { status: 'DUE', amountPaise: 999_00 },
    });
    await prisma.vendorTicket.create({
      data: {
        vendorId: vendorA,
        kind: 'PAYOUT',
        payoutId: p3.payoutId,
        subject: `Payout late ${run}`,
        description: 'Please check.',
        createdAt: new Date('2026-05-12T10:00:00+05:30'),
      },
    });
  });

  afterAll(async () => {
    const joinings = await prisma.joining.findMany({
      where: { submission: { candidateId: { in: candidateIds } } },
      select: { id: true },
    });
    const joiningIds = joinings.map((j) => j.id);
    await prisma.vendorTicket.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendorPayoutEvent.deleteMany({
      where: { payout: { joiningId: { in: joiningIds } } },
    });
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

  it('lists every line oldest first with a running balance that ends at what the payouts say is owed', async () => {
    const s = await statement(c.boss, vendorA);
    expect(s.from).toBeNull();
    expect(s.vendor.id).toBe(vendorA);
    expect(s.items.map((l) => [l.date, l.kind])).toEqual([
      ['2026-03-01', 'SUBMISSION'],
      ['2026-03-10', 'JOINING'],
      ['2026-03-10', 'EARNING'],
      ['2026-04-03', 'SUBMISSION'],
      ['2026-04-05', 'SUBMISSION'],
      ['2026-04-20', 'JOINING'],
      ['2026-04-20', 'EARNING'],
      ['2026-05-01', 'TDS'],
      ['2026-05-01', 'PAYMENT'],
      ['2026-05-09', 'CANCELLATION'],
      ['2026-05-12', 'TICKET'],
      ['2026-05-20', 'SUBMISSION'],
      ['2026-06-01', 'JOINING'],
      ['2026-06-01', 'EARNING'],
    ]);
    expect(s.items.map((l) => l.balancePaise)).toEqual([
      0, 0, 100_00, 100_00, 100_00, 100_00, 150_00, 140_00, 50_00, 0, 0, 0, 0,
      70_00,
    ]);
    expect(s.items.find((l) => l.kind === 'PAYMENT')?.amountPaise).toBe(-90_00);
    expect(s.items.find((l) => l.kind === 'PAYMENT')?.detail).toBe(
      `UTR-${run}`,
    );
    expect(s.items.find((l) => l.kind === 'CANCELLATION')?.detail).toBe(
      'Left Joined.',
    );
    expect(
      s.items.some((l) => l.candidate?.name === `Deepa ${run} p5 archived`),
    ).toBe(false);
    expect(
      s.items.some((l) => l.candidate?.name === `Deepa ${run} b1 other vendor`),
    ).toBe(false);
    const payouts = await get(c.boss, `/vendor-payouts?vendorId=${vendorA}`);
    expect(s.totals.closingPaise).toBe(payouts.body.totals.duePaise);
    // The one placement still at Selected is the forecast, apart from the balance.
    expect(s.forecast).toEqual({
      count: 1,
      expectedPaise: 25_000_00,
      unpricedCount: 0,
    });
    expect(s.totals).toMatchObject({
      submissionsCount: 4,
      joiningsCount: 3,
      ticketsCount: 1,
      openingPaise: 0,
      earningsPaise: 220_00,
      deductionsPaise: 60_00,
      paidPaise: 90_00,
    });
  });

  it('opens a date range with the balance before it', async () => {
    const s = await statement(c.boss, vendorA, 'from=2026-04-01&to=2026-05-31');
    expect(keyKinds(s)).toEqual([
      'SUBMISSION',
      'SUBMISSION',
      'JOINING',
      'EARNING',
      'TDS',
      'PAYMENT',
      'CANCELLATION',
      'TICKET',
      'SUBMISSION',
    ]);
    expect(s.items[0].balancePaise).toBe(100_00);
    expect(s.totals).toEqual({
      submissionsCount: 3,
      joiningsCount: 1,
      ticketsCount: 1,
      openingPaise: 100_00,
      earningsPaise: 50_00,
      deductionsPaise: 60_00,
      paidPaise: 90_00,
      closingPaise: 0,
    });
  });

  it('pages on the server with totals over the whole range', async () => {
    const second = await statement(c.boss, vendorA, 'pageSize=5&page=2');
    expect(second.total).toBe(14);
    expect(second.items).toHaveLength(5);
    expect(second.items[0].key).toContain('JOINING');
    expect(second.totals.closingPaise).toBe(70_00);
    const last = await statement(c.boss, vendorA, 'pageSize=5&page=3');
    expect(last.items).toHaveLength(4);
    expect(last.items[3].balancePaise).toBe(70_00);
  });

  it('follows the vendor scope: Accounts all, a Manager only their own vendors', async () => {
    expect((await statement(c.accounts, vendorA)).total).toBe(14);
    expect((await statement(c.manager, vendorA)).total).toBe(14);
    await get(c.manager, `/vendors/${vendorB}/statement`).expect(404);
    await get(c.other, `/vendors/${vendorA}/statement`).expect(404);
    expect((await statement(c.other, vendorB)).totals.closingPaise).toBe(
      999_00,
    );
    await get(c.boss, `/vendors/${randomUUID()}/statement`).expect(404);
  });

  it('refuses a Team Lead and a Recruiter', async () => {
    await get(c.tl, `/vendors/${vendorA}/statement`).expect(403);
    await get(c.rec, `/vendors/${vendorA}/statement`).expect(403);
    await get(c.tl, `/vendors/${vendorA}/statement/export`).expect(403);
    await get(c.rec, `/vendors/${vendorA}/statement/export`).expect(403);
  });

  it('rejects a bad date and a range that ends before it starts', async () => {
    await get(c.boss, `/vendors/${vendorA}/statement?from=2026-13-01`).expect(
      400,
    );
    await get(c.boss, `/vendors/${vendorA}/statement?to=soon`).expect(400);
    await get(
      c.boss,
      `/vendors/${vendorA}/statement?from=2026-05-02&to=2026-05-01`,
    ).expect(400);
  });

  it('exports the range as a CSV with an opening and a closing row', async () => {
    const res = await get(
      c.accounts,
      `/vendors/${vendorA}/statement/export?from=2026-04-01&to=2026-05-31`,
    ).expect(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toContain('attachment');
    const rows = res.text.replace('﻿', '').trimEnd().split('\r\n');
    expect(rows).toHaveLength(1 + 1 + 9 + 1);
    expect(rows[1]).toContain('Opening balance');
    expect(rows[1]).toContain('100.00');
    expect(rows[rows.length - 1]).toContain('Closing balance');
    expect(
      rows.some((r) => r.includes('Payment') && r.includes('-90.00')),
    ).toBe(true);
    await get(c.manager, `/vendors/${vendorB}/statement/export`).expect(404);
  });

  it('has no write route', async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/vendors/${vendorA}/statement`)
      .set('Cookie', c.boss)
      .set('X-Requested-With', 'fetch')
      .send({})
      .expect(404);
  });
});
