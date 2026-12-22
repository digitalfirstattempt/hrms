import { NotFoundException } from '@nestjs/common';
import {
  POSITION_OUTCOMES,
  STAGES,
  type PositionOutcome,
  type Role,
} from '@fa/shared';
import { requirementScope, submissionScope } from '../common/data-scope.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { RequirementPipelineQuery } from './dto/requirement-pipeline.query.js';
import {
  MAX_PIPELINE_INTERVIEWS,
  RequirementPipelineService,
} from './requirement-pipeline.service.js';
import { positionOutcomeWhere } from './position-counts.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const caller = (role: Role = 'MANAGER') => ({
  id: id(1),
  role,
  reportsToId: null,
  agencyId: id(900),
});
const query = (over: Partial<RequirementPipelineQuery> = {}) =>
  ({ page: 1, pageSize: 25, ...over }) as RequirementPipelineQuery;

const created = new Date('2026-11-01T09:00:00Z');
const submission = (n: number, over: Record<string, unknown> = {}) => ({
  id: id(n),
  stage: 'CV_SUBMITTED',
  createdAt: created,
  candidate: {
    id: id(100 + n),
    code: `CAND-000${n}`,
    name: 'Deepa',
    currentCompany: null,
  },
  owner: { id: id(2), name: 'Deepa' },
  interviews: [],
  joining: null,
  stageChanges: [],
  ...over,
});

