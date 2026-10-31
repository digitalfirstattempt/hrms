import { APP_SETTINGS, type AppSettingKey, type Role } from '@fa/shared';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import { JOINED_JOINING } from '../common/joined-joining.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { DashboardService } from './dashboard.service.js';

/** Settings at their registry defaults, like an Owner who changed nothing. */
const settings = {
  get: vi.fn((key: AppSettingKey) =>
    Promise.resolve(APP_SETTINGS[key].default),
  ),
} as unknown as AppSettingsService;

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const NOW = new Date('2026-10-14T10:00:00Z'); // Wednesday, 15:30 in India

/** A model whose reads all answer zero, recording the `where` they were given. */
function model() {
  return {
    count: vi.fn().mockResolvedValue(0),
    groupBy: vi.fn().mockResolvedValue([]),
    aggregate: vi.fn().mockResolvedValue({ _count: { _all: 0 }, _sum: {} }),
  };
}

function setup() {
  const db = {
    requirement: model(),
    submission: model(),
    interview: model(),
    joining: model(),
    attendanceDay: model(),
    user: model(),
    leaveRequest: model(),
    expense: model(),
    payslip: model(),
    task: model(),
    dailyFeedback: model(),
    vendorPayout: model(),
    clientEscalation: model(),
    client: { ...model(), findMany: vi.fn().mockResolvedValue([]) },
    // The invoice sums answer 0 too; `fields` holds the column references the overdue filter compares.
    invoice: {
      aggregate: vi.fn().mockResolvedValue({ _sum: {} }),
      fields: { totalPaise: 'totalPaise' },
    },
  };
  // The invoices to raise and policies to read counts are raw SQL; both answer 0 here.
  Object.assign(db, { $queryRaw: vi.fn().mockResolvedValue([{ total: 0 }]) });
  const prisma = {
    $transaction: vi.fn((fn: (tx: typeof db) => unknown) => fn(db)),
  };
  return {
    db,
    service: new DashboardService(prisma as unknown as PrismaService, settings),
  };
}

const keysFor = async (role: Role) => {
  const { service } = setup();
  const body = await service.get({ id: ME, reportsToId: null, role }, NOW);
  return { body, keys: body.tiles.map((t) => t.key) };
};

