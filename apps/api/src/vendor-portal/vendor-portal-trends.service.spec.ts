import type { VendorSession } from '../auth/vendor-session.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { joinedInMonth } from '../performance/performance-counts.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { VendorPortalTrendsService } from './vendor-portal-trends.service.js';
import { vendorLineupsWhere } from './vendor-portal.service.js';

const vendor = {
  id: 'vendor-1',
  agencyId: 'agency-1',
  userId: 'login-1',
  isMain: true,
} as unknown as VendorSession;
const seat = { ...vendor, userId: 'seat-9', isMain: false };
// 19:00 UTC on 31 Dec 2026 is 1 Jan 2027 in India: a UTC month would end the period a month early.
const NEW_YEAR = new Date('2026-12-31T19:00:00.000Z');

describe('VendorPortalTrendsService (T-2375d, D-22427)', () => {
  const candidate = { count: vi.fn() };
  const submission = { count: vi.fn() };
  const queryRaw = vi.fn();
  const pipelineStageRule = { findMany: vi.fn() };
  const transaction = vi.fn((work: unknown[], _options: unknown) =>
    Promise.all(work),
  );
  const service = new VendorPortalTrendsService({
    candidate,
    submission,
    pipelineStageRule,
    $queryRaw: queryRaw,
    $transaction: transaction,
  } as unknown as PrismaService);

  beforeEach(() => {
    vi.clearAllMocks();
    candidate.count.mockResolvedValue(0);
    submission.count.mockResolvedValue(0);
    queryRaw.mockResolvedValue([]);
    pipelineStageRule.findMany.mockResolvedValue([]);
  });

  const sql = () =>
    queryRaw.mock.calls[0][0] as { text: string; values: unknown[] };

  it('gives every India month of the period, oldest first, with this month last', async () => {
    candidate.count
      .mockResolvedValueOnce(4)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(2);
    // The first submission count is "selected this month", then one Joined count a month.
    submission.count
      .mockResolvedValueOnce(5)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(3);
    const trends = await service.get(vendor, 3, NEW_YEAR);
    expect(trends.months).toEqual([
      { month: '2026-11', submissions: 4, joined: 1 },
      { month: '2026-12', submissions: 0, joined: 0 },
      { month: '2027-01', submissions: 2, joined: 3 },
    ]);
    expect(trends.thisMonth).toEqual({
      submissions: 2,
      selected: 5,
      joined: 3,
    });
  });

  it.each([3, 6, 12] as const)(
    'counts a period of %i months in one snapshot, a bounded number of reads',
    async (period) => {
      const trends = await service.get(vendor, period, NEW_YEAR);
      expect(trends.months).toHaveLength(period);
      expect(transaction).toHaveBeenCalledTimes(1);
      expect(transaction.mock.calls[0][0]).toHaveLength(2 + 2 * period);
      expect(transaction.mock.calls[0][1]).toBe(READ_TRANSACTION);
    },
  );

  it.each([
    ['main login', vendor, { vendorId: 'vendor-1' }],
    [
      'recruiter seat',
      seat,
      { vendorId: 'vendor-1', submittedByVendorUserId: 'seat-9' },
    ],
  ])(
    'counts only what the %s’s own lists show',
    async (_name, session, scope) => {
      await service.get(session, 3, NEW_YEAR);
      // Submissions: the My submissions rows (scope, not archived) by India month.
      expect(
        candidate.count.mock.calls.map(([args]) => args.where.AND),
      ).toEqual(
        [
          ['2026-10-31T18:30:00.000Z', '2026-11-30T18:30:00.000Z'],
          ['2026-11-30T18:30:00.000Z', '2026-12-31T18:30:00.000Z'],
          ['2026-12-31T18:30:00.000Z', '2027-01-31T18:30:00.000Z'],
        ].map(([gte, lt]) => [
          scope,
          { archivedAt: null },
          { createdAt: { gte: new Date(gte), lt: new Date(lt) } },
        ]),
      );
      // Selected and Joined: the Lineups rows the cards open.
      const [selected, ...joined] = submission.count.mock.calls.map(
        ([args]) => args.where.AND,
      );
      expect(selected[0]).toEqual(
        vendorLineupsWhere(session, { stage: 'SELECTED_OR_JOINED' }),
      );
      expect(joined).toEqual(
        ['2026-11', '2026-12', '2027-01'].map((month) => [
          vendorLineupsWhere(session, { stage: 'JOINED' }),
          joinedInMonth(month),
        ]),
      );
      expect(JSON.stringify(selected[0])).toContain(JSON.stringify(scope));
      // The breakdown: the same scope and window in SQL.
      expect(sql().values).toEqual([
        ...Object.values(scope),
        new Date('2026-10-31T18:30:00.000Z'),
        new Date('2027-01-31T18:30:00.000Z'),
      ]);
      expect(sql().text).toContain('c."vendorId" = $1');
      expect(sql().text.includes('"submittedByVendorUserId"')).toBe(
        !session.isMain,
      );
    },
  );

  it('counts a selection in the month it was first reached, never again after a move back', async () => {
    await service.get(vendor, 3, NEW_YEAR);
    const reached = { toStage: { in: ['SELECTED', 'JOINED'] } };
    const start = new Date('2026-12-31T18:30:00.000Z');
    expect(submission.count.mock.calls[0][0].where.AND[1]).toEqual({
      stageChanges: {
        some: {
          ...reached,
          createdAt: { gte: start, lt: new Date('2027-01-31T18:30:00.000Z') },
        },
        none: { ...reached, createdAt: { lt: start } },
      },
    });
  });

  it('reads a candidate’s stage from its latest live submission only, with no job, client or staff', async () => {
    await service.get(vendor, 6, NEW_YEAR);
    const { text } = sql();
    expect(text).toContain('s."archivedAt" IS NULL');
    expect(text).toContain('r."archivedAt" IS NULL');
    expect(text).toContain('c."archivedAt" IS NULL');
    expect(text).toMatch(/ORDER BY s\."updatedAt" DESC\s+LIMIT 1/);
    expect(text).not.toMatch(/"title"|"clients"|"users"|"ownerId"|Paise/);
  });

  it('lists the stages that hold a candidate in pipeline order, not put forward first, in the agency’s names', async () => {
    pipelineStageRule.findMany.mockResolvedValue([
      {
        stage: 'SCREENING',
        label: 'Desk check',
        enabled: true,
        allowedFrom: [],
        requiredChecks: [],
      },
    ]);
    queryRaw.mockResolvedValue([
      { stage: 'DROPPED', count: 1 },
      { stage: 'SCREENING', count: 3 },
      { stage: null, count: 2 },
    ]);
    const { stages } = await service.get(vendor, 6, NEW_YEAR);
    expect(stages.map((s) => [s.stage, s.count])).toEqual([
      [null, 2],
      ['SCREENING', 3],
      ['DROPPED', 1],
    ]);
    expect(stages[0].label).toBeNull();
    expect(stages[1].label).toBe('Desk check');
    expect(stages[2].label).toBe('Dropped');
    expect(JSON.stringify(pipelineStageRule.findMany.mock.calls[0])).toContain(
      'agency-1',
    );
  });

  it('is all zeros with no stage for a vendor that sent nobody', async () => {
    const trends = await service.get(vendor, 6, NEW_YEAR);
    expect(trends.thisMonth).toEqual({
      submissions: 0,
      selected: 0,
      joined: 0,
    });
    expect(trends.stages).toEqual([]);
    expect(
      trends.months.every((m) => m.submissions === 0 && m.joined === 0),
    ).toBe(true);
  });
});