function setup() {
  const tx = {
    requirement: { findFirst: vi.fn().mockResolvedValue({ id: id(20) }) },
    submission: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    submissionStageChange: { groupBy: vi.fn().mockResolvedValue([]) },
    invoiceLine: { findMany: vi.fn().mockResolvedValue([]) },
  };
  const prisma = {
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const service = new RequirementPipelineService(
    prisma as unknown as PrismaService,
  );
  return { service, prisma, tx };
}

const baseWhere = (c: ReturnType<typeof caller>) => ({
  AND: [
    { requirementId: id(20) },
    submissionScope(c),
    { archivedAt: null, candidate: { archivedAt: null } },
  ],
});

describe('RequirementPipelineService (T-794)', () => {
  it('a requirement out of scope is a 404 and no submission is read; its where holds the scope and no archive filter', async () => {
    const { service, tx } = setup();
    tx.requirement.findFirst.mockResolvedValueOnce(null);
    const asked = caller('RECRUITER');
    const err: unknown = await service
      .pipeline(asked, id(20), query())
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NotFoundException);
    expect((err as NotFoundException).message).toBe(
      'This requirement was not found.',
    );
    expect(tx.requirement.findFirst).toHaveBeenCalledExactlyOnceWith({
      // An archived requirement keeps its pipeline on screen: no archivedAt term.
      where: { AND: [{ id: id(20) }, requirementScope(asked)] },
      select: { id: true },
    });
    expect(tx.submission.findMany).not.toHaveBeenCalled();
    expect(tx.submission.count).not.toHaveBeenCalled();
  });

  it('all reads run in one repeatable-read transaction', async () => {
    const { service, prisma } = setup();
    await service.pipeline(caller(), id(20), query());
    expect(prisma.$transaction).toHaveBeenCalledExactlyOnceWith(
      expect.any(Function) as unknown,
      READ_TRANSACTION,
    );
  });

  it('without a stage, rows and count use the base where (requirement, scope, live submission and candidate)', async () => {
    const { service, tx } = setup();
    const asked = caller('TL');
    await service.pipeline(asked, id(20), query());
    const expected = baseWhere(asked);
    expect(tx.submission.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expected }),
    );
    expect(tx.submission.count).toHaveBeenCalledExactlyOnceWith({
      where: expected,
    });
  });

  it('a stage filter narrows the rows and the count, but the stage totals stay unfiltered', async () => {
    const { service, tx } = setup();
    const asked = caller();
    await service.pipeline(
      asked,
      id(20),
      query({ stage: 'INTERVIEW_SCHEDULED' }),
    );
    const expected = {
      AND: [baseWhere(asked), { stage: 'INTERVIEW_SCHEDULED' }],
    };
    expect(tx.submission.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expected }),
    );
    expect(tx.submission.count).toHaveBeenCalledWith({ where: expected });
    expect(tx.submission.groupBy).toHaveBeenCalledExactlyOnceWith({
      by: ['stage'],
      where: baseWhere(asked),
      _count: { _all: true },
    });
  });

  it('orders by stage, last update and id and applies the page window', async () => {
    const { service, tx } = setup();
    await service.pipeline(caller(), id(20), query({ page: 2, pageSize: 25 }));
    expect(tx.submission.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ stage: 'asc' }, { updatedAt: 'desc' }, { id: 'desc' }],
        skip: 25,
        take: 25,
      }),
    );
  });

  it('caps the interview rounds read per candidate and orders them', async () => {
    const { service, tx } = setup();
    await service.pipeline(caller(), id(20), query());
    const args = tx.submission.findMany.mock.calls[0]![0] as {
      select: {
        interviews: { take: number; orderBy: unknown };
        stageChanges: { take: number };
      };
    };
    expect(MAX_PIPELINE_INTERVIEWS).toBe(20);
    expect(args.select.interviews.take).toBe(MAX_PIPELINE_INTERVIEWS);
    expect(args.select.interviews.orderBy).toEqual([
      { round: 'asc' },
      { id: 'asc' },
    ]);
    expect(args.select.stageChanges.take).toBe(1);
  });

  it('a page past the end gives no items but the real total and stage totals, and an empty id list for billing', async () => {
    const { service, tx } = setup();
    tx.submission.count.mockResolvedValueOnce(37);
    tx.submission.groupBy.mockResolvedValueOnce([
      { stage: 'CV_SUBMITTED', _count: { _all: 30 } },
      { stage: 'JOINED', _count: { _all: 7 } },
    ]);
    const page = await service.pipeline(
      caller('BOSS'),
      id(20),
      query({ page: 9 }),
    );
    expect(page.items).toEqual([]);
    expect(page.total).toBe(37);
    expect(page.page).toBe(9);
    expect(page.pageSize).toBe(25);
    expect(page.stages.find((s) => s.stage === 'CV_SUBMITTED')?.total).toBe(30);
    expect(page.stages.find((s) => s.stage === 'JOINED')?.total).toBe(7);
    expect(tx.submissionStageChange.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { submissionId: { in: [] }, toStage: 'SELECTED' },
      }),
    );
  });

  it('lists every stage in STAGES order with 0 when nobody is there', async () => {
    const { service } = setup();
    const page = await service.pipeline(caller(), id(20), query());
    expect(page.stages.map((s) => s.stage)).toEqual([...STAGES]);
    expect(page.stages.every((s) => s.total === 0)).toBe(true);
  });

  it('stageSince is the latest stage change, or the submission date when there is none', async () => {
    const { service, tx } = setup();
    tx.submission.findMany.mockResolvedValueOnce([
      submission(1, {
        stageChanges: [{ createdAt: new Date('2026-11-05T10:00:00Z') }],
      }),
      submission(2),
    ]);
    const page = await service.pipeline(caller(), id(20), query());
    expect(page.items[0]?.stageSince).toBe('2026-11-05T10:00:00.000Z');
    expect(page.items[1]?.stageSince).toBe('2026-11-01T09:00:00.000Z');
    // The internal columns do not leak into the item.
    expect(page.items[0]).not.toHaveProperty('stageChanges');
    expect(page.items[0]).not.toHaveProperty('createdAt');
  });

  it('selectedAt is the latest move into Selected, or null', async () => {
    const { service, tx } = setup();
    tx.submission.findMany.mockResolvedValueOnce([
      submission(1),
      submission(2),
    ]);
    tx.submissionStageChange.groupBy.mockResolvedValueOnce([
      {
        submissionId: id(1),
        _max: { createdAt: new Date('2026-11-07T08:00:00Z') },
      },
    ]);
    const page = await service.pipeline(caller(), id(20), query());
    expect(page.items[0]?.selectedAt).toBe('2026-11-07T08:00:00.000Z');
    expect(page.items[1]?.selectedAt).toBeNull();
    expect(tx.submissionStageChange.groupBy).toHaveBeenCalledWith({
      by: ['submissionId'],
      where: { submissionId: { in: [id(1), id(2)] }, toStage: 'SELECTED' },
      _max: { createdAt: true },
    });
  });

  it('a joining shows its date as YYYY-MM-DD; no joining is null; interview times are ISO', async () => {
    const { service, tx } = setup();
    tx.submission.findMany.mockResolvedValueOnce([
      submission(1, {
        joining: { id: id(60), joiningDate: new Date('2026-11-30T00:00:00Z') },
        interviews: [
          {
            id: id(70),
            round: 1,
            scheduledAt: new Date('2026-11-10T04:30:00Z'),
            timeSet: true,
            status: 'SCHEDULED',
            result: null,
            rescheduleCount: 2,
          },
        ],
      }),
      submission(2),
    ]);
    const page = await service.pipeline(caller(), id(20), query());
    expect(page.items[0]?.joining).toEqual({
      id: id(60),
      joiningDate: '2026-11-30',
    });
    expect(page.items[1]?.joining).toBeNull();
    expect(page.items[0]?.interviews[0]?.scheduledAt).toBe(
      '2026-11-10T04:30:00.000Z',
    );
  });

  it.each([
    ['INTERVIEW_SCHEDULED', true, false],
    ['DROPPED', false, true],
  ] as const)(
    'a past round with no result at %s says pending %s, not recorded %s and how often it moved, never the result (T-2508)',
    async (stage, pending, notRecorded) => {
      const { service, tx } = setup();
      const round = {
        id: id(70),
        round: 1,
        scheduledAt: new Date('2020-01-10T04:30:00Z'),
        timeSet: true,
        status: 'SCHEDULED',
      };
      tx.submission.findMany.mockResolvedValueOnce([
        submission(1, {
          stage,
          interviews: [{ ...round, result: null, rescheduleCount: 2 }],
        }),
      ]);
      const page = await service.pipeline(caller(), id(20), query());
      expect(page.items[0]?.interviews).toEqual([
        {
          ...round,
          scheduledAt: '2020-01-10T04:30:00.000Z',
          rescheduleCount: 2,
          pending,
          notRecorded,
        },
      ]);
    },
  );

  describe('outcome bucket (T-2493, D-22493)', () => {
    const bucketWhere = (c: ReturnType<typeof caller>, o: PositionOutcome) => ({
      AND: [
        { requirementId: id(20) },
        LIVE_SUBMISSION,
        submissionScope(c),
        positionOutcomeWhere(o),
      ],
    });

    it.each<PositionOutcome>([...POSITION_OUTCOMES])(
      '%s reads the live rule, the scope and the bucket in rows, total and stage chips',
      async (outcome) => {
        const { service, tx } = setup();
        const asked = caller('RECRUITER');
        await service.pipeline(asked, id(20), query({ outcome }));
        const expected = bucketWhere(asked, outcome);
        expect(tx.submission.findMany).toHaveBeenCalledWith(
          expect.objectContaining({ where: expected }),
        );
        expect(tx.submission.count).toHaveBeenCalledExactlyOnceWith({
          where: expected,
        });
        expect(tx.submission.groupBy).toHaveBeenCalledExactlyOnceWith({
          by: ['stage'],
          where: expected,
          _count: { _all: true },
        });
      },
    );

    it('the bucket where is the same where the requirement counts group by, for a Manager', async () => {
      const { service, tx } = setup();
      const asked = caller('MANAGER');
      await service.pipeline(asked, id(20), query({ outcome: 'selected' }));
      expect(tx.submission.count).toHaveBeenCalledWith({
        where: {
          AND: [
            { requirementId: id(20) },
            LIVE_SUBMISSION,
            { requirement: { client: { managerId: id(1) } } },
            positionOutcomeWhere('selected'),
          ],
        },
      });
    });

    it('a stage inside a bucket narrows rows and total; the chips stay on the whole bucket', async () => {
      const { service, tx } = setup();
      const asked = caller();
      await service.pipeline(
        asked,
        id(20),
        query({ outcome: 'rejected', stage: 'DROPPED' }),
      );
      const expected = {
        AND: [bucketWhere(asked, 'rejected'), { stage: 'DROPPED' }],
      };
      expect(tx.submission.count).toHaveBeenCalledWith({ where: expected });
      expect(tx.submission.groupBy).toHaveBeenCalledWith({
        by: ['stage'],
        where: bucketWhere(asked, 'rejected'),
        _count: { _all: true },
      });
    });

    it('an empty bucket gives no items, total 0 and zero chips', async () => {
      const { service } = setup();
      const page = await service.pipeline(
        caller('RECRUITER'),
        id(20),
        query({ outcome: 'joined' }),
      );
      expect(page.items).toEqual([]);
      expect(page.total).toBe(0);
      expect(page.stages.every((s) => s.total === 0)).toBe(true);
    });

    it('a bucket on a requirement out of scope is still a 404 before any read', async () => {
      const { service, tx } = setup();
      tx.requirement.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.pipeline(caller('TL'), id(20), query({ outcome: 'aligned' })),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(tx.submission.findMany).not.toHaveBeenCalled();
    });

    it('without a bucket the archived requirement keeps its history: no live rule', async () => {
      const { service, tx } = setup();
      const asked = caller('BOSS');
      await service.pipeline(asked, id(20), query());
      expect(tx.submission.count).toHaveBeenCalledWith({
        where: baseWhere(asked),
      });
    });
  });

  describe('billing', () => {
    it.each<Role>(['RECRUITER', 'TL', 'ACCOUNTS'])(
      '%s may not see billing: no billing key and no invoice query',
      async (role) => {
        const { service, tx } = setup();
        tx.submission.findMany.mockResolvedValueOnce([submission(1)]);
        const page = await service.pipeline(caller(role), id(20), query());
        expect('billing' in page.items[0]!).toBe(false);
        expect(tx.invoiceLine.findMany).not.toHaveBeenCalled();
      },
    );

    it('an Owner gets the live invoice line per candidate, null when there is none', async () => {
      const { service, tx } = setup();
      tx.submission.findMany.mockResolvedValueOnce([
        submission(1),
        submission(2),
      ]);
      tx.invoiceLine.findMany.mockResolvedValueOnce([
        {
          feePaise: 12_345_00,
          submissionId: id(1),
          joining: null,
          invoice: { id: id(80), number: 'INV-0001' },
        },
      ]);
      const page = await service.pipeline(caller('BOSS'), id(20), query());
      expect(page.items[0]?.billing).toEqual({
        invoiceId: id(80),
        number: 'INV-0001',
        feePaise: 12_345_00,
      });
      expect(page.items[1]?.billing).toBeNull();
      expect('billing' in page.items[1]!).toBe(true);
    });

    it('reads only live lines of these submissions, through the submission or its joining', async () => {
      const { service, tx } = setup();
      tx.submission.findMany.mockResolvedValueOnce([
        submission(1),
        submission(2),
      ]);
      await service.pipeline(caller('MANAGER'), id(20), query());
      expect(tx.invoiceLine.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            archivedAt: null,
            OR: [
              { submissionId: { in: [id(1), id(2)] } },
              { joining: { submissionId: { in: [id(1), id(2)] } } },
            ],
          },
        }),
      );
    });

    it('a line attached to a joining belongs to the joining submission', async () => {
      const { service, tx } = setup();
      tx.submission.findMany.mockResolvedValueOnce([submission(1)]);
      tx.invoiceLine.findMany.mockResolvedValueOnce([
        {
          feePaise: 500,
          submissionId: null,
          joining: { submissionId: id(1) },
          invoice: { id: id(81), number: 'INV-0002' },
        },
        // A line with neither link points nowhere and is skipped.
        {
          feePaise: 1,
          submissionId: null,
          joining: null,
          invoice: { id: id(82), number: 'INV-0003' },
        },
      ]);
      const page = await service.pipeline(caller('BOSS'), id(20), query());
      expect(page.items[0]?.billing).toEqual({
        invoiceId: id(81),
        number: 'INV-0002',
        feePaise: 500,
      });
    });

    it('two live lines on one submission give the newest one, whatever order the database returns', async () => {
      const { service, tx } = setup();
      tx.submission.findMany.mockResolvedValueOnce([submission(1)]);
      tx.invoiceLine.findMany.mockResolvedValueOnce([
        {
          feePaise: 1,
          submissionId: id(1),
          joining: null,
          invoice: { id: id(81), number: 'INV-0002' },
        },
        {
          feePaise: 2,
          submissionId: id(1),
          joining: null,
          invoice: { id: id(82), number: 'INV-0003' },
        },
      ]);
      const page = await service.pipeline(caller('BOSS'), id(20), query());
      // The query is ordered oldest first, so the last row read is the newest.
      const args = tx.invoiceLine.findMany.mock.calls[0]![0] as {
        orderBy: unknown;
      };
      expect(args.orderBy).toEqual([{ createdAt: 'asc' }, { id: 'asc' }]);
      expect(page.items[0]?.billing?.invoiceId).toBe(id(82));
    });
  });
});