describe('DashboardService', () => {
  it('reads in one repeatable-read transaction', async () => {
    const { service } = setup();
    const prisma = (
      service as unknown as {
        prisma: { $transaction: ReturnType<typeof vi.fn> };
      }
    ).prisma;
    await service.get({ id: ME, reportsToId: null, role: 'BOSS' }, NOW);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.$transaction.mock.calls[0][1]).toEqual({
      isolationLevel: 'RepeatableRead',
      timeout: 60_000,
      maxWait: 10_000,
    });
  });

  it('counts joinings this month by joining date for live submissions at Joined now (T-432, D-095)', async () => {
    for (const role of ['BOSS', 'RECRUITER'] as const) {
      const { service, db } = setup();
      await service.get({ id: ME, reportsToId: null, role }, NOW);
      const and = db.joining.count.mock.calls[0][0].where.AND;
      expect(and).toContainEqual(JOINED_JOINING);
      expect(and).toContainEqual({
        joiningDate: {
          gte: new Date('2026-10-01T00:00:00.000Z'),
          lt: new Date('2026-11-01T00:00:00.000Z'),
        },
      });
      expect(JSON.stringify(and)).not.toContain('stageChanges');
    }
  });

  it("links the joinings tile to today's joinings for the roles that open Joinings (T-767)", async () => {
    for (const role of ['BOSS', 'MANAGER', 'TL'] as const) {
      const { body } = await keysFor(role);
      const joinings = body.tiles.find((t) => t.key === 'joiningsThisMonth');
      expect(joinings?.href).toBe('/joinings?view=today');
    }
    const { body } = await keysFor('RECRUITER');
    const mine = body.tiles.find((t) => t.key === 'joiningsThisMonth');
    expect(mine?.label).toBe('My joinings this month');
    expect(mine?.href).toBeUndefined();
  });

  it('stamps the India periods', async () => {
    const { body } = await keysFor('MANAGER');
    expect(body.generatedAt).toBe(NOW.toISOString());
    expect(body.periods).toEqual({
      today: '2026-10-14',
      weekStart: '2026-10-12',
      monthStart: '2026-10-01',
    });
  });

  it('gives the Owner every lead tile plus payroll', async () => {
    const { keys, body } = await keysFor('BOSS');
    expect(keys).toEqual([
      'openRequirements',
      'submissionsThisWeek',
      'interviewsToday',
      'joiningsThisMonth',
      'teamAttendanceToday',
      'pendingLeave',
      'pendingExpenses',
      'payslipsThisMonth',
      'payslipsGrossThisMonth',
      'invoicesOutstanding',
      'invoicesOverdue',
    ]);
    expect(body.pipeline).toHaveLength(8);
  });

  it('gives a Manager expenses but leaves payroll out', async () => {
    const { keys } = await keysFor('MANAGER');
    expect(keys).toContain('pendingExpenses');
    expect(keys.some((k) => k.startsWith('payslips'))).toBe(false);
    expect(keys.some((k) => k.startsWith('invoices'))).toBe(false);
  });

  it('gives a TL neither expenses nor payroll', async () => {
    const { keys } = await keysFor('TL');
    expect(keys).not.toContain('pendingExpenses');
    expect(keys.some((k) => k.startsWith('payslips'))).toBe(false);
    expect(keys.some((k) => k.startsWith('invoices'))).toBe(false);
  });

  it('gives a Recruiter their own tiles and the pipeline', async () => {
    const { keys, body } = await keysFor('RECRUITER');
    expect(keys).toEqual([
      'openRequirements',
      'submissionsThisWeek',
      'interviewsToday',
      'joiningsThisMonth',
      'tasksDue',
      'followUpsDue',
      'checkedInToday',
    ]);
    expect(body.pipeline).toBeDefined();
  });

  it('gives Accounts finance tiles and no pipeline, without reading submissions', async () => {
    const { service, db } = setup();
    const body = await service.get(
      { id: ME, reportsToId: null, role: 'ACCOUNTS' },
      NOW,
    );
    expect(body.pipeline).toBeUndefined();
    expect(body.tiles.map((t) => t.unit)).toEqual([
      'COUNT',
      'PAISE',
      'COUNT',
      'PAISE',
      'COUNT',
      'PAISE',
      'PAISE',
      'PAISE',
    ]);
    expect(db.submission.groupBy).not.toHaveBeenCalled();
  });

  it('gives the Owner and Accounts the outstanding and overdue amounts, and nobody else', async () => {
    for (const role of ['BOSS', 'ACCOUNTS'] as const) {
      const { service, db } = setup();
      // Outstanding first: 4,248,000 invoiced, 1,000,000 settled. Then the overdue ones.
      db.invoice.aggregate
        .mockResolvedValueOnce({
          _sum: { totalPaise: 4_248_000, settledPaise: 1_000_000 },
        })
        .mockResolvedValueOnce({
          _sum: { totalPaise: 1_180_000, settledPaise: 180_000 },
        });
      const body = await service.get({ id: ME, reportsToId: null, role }, NOW);
      expect(body.tiles.find((t) => t.key === 'invoicesOutstanding')).toEqual({
        key: 'invoicesOutstanding',
        label: 'Outstanding invoices',
        value: 3_248_000,
        unit: 'PAISE',
        href: '/invoices',
      });
      expect(body.tiles.find((t) => t.key === 'invoicesOverdue')).toEqual({
        key: 'invoicesOverdue',
        label: 'Overdue invoices',
        value: 1_000_000,
        unit: 'PAISE',
        href: '/invoices?standing=OVERDUE',
      });
    }
    for (const role of ['MANAGER', 'TL', 'RECRUITER'] as const) {
      const { service, db } = setup();
      await service.get({ id: ME, reportsToId: null, role }, NOW);
      expect(db.invoice.aggregate).not.toHaveBeenCalled();
    }
  });

  it('counts paise from the sums and turns a missing sum into 0', async () => {
    const { service, db } = setup();
    db.expense.aggregate.mockResolvedValueOnce({
      _count: { _all: 2 },
      _sum: { amountPaise: 30_000 },
    });
    const body = await service.get(
      { id: ME, reportsToId: null, role: 'ACCOUNTS' },
      NOW,
    );
    const pending = body.tiles.find((t) => t.key === 'pendingExpensesAmount');
    expect(pending?.value).toBe(30_000);
    expect(
      body.tiles.find((t) => t.key === 'payslipsGrossThisMonth')?.value,
    ).toBe(0);
  });

  it('fills every stage in order, with 0 for the empty ones', async () => {
    const { service, db } = setup();
    db.submission.groupBy.mockResolvedValue([
      { stage: 'SELECTED', _count: { _all: 3 } },
    ]);
    const body = await service.get(
      { id: ME, reportsToId: null, role: 'TL' },
      NOW,
    );
    expect(body.pipeline!.find((p) => p.stage === 'SELECTED')?.count).toBe(3);
    expect(body.pipeline!.find((p) => p.stage === 'INTERESTED')?.count).toBe(0);
  });

  it('applies the caller scope with AND on submissions', async () => {
    const { service, db } = setup();
    await service.get({ id: ME, reportsToId: null, role: 'RECRUITER' }, NOW);
    const where = db.submission.count.mock.calls[0][0].where;
    expect(where.AND).toContainEqual({ ownerId: ME });
  });

  it('adds the contract alert for the Owner and a Manager only, over their client scope (T-773)', async () => {
    for (const role of [
      'BOSS',
      'MANAGER',
      'TL',
      'RECRUITER',
      'ACCOUNTS',
    ] as const) {
      const { service, db } = setup();
      db.client.count.mockResolvedValue(2);
      db.client.findMany.mockResolvedValue([
        {
          id: ME,
          code: 3,
          name: 'Deepa Textiles',
          contractEndsOn: new Date('2026-10-18T00:00:00.000Z'),
        },
      ]);
      const body = await service.get({ id: ME, reportsToId: null, role }, NOW);
      if (role === 'BOSS' || role === 'MANAGER') {
        expect(body.contractsEnding).toEqual({
          withinDays: 7,
          total: 2,
          items: [
            {
              id: ME,
              code: 3,
              name: 'Deepa Textiles',
              contractEndsOn: '2026-10-18',
              daysLeft: 4,
            },
          ],
        });
        // 14 Oct + 7 days: the window ends on the 21st.
        expect(
          db.client.findMany.mock.calls[0][0].where.AND[1].contractEndsOn,
        ).toEqual({
          gte: new Date('2026-10-14T00:00:00.000Z'),
          lte: new Date('2026-10-21T00:00:00.000Z'),
        });
      } else {
        expect(body.contractsEnding).toBeUndefined();
        expect(db.client.findMany).not.toHaveBeenCalled();
      }
    }
  });
});
