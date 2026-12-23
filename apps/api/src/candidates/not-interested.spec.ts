import { recruiterRows } from '../common/vendor-scope-spec.js';
import { BadRequestException } from '@nestjs/common';
import { REENGAGE_COOLDOWN_DAYS } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { SAME_JOB_BLOCK_DAYS } from '../submissions/submissions.service.js';
import {
  ACTIVE_SUBMISSION,
  backInPipeline,
  backInPipelineIds,
  dropsFor,
  droppedSubmissionWhere,
  latestOutcomeCalls,
  newestDrop,
  tooManyLastOutcome,
  NOT_INTERESTED_CALL_MAX,
  notInterestedCalls,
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
      AND: [recruiterRows(recruiter.id, recruiter.agencyId), LIVE, DROPPED],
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
    expect(notInterestedWhere(boss, [C1, C2], [])).toEqual({
      OR: [
        { id: { in: [C1, C2] } },
        { submissions: { some: droppedSubmissionWhere(boss) } },
      ],
    });
  });

  it('leaves the call term out when no newest call was Not interested', () => {
    expect(notInterestedWhere(recruiter, [], [])).toEqual({
      OR: [{ submissions: { some: droppedSubmissionWhere(recruiter) } }],
    });
  });

  it('leaves out the candidates back in a pipeline since the drop (T-2358a)', () => {
    expect(notInterestedWhere(boss, [C1], [C2])).toEqual({
      AND: [
        {
          OR: [
            { id: { in: [C1] } },
            { submissions: { some: droppedSubmissionWhere(boss) } },
          ],
        },
        { id: { notIn: [C2] } },
      ],
    });
  });
});

describe('notInterestedCalls (T-2358)', () => {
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
    const rows = [
      { candidateId: C1, createdAt: new Date('2026-11-15T10:00:00Z') },
      { candidateId: C2, createdAt: new Date('2026-11-16T10:00:00Z') },
    ];
    const $queryRaw = vi.fn().mockResolvedValue(rows);
    const calls = await notInterestedCalls(
      { $queryRaw } as unknown as PrismaService,
      AGENCY,
    );
    expect(calls).toEqual(rows);
    const { text, values } = sqlOf($queryRaw);
    expect(text).toContain('SELECT t."candidateId", t."createdAt" FROM');
    expect(text).toContain('DISTINCT ON (cc."candidateId")');
    expect(text).toContain('ORDER BY cc."candidateId", cc."createdAt" DESC');
    expect(text).toContain('c."archivedAt" IS NULL');
    expect(text).toContain('t."outcome"::text = ?');
    expect(values).toEqual([
      AGENCY,
      'NOT_INTERESTED',
      NOT_INTERESTED_CALL_MAX + 1,
    ]);
  });

  it('returns no ids when nobody said Not interested', async () => {
    const $queryRaw = vi.fn().mockResolvedValue([]);
    await expect(
      notInterestedCalls({ $queryRaw } as unknown as PrismaService, AGENCY),
    ).resolves.toEqual([]);
  });

  it('accepts exactly the cap', async () => {
    const rows = Array.from({ length: NOT_INTERESTED_CALL_MAX }, (_, i) => ({
      candidateId: String(i),
      createdAt: new Date(0),
    }));
    const $queryRaw = vi.fn().mockResolvedValue(rows);
    await expect(
      notInterestedCalls({ $queryRaw } as unknown as PrismaService, AGENCY),
    ).resolves.toHaveLength(NOT_INTERESTED_CALL_MAX);
  });

  it('answers 400 past the cap', async () => {
    const rows = Array.from(
      { length: NOT_INTERESTED_CALL_MAX + 1 },
      (_, i) => ({
        candidateId: String(i),
        createdAt: new Date(0),
      }),
    );
    const $queryRaw = vi.fn().mockResolvedValue(rows);
    const err = await notInterestedCalls(
      { $queryRaw } as unknown as PrismaService,
      AGENCY,
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as BadRequestException).getStatus()).toBe(400);
    expect((err as BadRequestException).message).toBe(TOO_MANY_NOT_INTERESTED);
  });
});