describe('RequirementPipelineService, page size 1', () => {
  it('a page of one over two submissions gives one item and total 2, and the stage totals stay whole', async () => {
    const { service, tx } = setup();
    tx.submission.findMany.mockResolvedValueOnce([
      submission(1, { stage: 'SELECTED' }),
    ]);
    tx.submission.count.mockResolvedValueOnce(2);
    tx.submission.groupBy.mockResolvedValueOnce([
      { stage: 'SELECTED', _count: { _all: 2 } },
    ]);
    const page = await service.pipeline(
      caller('BOSS'),
      id(20),
      query({ page: 2, pageSize: 1 }),
    );
    expect(tx.submission.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 1, take: 1 }),
    );
    expect(page.items).toHaveLength(1);
    expect(page.total).toBe(2);
    expect(page.page).toBe(2);
    expect(page.pageSize).toBe(1);
    expect(page.stages).toHaveLength(STAGES.length);
    expect(page.stages.find((s) => s.stage === 'SELECTED')?.total).toBe(2);
    // Only the one row on the page is asked about for billing and the Selected date.
    expect(tx.invoiceLine.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ archivedAt: null }) as unknown,
      }),
    );
    expect(tx.submissionStageChange.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { submissionId: { in: [id(1)] }, toStage: 'SELECTED' },
      }),
    );
  });
});
