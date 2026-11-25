import { BadRequestException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  dropsFor,
  droppedSubmissionWhere,
  newestDrop,
  NOT_INTERESTED_CALL_MAX,
  notInterestedCallIds,
  notInterestedWhere,
  reprocessFrom,
  TOO_MANY_NOT_INTERESTED,
  type CallRow,
  type DropRow,
} from './not-interested.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const boss = {
  id: '00000000-0000-4000-8000-000000000010',
  role: 'BOSS' as const,
  reportsToId: null,
  agencyId: AGENCY,
};
const manager = {
  ...boss,
  id: '00000000-0000-4000-8000-000000000011',
  role: 'MANAGER' as const,
};
const recruiter = {
  ...boss,
  id: '00000000-0000-4000-8000-000000000012',
  role: 'RECRUITER' as const,
  reportsToId: manager.id,
};
const accounts = {
  ...boss,
  id: '00000000-0000-4000-8000-000000000013',
  role: 'ACCOUNTS' as const,
};
const C1 = '00000000-0000-4000-8000-000000000101';
const C2 = '00000000-0000-4000-8000-000000000102';

const DROPPED = {
  stage: 'DROPPED',
  status: { in: ['NOT_INTERESTED', 'REJECTED', 'NO_SHOW'] },
};
const LIVE = { archivedAt: null, requirement: { archivedAt: null } };

function drop(over: Partial<DropRow> = {}): DropRow {
  return {
    candidateId: C1,
    status: 'REJECTED',
    updatedAt: new Date('2026-11-20T10:00:00Z'),
    rejectionReason: { label: 'Salary mismatch' },
    requirement: {
      id: 'req-1',
      code: 7,
      title: 'Telecaller',
      client: { name: 'Deepa Foods' },
    },
    stageChanges: [{ createdAt: new Date('2026-11-10T10:00:00Z') }],
    ...over,
  };
}

function call(over: Partial<CallRow> = {}): CallRow {
  return {
    candidateId: C1,
    outcome: 'NOT_INTERESTED',
    note: 'Happy where she is',
    createdAt: new Date('2026-11-15T10:00:00Z'),
    ...over,
  };
}

describe('droppedSubmissionWhere (T-2358)', () => {
  it('binds the Owner to the agency and keeps the three dropped statuses on live rows', () => {
    expect(droppedSubmissionWhere(boss)).toEqual({
      AND: [{ requirement: { client: { agencyId: AGENCY } } }, LIVE, DROPPED],
    });
  });

  it("limits a Manager to their clients' jobs", () => {
    expect(droppedSubmissionWhere(manager)).toEqual({
      AND: [
        { requirement: { client: { managerId: manager.id } } },
        LIVE,
        DROPPED,
      ],
    });
  });

  it('limits a Recruiter to their own submissions', () => {
    expect(droppedSubmissionWhere(recruiter)).toEqual({
      AND: [{ ownerId: recruiter.id }, LIVE, DROPPED],
    });
  });

  it('matches nothing for Accounts', () => {
    expect(droppedSubmissionWhere(accounts)).toEqual({
      AND: [{ id: { in: [] } }, LIVE, DROPPED],
    });
  });
});

describe('notInterestedWhere (T-2358)', () => {
  it('matches the Not interested calls or a dropped submission', () => {
    expect(notInterestedWhere(boss, [C1, C2])).toEqual({
      OR: [
        { id: { in: [C1, C2] } },
        { submissions: { some: droppedSubmissionWhere(boss) } },
      ],
    });
  });

  it('leaves the call term out when no newest call was Not interested', () => {
    expect(notInterestedWhere(recruiter, [])).toEqual({
      OR: [{ submissions: { some: droppedSubmissionWhere(recruiter) } }],
    });
  });
});