describe('latestOutcomeCalls (T-2458)', () => {
  it('binds the agency and the asked outcome as parameters', async () => {
    const $queryRaw = vi.fn().mockResolvedValue([]);
    await expect(
      latestOutcomeCalls(
        { $queryRaw } as unknown as PrismaService,
        AGENCY,
        'NO_RESPONSE',
      ),
    ).resolves.toEqual([]);
    const [strings, ...values] = $queryRaw.mock.calls[0] as [
      TemplateStringsArray,
      ...unknown[],
    ];
    expect(strings.join('?')).toContain('c."agencyId" = ?');
    expect(values).toEqual([
      AGENCY,
      'NO_RESPONSE',
      NOT_INTERESTED_CALL_MAX + 1,
    ]);
  });

  it("answers 400 past the cap with the outcome's own sentence", async () => {
    const rows = Array.from(
      { length: NOT_INTERESTED_CALL_MAX + 1 },
      (_, i) => ({ candidateId: String(i), createdAt: new Date(0) }),
    );
    const $queryRaw = vi.fn().mockResolvedValue(rows);
    const err = await latestOutcomeCalls(
      { $queryRaw } as unknown as PrismaService,
      AGENCY,
      'CALL_BACK_LATER',
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as BadRequestException).message).toBe(
      tooManyLastOutcome('CALL_BACK_LATER'),
    );
    expect(tooManyLastOutcome('CALL_BACK_LATER')).toContain('Call back later');
  });
});

describe('backInPipeline (T-2358a)', () => {
  const at = (iso: string) => new Date(iso);

  it('is true for a submission changed after the drop', () => {
    expect(
      backInPipeline(
        at('2026-11-21T10:00:00Z'),
        undefined,
        at('2026-11-20T10:00:00Z'),
      ),
    ).toBe(true);
  });

  it('is false for a submission last changed before the drop', () => {
    expect(
      backInPipeline(
        at('2026-11-19T10:00:00Z'),
        undefined,
        at('2026-11-20T10:00:00Z'),
      ),
    ).toBe(false);
  });

  it('is false at the same instant as the drop (the drop wins a tie)', () => {
    expect(
      backInPipeline(
        at('2026-11-20T10:00:00Z'),
        at('2026-11-20T10:00:00Z'),
        null,
      ),
    ).toBe(false);
  });

  it('measures from the later of the call and the drop', () => {
    // Changed after the drop but before a newer Not interested call: still in the view.
    expect(
      backInPipeline(
        at('2026-11-21T10:00:00Z'),
        at('2026-11-22T10:00:00Z'),
        at('2026-11-20T10:00:00Z'),
      ),
    ).toBe(false);
    // Changed after a call that came before the drop, but before the drop: still in the view.
    expect(
      backInPipeline(
        at('2026-11-19T10:00:00Z'),
        at('2026-11-18T10:00:00Z'),
        at('2026-11-20T10:00:00Z'),
      ),
    ).toBe(false);
  });

  it('is true when neither a call nor a drop is known', () => {
    expect(
      backInPipeline(at('2026-11-21T10:00:00Z'), undefined, undefined),
    ).toBe(true);
  });
});

