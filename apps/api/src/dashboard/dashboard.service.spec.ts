import {
  APP_SETTINGS,
  type AppSettingKey,
  type PermissionModule,
  type Role,
} from '@fa/shared';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import { onOpenDay } from '../attendance/attendance-day.js';
import type { Prisma } from '../generated/prisma/client.js';
import { JOINED_JOINING } from '../common/joined-joining.js';
import { PermissionsService } from '../permissions/permissions.service.js';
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

/** The real rule over an Owner's overrides; none = the role defaults. */
const permissionsWith = (...denied: PermissionModule[]) =>
  new PermissionsService({
    permissionOverride: {
      findMany: vi.fn().mockResolvedValue(
        denied.map((module) => ({
          role: null,
          userId: 'me',
          module,
          action: 'view',
          effect: 'DENY',
        })),
      ),
    },
  } as unknown as PrismaService);

/** A model whose reads all answer zero, recording the `where` they were given. */
function model() {
  return {
    count: vi.fn().mockResolvedValue(0),
    groupBy: vi.fn().mockResolvedValue([]),
    aggregate: vi.fn().mockResolvedValue({ _count: { _all: 0 }, _sum: {} }),
  };
}

function setup(...denied: PermissionModule[]) {
  const db = {
    requirement: model(),
    submission: model(),
    candidate: model(),
    interview: model(),
    joining: model(),
    attendanceDay: model(),
    user: { ...model(), fields: { shiftEndMinute: 'shiftEndMinute' } },
    leaveRequest: model(),
    expense: model(),
    payslip: model(),
    task: model(),
    dailyFeedback: model(),
    vendorPayout: { ...model(), fields: {} },
    clientEscalation: model(),
    clientAgreement: { ...model(), findMany: vi.fn().mockResolvedValue([]) },
    clientRateEscalation: model(),
    clientFeeRevision: model(),
    payment: model(),
    performanceTarget: model(),
    client: { ...model(), findMany: vi.fn().mockResolvedValue([]) },
    pipelineStageRule: { findMany: vi.fn().mockResolvedValue([]) },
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
    service: new DashboardService(
      prisma as unknown as PrismaService,
      settings,
      permissionsWith(...denied),
    ),
  };
}