describe('notInterestedCallIds (T-2358)', () => {
  function sqlOf(mock: ReturnType<typeof vi.fn>): {
    text: string;
    values: unknown[];
  } {
    const [strings, ...values] = mock.mock.calls[0] as [
      TemplateStringsArray,
      ...unknown[],
    ];
    return { text: strings.join('?'), values };
  }

  it("reads the newest call per candidate in the caller's agency, unarchived, and keeps Not interested", async () => {
    const $queryRaw = vi
      .fn()
      .mockResolvedValue([{ candidateId: C1 }, { candidateId: C2 }]);
    const ids = await notInterestedCallIds(
      { $queryRaw } as unknown as PrismaService,
      AGENCY,
    );
    expect(ids).toEqual([C1, C2]);
    const { text, values } = sqlOf($queryRaw);
    expect(text).toContain('DISTINCT ON (cc."candidateId")');
    expect(text).toContain('ORDER BY cc."candidateId", cc."createdAt" DESC');
    expect(text).toContain('c."archivedAt" IS NULL');
    expect(text).toContain(`t."outcome" = 'NOT_INTERESTED'`);
    expect(values).toEqual([AGENCY, NOT_INTERESTED_CALL_MAX + 1]);
  });

  it('returns no ids when nobody said Not interested', async () => {
    const $queryRaw = vi.fn().mockResolvedValue([]);
    await expect(
      notInterestedCallIds({ $queryRaw } as unknown as PrismaService, AGENCY),
    ).resolves.toEqual([]);
  });

  it('accepts exactly the cap', async () => {
    const rows = Array.from({ length: NOT_INTERESTED_CALL_MAX }, (_, i) => ({
      candidateId: String(i),
    }));
    const $queryRaw = vi.fn().mockResolvedValue(rows);
    await expect(
      notInterestedCallIds({ $queryRaw } as unknown as PrismaService, AGENCY),
    ).resolves.toHaveLength(NOT_INTERESTED_CALL_MAX);
  });

  it('answers 400 past the cap', async () => {
    const rows = Array.from(
      { length: NOT_INTERESTED_CALL_MAX + 1 },
      (_, i) => ({
        candidateId: String(i),
      }),
    );
    const $queryRaw = vi.fn().mockResolvedValue(rows);
    const err = await notInterestedCallIds(
      { $queryRaw } as unknown as PrismaService,
      AGENCY,
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as BadRequestException).getStatus()).toBe(400);
    expect((err as BadRequestException).message).toBe(TOO_MANY_NOT_INTERESTED);
  });
});

describe('reprocessFrom (T-2358, D-1727)', () => {
  it('adds 30 days to the India day of the drop', () => {
    expect(reprocessFrom(new Date('2026-11-10T10:00:00Z'))).toBe('2026-12-10');
  });

  it('uses the India day, not the UTC day, for a drop late in the UTC evening', () => {
    // 20:00 UTC is 01:30 the next day in India.
    expect(reprocessFrom(new Date('2026-11-26T20:00:00Z'))).toBe('2026-12-27');
    expect(reprocessFrom(new Date('2026-11-26T18:29:59Z'))).toBe('2026-12-26');
  });

  it('runs across a month end and February', () => {
    expect(reprocessFrom(new Date('2027-01-31T06:00:00Z'))).toBe('2027-03-02');
    expect(reprocessFrom(new Date('2026-12-31T06:00:00Z'))).toBe('2027-01-30');
  });
});