describe('backInPipelineIds (T-2358a, D-22358a)', () => {
  const C3 = '00000000-0000-4000-8000-000000000103';
  const C4 = '00000000-0000-4000-8000-000000000104';
  const C5 = '00000000-0000-4000-8000-000000000105';
  const DROP_AT = new Date('2026-11-20T10:00:00Z');
  const BEFORE = new Date('2026-11-19T10:00:00Z');
  const AFTER = new Date('2026-11-21T10:00:00Z');

  function db(
    active: { candidateId: string; _max: { updatedAt: Date | null } }[],
    drops: { candidateId: string; _max: { updatedAt: Date | null } }[] = [],
  ) {
    const groupBy = vi
      .fn()
      .mockResolvedValueOnce(active)
      .mockResolvedValueOnce(drops);
    return {
      groupBy,
      prisma: { submission: { groupBy } } as unknown as PrismaService,
    };
  }

  it("groups the caller's scoped active submissions of the view's candidates, bounded", async () => {
    const { groupBy, prisma } = db([]);
    const calls = [{ candidateId: C1, createdAt: DROP_AT }];
    await expect(backInPipelineIds(prisma, recruiter, calls)).resolves.toEqual(
      [],
    );
    expect(groupBy).toHaveBeenCalledTimes(1);
    expect(groupBy).toHaveBeenCalledWith({
      by: ['candidateId'],
      where: {
        AND: [
          recruiterRows(recruiter.id, recruiter.agencyId),
          { archivedAt: null, stage: { not: 'DROPPED' } },
          { candidate: notInterestedWhere(recruiter, [C1], []) },
        ],
      },
      _max: { updatedAt: true },
      orderBy: { candidateId: 'asc' },
      take: NOT_INTERESTED_CALL_MAX + 1,
    });
  });

  it('counts a Joined submission as active: only Dropped and archived rows are left out', () => {
    expect(ACTIVE_SUBMISSION).toEqual({
      archivedAt: null,
      stage: { not: 'DROPPED' },
    });
  });

  it("binds the Owner's reads to the agency", async () => {
    const { groupBy, prisma } = db([
      { candidateId: C1, _max: { updatedAt: AFTER } },
    ]);
    await backInPipelineIds(prisma, boss, []);
    const first = groupBy.mock.calls[0][0] as { where: { AND: unknown[] } };
    expect(first.where.AND[0]).toEqual({
      requirement: { client: { agencyId: AGENCY } },
    });
    const second = groupBy.mock.calls[1][0] as {
      where: { AND: unknown[] };
      take: number;
    };
    expect(second.where.AND).toEqual([
      { candidateId: { in: [C1] } },
      droppedSubmissionWhere(boss),
    ]);
    expect(second.take).toBe(1);
  });

  it('hides a live submission moved after the drop and keeps one untouched since before it', async () => {
    const { prisma } = db(
      [
        { candidateId: C1, _max: { updatedAt: AFTER } },
        { candidateId: C2, _max: { updatedAt: BEFORE } },
      ],
      [
        { candidateId: C1, _max: { updatedAt: DROP_AT } },
        { candidateId: C2, _max: { updatedAt: DROP_AT } },
      ],
    );
    await expect(backInPipelineIds(prisma, manager, [])).resolves.toEqual([C1]);
  });

  it('hides a candidate who joined after the drop (a Joined row is active)', async () => {
    const { prisma } = db(
      [{ candidateId: C3, _max: { updatedAt: AFTER } }],
      [{ candidateId: C3, _max: { updatedAt: DROP_AT } }],
    );
    await expect(backInPipelineIds(prisma, boss, [])).resolves.toEqual([C3]);
  });

  it('keeps a candidate dropped again: the newer drop is later than their other active row', async () => {
    const { prisma } = db(
      [{ candidateId: C4, _max: { updatedAt: AFTER } }],
      [
        {
          candidateId: C4,
          _max: { updatedAt: new Date('2026-11-22T10:00:00Z') },
        },
      ],
    );
    await expect(backInPipelineIds(prisma, boss, [])).resolves.toEqual([]);
  });

  it('hides a call-only candidate with a live submission after the call, keeps one with an older live row', async () => {
    const { prisma } = db([
      { candidateId: C1, _max: { updatedAt: AFTER } },
      { candidateId: C5, _max: { updatedAt: BEFORE } },
    ]);
    const calls = [
      { candidateId: C1, createdAt: DROP_AT },
      { candidateId: C5, createdAt: DROP_AT },
    ];
    await expect(backInPipelineIds(prisma, boss, calls)).resolves.toEqual([C1]);
  });

  it('measures a call candidate from the later of the call and a scoped drop', async () => {
    const { prisma } = db(
      [{ candidateId: C1, _max: { updatedAt: AFTER } }],
      [
        {
          candidateId: C1,
          _max: { updatedAt: new Date('2026-11-22T10:00:00Z') },
        },
      ],
    );
    await expect(
      backInPipelineIds(prisma, boss, [{ candidateId: C1, createdAt: BEFORE }]),
    ).resolves.toEqual([]);
  });

  it('skips a group with no updatedAt', async () => {
    const { prisma } = db([{ candidateId: C1, _max: { updatedAt: null } }]);
    await expect(backInPipelineIds(prisma, boss, [])).resolves.toEqual([]);
  });

  it('accepts exactly the cap', async () => {
    const active = Array.from({ length: NOT_INTERESTED_CALL_MAX }, (_, i) => ({
      candidateId: String(i),
      _max: { updatedAt: BEFORE },
    }));
    const { prisma } = db(active, []);
    await expect(backInPipelineIds(prisma, boss, [])).resolves.toHaveLength(
      NOT_INTERESTED_CALL_MAX,
    );
  });

  it('answers 400 past the cap without reading drops', async () => {
    const active = Array.from(
      { length: NOT_INTERESTED_CALL_MAX + 1 },
      (_, i) => ({ candidateId: String(i), _max: { updatedAt: AFTER } }),
    );
    const { groupBy, prisma } = db(active);
    const err = await backInPipelineIds(prisma, boss, []).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as BadRequestException).getStatus()).toBe(400);
    expect((err as BadRequestException).message).toBe(TOO_MANY_NOT_INTERESTED);
    expect(groupBy).toHaveBeenCalledTimes(1);
  });

  it('matches nothing for Accounts', async () => {
    const { groupBy, prisma } = db([]);
    await backInPipelineIds(prisma, accounts, []);
    const first = groupBy.mock.calls[0][0] as { where: { AND: unknown[] } };
    expect(first.where.AND[0]).toEqual({ id: { in: [] } });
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

  it('defaults to SAME_JOB_BLOCK_DAYS and takes another window (T-2409)', () => {
    const at = new Date('2026-11-10T10:00:00Z');
    expect(reprocessFrom(at)).toBe(reprocessFrom(at, SAME_JOB_BLOCK_DAYS));
    expect(reprocessFrom(at, REENGAGE_COOLDOWN_DAYS)).toBe('2027-02-08');
    expect(reprocessFrom(at, 0)).toBe('2026-11-10');
    expect(reprocessFrom(at, 1)).toBe('2026-11-11');
  });

  it('a window uses the India day too (T-2409)', () => {
    // 18:50 UTC on 27 Nov is 00:20 on 28 Nov in India; + 90 days is 26 Feb 2027.
    expect(
      reprocessFrom(new Date('2026-11-27T18:50:00Z'), REENGAGE_COOLDOWN_DAYS),
    ).toBe('2027-02-26');
    expect(
      reprocessFrom(new Date('2026-11-27T18:29:00Z'), REENGAGE_COOLDOWN_DAYS),
    ).toBe('2027-02-25');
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
      contactBlockedUntil: null,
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
      // The contact cool-down (90 days), not the same-job block (T-2409).
      reprocessFrom: '2027-02-13',
      contactBlockedUntil: '2027-02-13',
      job: null,
    });
  });

  it('a Not interested call reopens after the contact cool-down, on the India day (T-2409)', () => {
    // 19:00 UTC on 27 Nov is 28 Nov in India.
    const at = new Date('2026-11-27T19:00:00Z');
    const out = newestDrop(call({ createdAt: at }), []);
    expect(out?.source).toBe('CALL');
    expect(out?.reprocessFrom).toBe(reprocessFrom(at, REENGAGE_COOLDOWN_DAYS));
    expect(out?.reprocessFrom).toBe('2027-02-26');
    expect(out?.reprocessFrom).not.toBe(reprocessFrom(at));
  });

  it('a dropped submission still reopens after the same-job block (T-2409)', () => {
    const at = new Date('2026-11-27T19:00:00Z');
    const out = newestDrop(undefined, [
      drop({ stageChanges: [{ createdAt: at }] }),
    ]);
    expect(out?.source).toBe('SUBMISSION');
    expect(out?.reprocessFrom).toBe(reprocessFrom(at, SAME_JOB_BLOCK_DAYS));
    expect(out?.reprocessFrom).toBe('2026-12-28');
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
    expect(out?.contactBlockedUntil).toBeNull();
    expect(out?.reprocessFrom).toBe('2026-12-10');
  });

  it('an Interested newest call blocks nothing: the drop keeps its same-job day', () => {
    const out = newestDrop(call({ outcome: 'INTERESTED' }), [drop()]);
    expect(out?.contactBlockedUntil).toBeNull();
    expect(out?.reprocessFrom).toBe('2026-12-10');
  });

  it('submission, then a Not interested call, then the drop: the contact cool-down still holds every job (T-2405)', () => {
    // The Not interested call on 1 Nov is the newest contact; the submission is dropped after it, on 10 Nov.
    const out = newestDrop(
      call({ createdAt: new Date('2026-11-01T10:00:00Z') }),
      [drop()],
    );
    expect(out).toEqual({
      source: 'SUBMISSION',
      status: 'REJECTED',
      detail: 'Salary mismatch',
      droppedAt: '2026-11-10T10:00:00.000Z',
      // Not the same-job day 10 Dec: a new Interested contact is refused until the call + 90 days.
      reprocessFrom: '2027-01-30',
      contactBlockedUntil: '2027-01-30',
      job: {
        id: 'req-1',
        code: 7,
        title: 'Telecaller',
        clientName: 'Deepa Foods',
      },
    });
  });

  it('keeps the later same-job day when it falls after the contact cool-down (T-2405)', () => {
    // Call on 1 Nov (cool-down ends 30 Jan); the job is dropped on 15 Jan, so it reopens on 14 Feb.
    const out = newestDrop(
      call({ createdAt: new Date('2026-11-01T10:00:00Z') }),
      [
        drop({
          stageChanges: [{ createdAt: new Date('2027-01-15T10:00:00Z') }],
        }),
      ],
    );
    expect(out?.source).toBe('SUBMISSION');
    expect(out?.contactBlockedUntil).toBe('2027-01-30');
    expect(out?.reprocessFrom).toBe('2027-02-14');
  });

  it('the cool-down and the same-job day on the same India day give that day (T-2405)', () => {
    // A drop exactly 60 days after the call: call + 90 = drop + 30.
    const out = newestDrop(
      call({ createdAt: new Date('2026-11-01T10:00:00Z') }),
      [
        drop({
          stageChanges: [{ createdAt: new Date('2026-12-31T10:00:00Z') }],
        }),
      ],
    );
    expect(out?.contactBlockedUntil).toBe('2027-01-30');
    expect(out?.reprocessFrom).toBe('2027-01-30');
  });

  it('a call and a drop at the same instant: the drop is the source, with the cool-down (T-2405)', () => {
    const at = new Date('2026-11-10T10:00:00Z');
    const out = newestDrop(call({ createdAt: at }), [drop()]);
    expect(out?.source).toBe('SUBMISSION');
    expect(out?.reprocessFrom).toBe(reprocessFrom(at, REENGAGE_COOLDOWN_DAYS));
    expect(out?.contactBlockedUntil).toBe(out?.reprocessFrom);
  });

  it('a Not interested call with only skipped drops is the source (T-2405)', () => {
    const out = newestDrop(call(), [drop({ status: 'FIRST_ROUND' })]);
    expect(out?.source).toBe('CALL');
    expect(out?.contactBlockedUntil).toBe('2027-02-13');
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