const keysFor = async (role: Role) => {
  const { service } = setup();
  const body = await service.get(
    {
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: ME,
      reportsToId: null,
      role,
    },
    NOW,
  );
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
    await service.get(
      {
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: ME,
        reportsToId: null,
        role: 'BOSS',
      },
      NOW,
    );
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
      await service.get(
        {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: ME,
          reportsToId: null,
          role,
        },
        NOW,
      );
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

  it("links the joinings tile to this month's joinings for the roles that open Joinings (T-767, T-2432)", async () => {
    for (const role of ['BOSS', 'MANAGER', 'TL'] as const) {
      const { body } = await keysFor(role);
      const joinings = body.tiles.find((t) => t.key === 'joiningsThisMonth');
      expect(joinings?.href).toBe('/joinings?view=joined&month=2026-10');
    }
    const { body } = await keysFor('RECRUITER');
    const mine = body.tiles.find((t) => t.key === 'joiningsThisMonth');
    expect(mine?.label).toBe('My joinings this month');
    expect(mine?.href).toBeUndefined();
  });

  it('takes the joinings link month from the India month, not the UTC month (T-2432)', async () => {
    // 19:00 UTC on 30 Nov is 00:30 on 1 Dec in India.
    const { service } = setup();
    const body = await service.get(
      {
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: ME,
        reportsToId: null,
        role: 'MANAGER',
      },
      new Date('2026-11-30T19:00:00Z'),
    );
    expect(body.periods.monthStart).toBe('2026-12-01');
    const joinings = body.tiles.find((t) => t.key === 'joiningsThisMonth');
    expect(joinings?.href).toBe('/joinings?view=joined&month=2026-12');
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
      'revenueRaisedThisMonth',
      'revenueCollectedThisMonth',
    ]);
    expect(body.pipeline).toHaveLength(8);
  });

  it.each(['BOSS', 'RECRUITER'] as const)(
    'counts check-ins of a %s on the business day of each person, not on the India date (T-2507)',
    async (role) => {
      const { service, db } = setup();
      // 02:00 in India on 15 Oct: an overnight shift is still on the 14th.
      const now = new Date('2026-10-14T20:30:00.000Z');
      await service.get(
        {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: ME,
          reportsToId: null,
          role,
        },
        now,
      );
      expect(
        (db.attendanceDay.count.mock.calls[0][0] as { where: { AND: unknown } })
          .where.AND,
      ).toContainEqual(
        onOpenDay(now, db.user.fields as unknown as Prisma.UserFieldRefs),
      );
    },
  );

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
      'submissionsThisMonth',
      'interviewsThisMonth',
      'tasksDue',
      'followUpsDue',
      'checkedInToday',
    ]);
    expect(body.pipeline).toBeDefined();
  });

  it("counts a Recruiter's month inside their own scope, cancelled interviews left out (T-1735)", async () => {
    const { service, db } = setup();
    db.submission.count.mockResolvedValue(4);
    db.interview.count.mockResolvedValue(2);
    const body = await service.get(
      {
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: ME,
        reportsToId: null,
        role: 'RECRUITER',
      },
      NOW,
    );
    const month = (key: string) => body.tiles.find((t) => t.key === key);
    expect(month('submissionsThisMonth')).toMatchObject({
      value: 4,
      href: '/performance',
    });
    expect(month('interviewsThisMonth')).toMatchObject({
      value: 2,
      href: '/performance',
    });
    const where = JSON.stringify(db.interview.count.mock.calls);
    expect(where).toContain(ME);
    expect(where).toContain('CANCELLED');
  });

  it("bounds a Recruiter's month tiles to the India month and the live submissions the lists show (T-1735)", async () => {
    const { service, db } = setup();
    await service.get(
      {
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: ME,
        reportsToId: null,
        role: 'RECRUITER',
      },
      NOW,
    );
    const from = new Date('2026-10-01T00:00:00+05:30');
    const to = new Date('2026-11-01T00:00:00+05:30');
    // One count has both month bounds, the caller's scope and the live-submission terms.
    const all = (c: unknown[], ...terms: string[]) =>
      terms.every((t) => JSON.stringify(c).includes(t));
    expect(
      db.submission.count.mock.calls.some((c) =>
        all(c, from.toISOString(), to.toISOString(), ME, 'archivedAt'),
      ),
    ).toBe(true);
    expect(
      db.interview.count.mock.calls.some((c) =>
        all(
          c,
          from.toISOString(),
          to.toISOString(),
          ME,
          'CANCELLED',
          'archivedAt',
        ),
      ),
    ).toBe(true);
  });

  it('gives only recruiting roles the own-month tiles (T-1735)', async () => {
    for (const role of ['BOSS', 'MANAGER', 'TL', 'ACCOUNTS'] as const) {
      const { keys } = await keysFor(role);
      expect(keys).not.toContain('submissionsThisMonth');
      expect(keys).not.toContain('interviewsThisMonth');
    }
  });

  it('gives Accounts finance tiles and no pipeline, without reading submissions', async () => {
    const { service, db } = setup();
    const body = await service.get(
      {
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: ME,
        reportsToId: null,
        role: 'ACCOUNTS',
      },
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
      'PAISE',
      'PAISE',
    ]);
    expect(db.submission.count).not.toHaveBeenCalled();
    expect(db.candidate.count).not.toHaveBeenCalled();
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
      const body = await service.get(
        {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: ME,
          reportsToId: null,
          role,
        },
        NOW,
      );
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
      const body = await service.get(
        {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: ME,
          reportsToId: null,
          role,
        },
        NOW,
      );
      expect(body.tiles.map((t) => t.key)).not.toContain('invoicesOutstanding');
      expect(body.tiles.map((t) => t.key)).not.toContain('invoicesOverdue');
      // A Manager's one invoice sum is the revenue tile (T-808); the other two read none.
      expect(db.invoice.aggregate).toHaveBeenCalledTimes(
        role === 'MANAGER' ? 1 : 0,
      );
    }
  });

  it('counts paise from the sums and turns a missing sum into 0', async () => {
    const { service, db } = setup();
    db.expense.aggregate.mockResolvedValueOnce({
      _count: { _all: 2 },
      _sum: { amountPaise: 30_000 },
    });
    const body = await service.get(
      {
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: ME,
        reportsToId: null,
        role: 'ACCOUNTS',
      },
      NOW,
    );
    const pending = body.tiles.find((t) => t.key === 'pendingExpensesAmount');
    expect(pending?.value).toBe(30_000);
    expect(
      body.tiles.find((t) => t.key === 'payslipsGrossThisMonth')?.value,
    ).toBe(0);
    // Payslips only: final settlements are in the payroll cost, not here (D-22508b).
    expect(
      body.tiles.find((t) => t.key === 'payslipsGrossThisMonth')?.label,
    ).toBe('Gross pay on payslips this month');
  });

  it('fills every stage in order, with 0 for the empty ones', async () => {
    const { service, db } = setup();
    db.submission.count.mockImplementation(({ where }) =>
      Promise.resolve(JSON.stringify(where).includes('"SELECTED"') ? 3 : 0),
    );
    db.candidate.count.mockImplementation(({ where }) =>
      Promise.resolve(JSON.stringify(where).includes('"DROPPED"') ? 39 : 0),
    );
    const body = await service.get(
      {
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: ME,
        reportsToId: null,
        role: 'TL',
      },
      NOW,
    );
    expect(body.pipeline!.find((p) => p.stage === 'SELECTED')?.count).toBe(3);
    // People, not submissions: the Candidates list the step opens shows a person once (T-2507).
    expect(body.pipeline!.find((p) => p.stage === 'DROPPED')?.count).toBe(39);
    expect(body.pipeline!.find((p) => p.stage === 'INTERESTED')?.count).toBe(0);
  });

  it('applies the caller scope with AND on submissions', async () => {
    const { service, db } = setup();
    await service.get(
      {
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: ME,
        reportsToId: null,
        role: 'RECRUITER',
      },
      NOW,
    );
    const where = db.submission.count.mock.calls[0][0].where;
    expect(where.AND).toContainEqual({ ownerId: ME });
  });

  it.each([
    ['TL', { owner: { OR: [{ id: ME }, { reportsToId: ME }] } }],
    ['RECRUITER', { ownerId: ME }],
  ] as const)(
    'counts every row of a %s in tiles and pipeline, a vendor’s included, as before they were hidden (T-2486a)',
    async (role, scope) => {
      const { service, db } = setup();
      await service.get(
        {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: ME,
          reportsToId: null,
          role,
        },
        NOW,
      );
      // A Recruiter's target progress counts by its own owner filter, not by a scope.
      const counted = db.submission.count.mock.calls
        .map(([call]) => call.where.AND[0] as object)
        .filter((term) => JSON.stringify(term) !== `{"owner":{"id":"${ME}"}}`);
      expect(counted.length).toBeGreaterThan(0);
      for (const term of counted) expect(term).toEqual(scope);
      const interviews = JSON.stringify(db.interview.count.mock.calls);
      expect(interviews).toContain(JSON.stringify({ submission: scope }));
      for (const [call] of db.candidate.count.mock.calls) {
        expect(call.where.AND[0]).toEqual(scope);
        expect(call.where.AND[2].submissions.some.AND[0]).toEqual(scope);
      }
      expect(db.candidate.count).toHaveBeenCalled();
      const seen = JSON.stringify([
        db.submission.count.mock.calls,
        db.interview.count.mock.calls,
        db.candidate.count.mock.calls,
        db.joining.count.mock.calls,
      ]);
      expect(seen).not.toContain('vendorId');
      expect(seen).not.toContain('assignments');
    },
  );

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
      const body = await service.get(
        {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: ME,
          reportsToId: null,
          role,
        },
        NOW,
      );
      if (role === 'BOSS' || role === 'MANAGER') {
        expect(body.contractsEnding).toEqual({
          withinDays: 7,
          total: 2,
          items: [
            {
              id: ME,
              code: 3,
              name: 'Deepa Textiles',
              agreement: null,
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

  it('adds the revenue tiles for the Owner, a Manager and Accounts only, from this India month', async () => {
    for (const role of [
      'BOSS',
      'MANAGER',
      'TL',
      'RECRUITER',
      'ACCOUNTS',
    ] as const) {
      const { service, db } = setup();
      db.invoice.aggregate.mockResolvedValue({
        _sum: { totalPaise: 1_770_000, settledPaise: 0 },
      });
      db.payment.aggregate.mockResolvedValue({
        _sum: { amountPaise: 1_100_000 },
      });
      const { tiles } = await service.get(
        {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: ME,
          reportsToId: null,
          role,
        },
        NOW,
      );
      const raised = tiles.find((t) => t.key === 'revenueRaisedThisMonth');
      const collected = tiles.find(
        (t) => t.key === 'revenueCollectedThisMonth',
      );
      if (role === 'BOSS' || role === 'MANAGER' || role === 'ACCOUNTS') {
        expect(raised).toMatchObject({
          value: 1_770_000,
          unit: 'PAISE',
          href: '/invoices?month=2026-10',
        });
        expect(collected).toMatchObject({
          value: 1_100_000,
          unit: 'PAISE',
          href: '/payments?month=2026-10',
        });
        const where = db.payment.aggregate.mock.calls[0][0].where.AND;
        expect(where).toContainEqual({ archivedAt: null });
        expect(where).toContainEqual({
          receivedOn: {
            gte: new Date('2026-10-01T00:00:00.000Z'),
            lte: new Date('2026-10-31T00:00:00.000Z'),
          },
        });
      } else {
        expect(raised).toBeUndefined();
        expect(collected).toBeUndefined();
      }
    }
  });

  it('sends targets to the recruiting roles and none to Accounts or a Team Lead without team targets', async () => {
    for (const role of ['BOSS', 'MANAGER', 'RECRUITER'] as const) {
      const { service, db } = setup();
      // Only the target card counts submissions by owner; Joined tells its joinings from its submissions.
      db.submission.count.mockImplementation(
        ({ where }: { where: { AND: { owner?: unknown }[] } }) =>
          Promise.resolve(
            where.AND?.[0]?.owner
              ? JSON.stringify(where).includes('"stage":"JOINED"')
                ? 2
                : 8
              : 0,
          ),
      );
      db.performanceTarget.aggregate.mockResolvedValue({
        _sum: { submissionsTarget: 20, joiningsTarget: 3 },
      });
      const { targets } = await service.get(
        {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: ME,
          reportsToId: null,
          role,
        },
        NOW,
      );
      expect(targets).toEqual({
        month: '2026-10',
        scope: role === 'RECRUITER' ? 'OWN' : 'CHAIN',
        includesTeamLeads: false,
        submissions: 8,
        submissionsTarget: 20,
        joinings: 2,
        joiningsTarget: 3,
      });
    }
    for (const role of ['TL', 'ACCOUNTS'] as const) {
      const { service } = setup();
      const body = await service.get(
        {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: ME,
          reportsToId: null,
          role,
        },
        NOW,
      );
      expect(body.targets).toBeUndefined();
    }
  });

  it('gives a Team Lead their own targets while the setting is on', async () => {
    const { service, db } = setup();
    vi.mocked(settings.get).mockImplementation((key: AppSettingKey) =>
      Promise.resolve(
        key === 'performance.teamLeadTargets'
          ? true
          : APP_SETTINGS[key].default,
      ),
    );
    try {
      const body = await service.get(
        {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: ME,
          reportsToId: null,
          role: 'TL',
        },
        NOW,
      );
      expect(body.targets).toMatchObject({ scope: 'OWN', month: '2026-10' });
      const where = db.performanceTarget.aggregate.mock.calls[0][0].where.AND;
      expect(where).toContainEqual({ user: { id: ME } });
      // Their own numbers hold nobody else's; the Owner's sum then has the team leads too, and says so (T-2508).
      expect(body.targets?.includesTeamLeads).toBe(false);
      const chain = await service.get(
        {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: ME,
          reportsToId: null,
          role: 'BOSS',
        },
        NOW,
      );
      expect(chain.targets).toMatchObject({
        scope: 'CHAIN',
        includesTeamLeads: true,
      });
    } finally {
      vi.mocked(settings.get).mockImplementation((key: AppSettingKey) =>
        Promise.resolve(APP_SETTINGS[key].default),
      );
    }
  });
});

describe('DashboardService: what the Owner switched off (T-2508, D-22508f)', () => {
  const caller = (role: Role) => ({
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: ME,
    reportsToId: null,
    role,
  });
  const seen = async (role: Role, ...denied: PermissionModule[]) => {
    const { service, db } = setup(...denied);
    const body = await service.get(caller(role), NOW);
    return {
      db,
      tiles: body.tiles.map((t) => t.key),
      alerts: (body.alerts ?? []).map((a) => a.kind),
    };
  };
  const INVOICE_TILES = [
    'invoicesOutstanding',
    'invoicesOverdue',
    'revenueRaisedThisMonth',
  ];

  it.each<[Role, string[]]>([
    ['MANAGER', ['revenueRaisedThisMonth']],
    ['ACCOUNTS', INVOICE_TILES],
  ])(
    'a %s without Invoices gets no invoice tile or alert, and no invoice is read',
    async (role, own) => {
      const all = await seen(role);
      expect(all.tiles).toEqual(expect.arrayContaining(own));
      const { tiles, alerts, db } = await seen(role, 'invoices');
      for (const key of INVOICE_TILES) expect(tiles).not.toContain(key);
      expect(alerts).not.toContain('INVOICES_TO_RAISE');
      expect(alerts).not.toContain('BILLING_DUE');
      expect(db.invoice.aggregate).not.toHaveBeenCalled();
      // Money received is the Payments permission, which is still on.
      expect(tiles).toContain('revenueCollectedThisMonth');
    },
  );

  it('payments and payroll take their own tiles away', async () => {
    const { tiles, alerts } = await seen('ACCOUNTS', 'payments', 'payroll');
    expect(tiles).not.toContain('revenueCollectedThisMonth');
    expect(tiles).not.toContain('payslipsGrossThisMonth');
    expect(tiles).toContain('invoicesOutstanding');
    expect(alerts).not.toContain('VENDOR_PAYOUTS_DUE');
  });

  it('the Owner always sees everything', async () => {
    const { tiles } = await seen('BOSS', 'invoices', 'payments', 'payroll');
    expect(tiles).toEqual(
      expect.arrayContaining([...INVOICE_TILES, 'payslipsGrossThisMonth']),
    );
  });

  it.each([
    [0, false],
    [2, true],
  ])(
    'a switched-off stage with %s people in it is in the pipeline: %s',
    async (count, shown) => {
      const { service, db } = setup();
      db.pipelineStageRule.findMany.mockResolvedValue([
        {
          stage: 'SCREENING',
          label: null,
          enabled: false,
          allowedFrom: [],
          requiredChecks: [],
        },
      ]);
      db.candidate.count.mockResolvedValue(count);
      const { pipeline } = await service.get(caller('BOSS'), NOW);
      const stages = pipeline?.map((p) => p.stage);
      expect(stages?.includes('SCREENING')).toBe(shown);
      // An enabled stage stays at zero.
      expect(stages).toContain('CV_SUBMITTED');
    },
  );
});