describe('newestDrop (T-2358)', () => {
  it('is null with no call and no drop', () => {
    expect(newestDrop(undefined, [])).toBeNull();
  });

  it('is null when the newest call was not Not interested and nothing dropped', () => {
    expect(newestDrop(call({ outcome: 'INTERESTED' }), [])).toBeNull();
  });

  it('reads a dropped submission by the stage-log row that dropped it', () => {
    expect(newestDrop(undefined, [drop()])).toEqual({
      source: 'SUBMISSION',
      status: 'REJECTED',
      detail: 'Salary mismatch',
      droppedAt: '2026-11-10T10:00:00.000Z',
      reprocessFrom: '2026-12-10',
      job: {
        id: 'req-1',
        code: 7,
        title: 'Telecaller',
        clientName: 'Deepa Foods',
      },
    });
  });

  it("falls back to the row's updatedAt when no stage-log row exists (older data)", () => {
    const out = newestDrop(undefined, [
      drop({ stageChanges: [], rejectionReason: null, status: 'NO_SHOW' }),
    ]);
    expect(out).toMatchObject({
      status: 'NO_SHOW',
      detail: null,
      droppedAt: '2026-11-20T10:00:00.000Z',
      reprocessFrom: '2026-12-20',
    });
  });

  it('keeps the newest of several dropped submissions', () => {
    const later = drop({
      status: 'NOT_INTERESTED',
      requirement: {
        id: 'req-2',
        code: 8,
        title: 'Driver',
        client: { name: 'Deepa Cabs' },
      },
      stageChanges: [{ createdAt: new Date('2026-11-12T10:00:00Z') }],
    });
    expect(newestDrop(undefined, [drop(), later])?.job?.id).toBe('req-2');
    expect(newestDrop(undefined, [later, drop()])?.job?.id).toBe('req-2');
  });

  it('skips a submission whose status is not one of the three', () => {
    expect(newestDrop(undefined, [drop({ status: null })])).toBeNull();
    expect(newestDrop(undefined, [drop({ status: 'FIRST_ROUND' })])).toBeNull();
  });

  it('prefers a Not interested call newer than the drop, with no job', () => {
    expect(newestDrop(call(), [drop()])).toEqual({
      source: 'CALL',
      status: 'NOT_INTERESTED',
      detail: 'Happy where she is',
      droppedAt: '2026-11-15T10:00:00.000Z',
      reprocessFrom: '2026-12-15',
      job: null,
    });
  });

  it('prefers a drop newer than the call', () => {
    const out = newestDrop(
      call({ createdAt: new Date('2026-11-01T10:00:00Z') }),
      [drop()],
    );
    expect(out?.source).toBe('SUBMISSION');
  });

  it('keeps the drop when the newest call was something else', () => {
    const out = newestDrop(call({ outcome: 'CALL_BACK_LATER' }), [drop()]);
    expect(out?.source).toBe('SUBMISSION');
  });
});

describe('dropsFor (T-2358)', () => {
  function prismaMock(calls: CallRow[], drops: DropRow[]) {
    return {
      candidateContact: { findMany: vi.fn().mockResolvedValue(calls) },
      submission: { findMany: vi.fn().mockResolvedValue(drops) },
    };
  }

  it('reads nothing for an empty page', async () => {
    const prisma = prismaMock([], []);
    const out = await dropsFor(prisma as unknown as PrismaService, boss, []);
    expect(out.size).toBe(0);
    expect(prisma.candidateContact.findMany).not.toHaveBeenCalled();
    expect(prisma.submission.findMany).not.toHaveBeenCalled();
  });

  it("reads only the page's candidates, the newest call each, and scoped dropped submissions", async () => {
    const prisma = prismaMock(
      [call({ candidateId: C2 })],
      [drop({ candidateId: C1 })],
    );
    const out = await dropsFor(prisma as unknown as PrismaService, recruiter, [
      C1,
      C2,
    ]);
    expect(prisma.candidateContact.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { candidateId: { in: [C1, C2] } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        distinct: ['candidateId'],
      }),
    );
    const subArgs = prisma.submission.findMany.mock.calls[0][0] as {
      where: unknown;
      take: number;
      select: { stageChanges: { where: unknown; take: number } };
    };
    expect(subArgs.where).toEqual({
      AND: [
        { candidateId: { in: [C1, C2] } },
        droppedSubmissionWhere(recruiter),
      ],
    });
    expect(subArgs.take).toBe(40);
    expect(subArgs.select.stageChanges).toMatchObject({
      where: { toStage: 'DROPPED' },
      take: 1,
    });
    expect(out.get(C1)?.source).toBe('SUBMISSION');
    expect(out.get(C2)?.source).toBe('CALL');
  });

  it('leaves a candidate with no drop out of the map', async () => {
    const prisma = prismaMock([call({ outcome: 'INTERESTED' })], []);
    const out = await dropsFor(prisma as unknown as PrismaService, boss, [C1]);
    expect(out.has(C1)).toBe(false);
  });
});
