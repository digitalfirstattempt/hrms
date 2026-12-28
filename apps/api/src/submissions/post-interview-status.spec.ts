import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  POST_INTERVIEW_NEEDS_APPROVAL,
  POST_INTERVIEW_NEEDS_APPROVAL_MESSAGE,
  POST_INTERVIEW_STATUSES,
  type PostInterviewStatus,
  type Role,
  type Stage,
  type SubmissionStatus,
} from '@fa/shared';
import { submissionScope, submissionWriteScope } from '../common/data-scope.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import type { FeeRevisionsService } from '../clients/fee-revisions.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { PrescreeningService } from '../prescreening/prescreening.service.js';
import { NO_SUBMISSION } from './submission-messages.js';
import {
  latestPostInterviewChanges,
  latestPostInterviewNotes,
  latestStageMoves,
  lineupDateOf,
  outcomeSetByRound,
  roundOutcomeNote,
  undoRoundOutcome,
  POST_INTERVIEW_CHANGED,
  OUTCOME_TAKEN_BACK,
  setPostInterviewStatus,
  clearNotAttendedOutcome,
  takeBackOutcome,
  typedReason,
} from './post-interview-status.js';
import { SubmissionsService } from './submissions.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const OTHER = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const SUBMISSION = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const AGENCY = '00000000-0000-4000-8000-000000000001';
const as = (role: Role) => ({ agencyId: AGENCY, id: ME, role });

/** A transaction client holding one submission with `outcome`; `updated` is what the guarded write matches. */
function txMock(outcome: string | null, updated = 1, locked = true) {
  return {
    // The row lock of `SubmissionsService.setPostInterview` (T-2484): the outcome read under FOR UPDATE.
    $queryRaw: vi
      .fn()
      .mockResolvedValue(locked ? [{ postInterviewStatus: outcome }] : []),
    submission: {
      findUniqueOrThrow: vi
        .fn()
        .mockResolvedValue({ postInterviewStatus: outcome }),
      updateMany: vi.fn().mockResolvedValue({ count: updated }),
    },
    submissionPostInterviewChange: { create: vi.fn() },
  };
}

describe('setPostInterviewStatus (T-2469, D-22469)', () => {
  it('sets the outcome guarded on the one it read, and logs from, to, who and the note', async () => {
    const tx = txMock('INTERVIEW_DONE');
    const changed = await setPostInterviewStatus(tx as never, {
      submissionId: SUBMISSION,
      to: 'HR_SELECT',
      changedById: ME,
      note: 'HR liked her',
    });
    expect(changed).toBe(true);
    expect(tx.submission.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: SUBMISSION },
      select: { postInterviewStatus: true },
    });
    expect(tx.submission.updateMany).toHaveBeenCalledWith({
      where: { id: SUBMISSION, postInterviewStatus: 'INTERVIEW_DONE' },
      data: { postInterviewStatus: 'HR_SELECT' },
    });
    expect(tx.submissionPostInterviewChange.create).toHaveBeenCalledWith({
      data: {
        submissionId: SUBMISSION,
        fromStatus: 'INTERVIEW_DONE',
        toStatus: 'HR_SELECT',
        changedById: ME,
        note: 'HR liked her',
      },
    });
  });

  it('logs a null from for the first outcome, and a null note', async () => {
    const tx = txMock(null);
    await setPostInterviewStatus(tx as never, {
      submissionId: SUBMISSION,
      to: 'FIRST_ROUND_DONE',
      changedById: ME,
      note: null,
    });
    expect(tx.submission.updateMany).toHaveBeenCalledWith({
      where: { id: SUBMISSION, postInterviewStatus: null },
      data: { postInterviewStatus: 'FIRST_ROUND_DONE' },
    });
    expect(
      tx.submissionPostInterviewChange.create.mock.calls[0]?.[0].data,
    ).toMatchObject({ fromStatus: null, note: null });
  });

  it('writes nothing and answers false when the submission already has it', async () => {
    const tx = txMock('SELECTED');
    const changed = await setPostInterviewStatus(tx as never, {
      submissionId: SUBMISSION,
      to: 'SELECTED',
      changedById: ME,
      note: null,
    });
    expect(changed).toBe(false);
    expect(tx.submission.updateMany).not.toHaveBeenCalled();
    expect(tx.submissionPostInterviewChange.create).not.toHaveBeenCalled();
  });

  it('is a 409 and logs nothing when someone changed it between the read and the write', async () => {
    const tx = txMock('SHORTLISTED', 0);
    await expect(
      setPostInterviewStatus(tx as never, {
        submissionId: SUBMISSION,
        to: 'SELECTED',
        changedById: ME,
        note: null,
      }),
    ).rejects.toThrow(new ConflictException(POST_INTERVIEW_CHANGED));
    expect(tx.submissionPostInterviewChange.create).not.toHaveBeenCalled();
  });
});

describe('the same outcome with a new reason (T-2560, D-22560)', () => {
  const again = async (
    latest: string | null | undefined,
    note: string | null,
  ) => {
    const base = txMock('SHORTLISTED');
    const tx = {
      ...base,
      submissionPostInterviewChange: {
        ...base.submissionPostInterviewChange,
        findFirst: vi
          .fn()
          .mockResolvedValue(latest === undefined ? null : { note: latest }),
      },
    };
    const changed = await setPostInterviewStatus(tx as never, {
      submissionId: SUBMISSION,
      to: 'SHORTLISTED',
      changedById: ME,
      note,
    });
    return { tx, changed };
  };

  it.each([
    [
      'round 1 gave another',
      'Round 1: Shortlisted. Budget',
      'Round 2: Shortlisted. Client on leave',
    ],
    [
      'round 1 gave none',
      'Round 1: Shortlisted.',
      'Round 2: Shortlisted. Client on leave',
    ],
    [
      'the latest row has no note',
      null,
      'Round 2: Shortlisted. Client on leave',
    ],
    [
      'there is no log row (T-2479 back-fill)',
      undefined,
      'Round 1: Shortlisted. Client on leave',
    ],
    [
      'an approved request brings one',
      'Round 1: Shortlisted. Budget',
      'Approved: Round 2: Rejected. Client on leave',
    ],
  ])('logs from = to when %s', async (_name, latest, note) => {
    const { tx, changed } = await again(latest, note);
    expect(changed).toBe(true);
    expect(tx.submissionPostInterviewChange.findFirst).toHaveBeenCalledWith({
      where: { submissionId: SUBMISSION },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { note: true },
    });
    expect(
      tx.submissionPostInterviewChange.create,
    ).toHaveBeenCalledExactlyOnceWith({
      data: {
        submissionId: SUBMISSION,
        fromStatus: 'SHORTLISTED',
        toStatus: 'SHORTLISTED',
        changedById: ME,
        note,
      },
    });
  });

  it.each([
    ['no reason', 'Round 1: Shortlisted. Budget', 'Round 2: Shortlisted.'],
    ['no note', 'Round 1: Shortlisted. Budget', null],
    [
      'the same reason',
      'Round 1: Shortlisted. Budget',
      'Round 2: Shortlisted. Budget',
    ],
    ['the reason a person typed', 'Budget', 'Round 2: Shortlisted. Budget'],
  ])('writes nothing with %s', async (_name, latest, note) => {
    const { tx, changed } = await again(latest, note);
    expect(changed).toBe(false);
    expect(tx.submission.updateMany).not.toHaveBeenCalled();
    expect(tx.submissionPostInterviewChange.create).not.toHaveBeenCalled();
  });

  it('writes nothing when there was no outcome to clear', async () => {
    const tx = txMock(null);
    expect(
      await setPostInterviewStatus(tx as never, {
        submissionId: SUBMISSION,
        to: null,
        changedById: ME,
        note: 'Undone.',
      }),
    ).toBe(false);
    expect(tx.submissionPostInterviewChange.create).not.toHaveBeenCalled();
  });

  it.each([
    ['Round 1: Shortlisted. Not good. Ok', 'Not good. Ok'],
    ['Round 12: 1st round done.', null],
    ['Approved: Round 1: Not interested', null],
    ['Approved: Round 1: Not interested. Pay', 'Pay'],
    ['HR liked her', 'HR liked her'],
    ['  ', null],
    [null, null],
  ])('typedReason of %j is %j', (note, reason) => {
    expect(typedReason(note)).toBe(reason);
  });
});

describe('latestPostInterviewNotes (T-2469)', () => {
  const db = (
    rows: { submissionId: string; note: string | null; createdAt?: Date }[],
  ) => ({
    submissionPostInterviewChange: {
      findMany: vi.fn().mockResolvedValue(rows),
    },
  });

  it('reads the latest change of each submission that has an outcome, and maps its note', async () => {
    const prisma = db([
      { submissionId: 's-1', note: 'Shared on mail' },
      { submissionId: 's-3', note: null },
    ]);
    const notes = await latestPostInterviewNotes(
      prisma as unknown as PrismaService,
      [
        { id: 's-1', postInterviewStatus: 'SHARED_WITH_CLIENT' },
        { id: 's-2', postInterviewStatus: null },
        { id: 's-3', postInterviewStatus: 'REJECTED' },
      ],
    );
    expect(prisma.submissionPostInterviewChange.findMany).toHaveBeenCalledWith({
      where: { submissionId: { in: ['s-1', 's-3'] } },
      distinct: ['submissionId'],
      orderBy: [{ submissionId: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }],
      select: { submissionId: true, note: true, createdAt: true },
    });
    expect(notes.get('s-1')).toBe('Shared on mail');
    expect(notes.get('s-3')).toBeNull();
    expect(notes.has('s-2')).toBe(false);
  });

  it.each([
    ['an empty page', []],
    ['a page with no outcome', [{ id: 's-1', postInterviewStatus: null }]],
  ] as const)('reads nothing for %s', async (_label, rows) => {
    const prisma = db([]);
    const notes = await latestPostInterviewNotes(
      prisma as unknown as PrismaService,
      [...rows],
    );
    expect(notes.size).toBe(0);
    expect(
      prisma.submissionPostInterviewChange.findMany,
    ).not.toHaveBeenCalled();
  });
});

describe('latestPostInterviewChanges (T-2496, D-22496)', () => {
  it('gives the latest change of each submission with its note and when it was made', async () => {
    const at = new Date('2026-12-12T09:30:00Z');
    const prisma = {
      submissionPostInterviewChange: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { submissionId: 's-1', note: null, createdAt: at },
          ]),
      },
    };
    const latest = await latestPostInterviewChanges(
      prisma as unknown as PrismaService,
      [
        { id: 's-1', postInterviewStatus: 'SELECTED' },
        { id: 's-2', postInterviewStatus: null },
      ],
    );
    expect(prisma.submissionPostInterviewChange.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { submissionId: { in: ['s-1'] } },
        select: { submissionId: true, note: true, createdAt: true },
      }),
    );
    expect(latest.get('s-1')).toEqual({ note: null, at });
    expect(latest.has('s-2')).toBe(false);
  });

  it('reads nothing when no row has an outcome', async () => {
    const prisma = { submissionPostInterviewChange: { findMany: vi.fn() } };
    const latest = await latestPostInterviewChanges(
      prisma as unknown as PrismaService,
      [{ id: 's-1', postInterviewStatus: null }],
    );
    expect(latest.size).toBe(0);
    expect(
      prisma.submissionPostInterviewChange.findMany,
    ).not.toHaveBeenCalled();
  });
});

describe('latestStageMoves (T-2496, D-22496)', () => {
  it('reads the latest move into each row’s current stage from another stage, one per submission', async () => {
    const at = new Date('2026-12-09T05:00:00Z');
    const prisma = {
      submissionStageChange: {
        findMany: vi
          .fn()
          .mockResolvedValue([{ submissionId: 's-1', createdAt: at }]),
      },
    };
    const moves = await latestStageMoves(prisma as unknown as PrismaService, [
      { id: 's-1', stage: 'JOINED' },
      { id: 's-2', stage: 'SELECTED' },
    ]);
    expect(prisma.submissionStageChange.findMany).toHaveBeenCalledWith({
      where: {
        OR: [
          {
            submissionId: 's-1',
            toStage: 'JOINED',
            OR: [{ fromStage: null }, { fromStage: { not: 'JOINED' } }],
          },
          {
            submissionId: 's-2',
            toStage: 'SELECTED',
            OR: [{ fromStage: null }, { fromStage: { not: 'SELECTED' } }],
          },
        ],
      },
      distinct: ['submissionId'],
      orderBy: [{ submissionId: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }],
      select: { submissionId: true, createdAt: true },
    });
    expect(moves.get('s-1')).toBe(at);
    expect(moves.has('s-2')).toBe(false);
  });

  it('reads nothing with no rows', async () => {
    const prisma = { submissionStageChange: { findMany: vi.fn() } };
    const moves = await latestStageMoves(
      prisma as unknown as PrismaService,
      [],
    );
    expect(moves.size).toBe(0);
    expect(prisma.submissionStageChange.findMany).not.toHaveBeenCalled();
  });
});

describe('lineupDateOf (T-2496, D-22496)', () => {
  const OUTCOME = new Date('2026-12-12T20:00:00Z');
  const MOVED = new Date('2026-12-09T05:00:00Z');

  it('takes the outcome change over the stage move, as an India day', () => {
    // 20:00 UTC on 12 Dec is 13 Dec in India.
    expect(lineupDateOf(OUTCOME, MOVED)).toBe('2026-12-13');
  });

  it('falls back to the stage move', () => {
    expect(lineupDateOf(undefined, MOVED)).toBe('2026-12-09');
  });

  it('is null with neither', () => {
    expect(lineupDateOf(undefined, undefined)).toBeNull();
  });

  it('counts 18:29 UTC as the same India day and 18:30 UTC as the next', () => {
    expect(lineupDateOf(new Date('2026-12-31T18:29:59Z'), undefined)).toBe(
      '2026-12-31',
    );
    expect(lineupDateOf(new Date('2026-12-31T18:30:00Z'), undefined)).toBe(
      '2027-01-01',
    );
  });
});

describe('SubmissionsService post-interview status (T-2469, D-22469)', () => {
  const row = (outcome: string | null = null) => ({
    id: SUBMISSION,
    stage: 'INTERVIEW_COMPLETED',
    status: null,
    postInterviewStatus: outcome,
    createdAt: new Date('2026-10-09T10:00:00Z'),
    candidate: {
      id: 'c',
      code: 1,
      name: 'Deepa',
      currentCompany: null,
      vendor: null,
    },
    requirement: {
      id: 'r',
      code: 3,
      title: 'Telecaller',
      client: {
        id: OTHER,
        name: 'Deepa Textiles',
        managerId: OTHER,
        manager: { id: OTHER, name: 'Deepa Manager', archivedAt: null },
        onboardingOwner: null,
        agency: { onboardingOwner: null },
        submissionCustomFields: [],
      },
    },
    owner: { id: ME, name: 'Deepa' },
    clientFieldAnswers: null,
    _count: { stageChanges: 0 },
    stageChanges: [],
    stageRequests: [],
    interviews: [] as { id: string }[],
  });

  function setup(
    outcome: string | null = null,
    found = true,
    lockedOutcome: string | null = outcome,
    locked = true,
  ) {
    const tx = txMock(lockedOutcome, 1, locked);
    const prisma = {
      submission: {
        findFirst: vi
          .fn()
          .mockResolvedValueOnce(found ? row(outcome) : null)
          .mockResolvedValue(row('HR_SELECT')),
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
      // The read back takes the latest post-interview note (T-2469).
      submissionPostInterviewChange: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { submissionId: SUBMISSION, note: 'HR round cleared' },
          ]),
      },
      $transaction: vi.fn((arg: unknown) =>
        Array.isArray(arg)
          ? Promise.all(arg)
          : (arg as (client: typeof tx) => Promise<unknown>)(tx),
      ),
    };
    const service = new SubmissionsService(
      prisma as unknown as PrismaService,
      {} as PrescreeningService,
      {} as FeeRevisionsService,
      { get: vi.fn().mockResolvedValue(30) } as never,
    );
    return { prisma, tx, service };
  }

  it.each<Role>(['BOSS', 'MANAGER', 'TL', 'RECRUITER'])(
    'lets %s set it on a submission in their write scope, without touching the stage',
    async (role) => {
      const { prisma, tx, service } = setup('INTERVIEW_DONE');
      const res = await service.setPostInterview(as(role), SUBMISSION, {
        status: 'HR_SELECT',
        note: 'HR round cleared',
      });
      expect(prisma.submission.findFirst.mock.calls[0]?.[0].where).toEqual({
        AND: [
          { id: SUBMISSION },
          submissionWriteScope(as(role)),
          LIVE_SUBMISSION,
        ],
      });
      expect(tx.submission.updateMany).toHaveBeenCalledTimes(1);
      expect(tx.submission.updateMany.mock.calls[0]?.[0].data).toEqual({
        postInterviewStatus: 'HR_SELECT',
      });
      expect(tx.submissionPostInterviewChange.create).toHaveBeenCalledWith({
        data: {
          submissionId: SUBMISSION,
          fromStatus: 'INTERVIEW_DONE',
          toStatus: 'HR_SELECT',
          changedById: ME,
          note: 'HR round cleared',
        },
      });
      expect(res.postInterviewStatus).toBe('HR_SELECT');
      expect(res.postInterviewNote).toBe('HR round cleared');
      expect(res.stage).toBe('INTERVIEW_COMPLETED');
    },
  );

  it.each(['SHORTLISTED', 'SHARED_WITH_CLIENT'] as const)(
    'sets %s with no note, logged with a null note',
    async (status) => {
      const { tx, service } = setup(null);
      await service.setPostInterview(as('TL'), SUBMISSION, { status });
      expect(
        tx.submissionPostInterviewChange.create.mock.calls[0]?.[0].data,
      ).toMatchObject({ fromStatus: null, toStatus: status, note: null });
    },
  );

  describe('Selected and Rejected are set only by the client’s Manager and the Owner (T-2479, T-2516, D-22516a)', () => {
    it.each([
      ['RECRUITER', 'SELECTED'],
      ['RECRUITER', 'REJECTED'],
      ['TL', 'SELECTED'],
      ['TL', 'REJECTED'],
      // A Manager who is not this client's.
      ['MANAGER', 'SELECTED'],
      ['MANAGER', 'REJECTED'],
    ] as const)(
      'is a 403 with its code for a %s setting %s, and writes nothing',
      async (role, status) => {
        const { prisma, tx, service } = setup('INTERVIEW_DONE');
        const error = await service
          .setPostInterview(as(role), SUBMISSION, { status })
          .catch((e: unknown) => e);
        expect(error).toBeInstanceOf(ForbiddenException);
        expect((error as ForbiddenException).getResponse()).toEqual({
          statusCode: 403,
          message: POST_INTERVIEW_NEEDS_APPROVAL_MESSAGE,
          error: 'Forbidden',
          code: POST_INTERVIEW_NEEDS_APPROVAL,
        });
        expect(prisma.$transaction).not.toHaveBeenCalled();
        expect(tx.submission.updateMany).not.toHaveBeenCalled();
      },
    );

    it.each(['SELECTED', 'REJECTED'] as const)(
      'keeps a %s outcome from a Recruiter, a Team Lead and another Manager (T-2537, D-22533)',
      async (current) => {
        for (const role of ['RECRUITER', 'TL', 'MANAGER'] as const) {
          const { tx, service } = setup(current);
          const error = await service
            .setPostInterview(as(role), SUBMISSION, { status: 'HR_SELECT' })
            .catch((e: unknown) => e);
          expect((error as ForbiddenException).getResponse()).toMatchObject({
            statusCode: 403,
            code: POST_INTERVIEW_NEEDS_APPROVAL,
          });
          expect(tx.submission.updateMany).not.toHaveBeenCalled();
        }
      },
    );

    it.each(['SELECTED', 'REJECTED'] as const)(
      'lets the Owner replace a %s outcome (T-2537)',
      async (current) => {
        const { tx, service } = setup(current);
        await service.setPostInterview(as('BOSS'), SUBMISSION, {
          status: 'HR_SELECT',
        });
        expect(tx.submission.updateMany).toHaveBeenCalledTimes(1);
      },
    );

    it('is a 403 even when the Recruiter sends the outcome it already has', async () => {
      const { service } = setup('SELECTED');
      await expect(
        service.setPostInterview(as('RECRUITER'), SUBMISSION, {
          status: 'SELECTED',
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it.each(['HR_SELECT', 'SHORTLISTED', 'SHARED_WITH_CLIENT'] as const)(
      'lets a Recruiter and a Team Lead set %s',
      async (status) => {
        for (const role of ['RECRUITER', 'TL'] as const) {
          const { tx, service } = setup('INTERVIEW_DONE');
          await service.setPostInterview(as(role), SUBMISSION, { status });
          expect(tx.submission.updateMany).toHaveBeenCalledTimes(1);
        }
      },
    );

    it.each([
      ['the client’s Manager', { ...as('MANAGER'), id: OTHER }],
      ['the Owner', as('BOSS')],
    ])('lets %s set Selected and Rejected', async (_, caller) => {
      for (const status of ['SELECTED', 'REJECTED'] as const) {
        const { tx, service } = setup('INTERVIEW_DONE');
        await service.setPostInterview(caller, SUBMISSION, { status });
        expect(tx.submission.updateMany.mock.calls[0]?.[0].data).toEqual({
          postInterviewStatus: status,
        });
      }
    });

    it('answers 404 before the role gate for a submission out of scope', async () => {
      const { service } = setup(null, false);
      await expect(
        service.setPostInterview(as('RECRUITER'), SUBMISSION, {
          status: 'SELECTED',
        }),
      ).rejects.toThrow(new NotFoundException(NO_SUBMISSION));
    });
  });

  it('is a 404 outside the write scope, and writes nothing', async () => {
    const { prisma, tx, service } = setup(null, false);
    await expect(
      service.setPostInterview(as('RECRUITER'), SUBMISSION, {
        status: 'SHORTLISTED',
      }),
    ).rejects.toThrow(new NotFoundException(NO_SUBMISSION));
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.submission.updateMany).not.toHaveBeenCalled();
  });

  it('is a 400 for the outcome it already has, read under the row lock, and writes nothing (T-2484)', async () => {
    const { tx, service } = setup('SHARED_WITH_CLIENT');
    await expect(
      service.setPostInterview(as('MANAGER'), SUBMISSION, {
        status: 'SHARED_WITH_CLIENT',
      }),
    ).rejects.toThrow(
      new BadRequestException(
        'This candidate is already at Shared with client.',
      ),
    );
    const [strings, value] = tx.$queryRaw.mock.calls[0] as [string[], string];
    const sql = strings.join('?');
    expect(sql).toContain('FROM "submissions"');
    expect(sql).toContain('"archivedAt" IS NULL');
    expect(sql).toContain('FOR UPDATE');
    expect(value).toBe(SUBMISSION);
    expect(tx.submission.updateMany).not.toHaveBeenCalled();
    expect(tx.submissionPostInterviewChange.create).not.toHaveBeenCalled();
  });

  it('is a 400 when someone set the same outcome after the scope read: the locked row decides (T-2484)', async () => {
    // The scope read saw Interview done; by the time the lock is held, another request set Shortlisted.
    const { tx, service } = setup('INTERVIEW_DONE', true, 'SHORTLISTED');
    await expect(
      service.setPostInterview(as('TL'), SUBMISSION, {
        status: 'SHORTLISTED',
      }),
    ).rejects.toThrow(
      new BadRequestException('This candidate is already at Shortlisted.'),
    );
    expect(tx.submission.updateMany).not.toHaveBeenCalled();
  });

  it('writes when the scope read saw the outcome but the locked row has moved on (T-2484)', async () => {
    const { tx, service } = setup('SHORTLISTED', true, 'INTERVIEW_DONE');
    await service.setPostInterview(as('TL'), SUBMISSION, {
      status: 'SHORTLISTED',
    });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.submission.updateMany).toHaveBeenCalledTimes(1);
  });

  it('is a 404 when the row was archived before the lock (T-2484)', async () => {
    const { tx, service } = setup('INTERVIEW_DONE', true, null, false);
    await expect(
      service.setPostInterview(as('MANAGER'), SUBMISSION, {
        status: 'SHORTLISTED',
      }),
    ).rejects.toThrow(new NotFoundException(NO_SUBMISSION));
    expect(tx.submission.updateMany).not.toHaveBeenCalled();
  });

  it('filters the list by the outcome next to the scope and the live rule', async () => {
    const { prisma, service } = setup();
    await service.list(as('TL'), {
      page: 1,
      pageSize: 20,
      postInterviewStatus: 'SELECTED',
    });
    const where = prisma.submission.findMany.mock.calls[0]?.[0].where;
    expect(where).toEqual({
      AND: [
        submissionScope(as('TL')),
        LIVE_SUBMISSION,
        { postInterviewStatus: 'SELECTED' },
      ],
    });
    expect(prisma.submission.count).toHaveBeenCalledWith({ where });
  });

  it('leaves a Rejected outcome the candidate moved past out of the Rejected filter (T-2507)', async () => {
    const { prisma, service } = setup();
    await service.list(as('TL'), {
      page: 1,
      pageSize: 20,
      postInterviewStatus: 'REJECTED',
    });
    expect(
      prisma.submission.findMany.mock.calls[0]?.[0].where.AND,
    ).toContainEqual({
      postInterviewStatus: 'REJECTED',
      stage: { notIn: ['SELECTED', 'JOINED'] },
    });
  });

  it('lists each row with its latest post-interview note, null for a row without one', async () => {
    const { prisma, service } = setup();
    prisma.submission.findMany.mockResolvedValue([
      row('HR_SELECT'),
      { ...row(null), id: 'other-sub' },
    ]);
    const page = await service.list(as('TL'), { page: 1, pageSize: 20 });
    expect(
      prisma.submissionPostInterviewChange.findMany.mock.calls[0]?.[0].where,
    ).toEqual({ submissionId: { in: [SUBMISSION] } });
    expect(page.items.map((i) => i.postInterviewNote)).toEqual([
      'HR round cleared',
      null,
    ]);
  });
});

describe('roundOutcomeNote and outcomeSetByRound (T-2509)', () => {
  it('names the round and the outcome, then the trimmed reason', () => {
    expect(roundOutcomeNote(1, 'REJECTED', ' Weak English ')).toBe(
      'Round 1: Rejected. Weak English',
    );
    for (const blank of [undefined, null, '', '  ']) {
      expect(roundOutcomeNote(3, 'INTERVIEW_DONE', blank)).toBe(
        'Round 3: Interview done.',
      );
    }
  });

  it.each([
    [1, 'REJECTED', 'Round 1: Rejected.', true],
    [1, 'REJECTED', 'Round 1: Rejected. Weak', true],
    [1, 'REJECTED', 'Approved: Round 1: Rejected. Weak', true],
    // Not interested stands for Rejected.
    [1, 'REJECTED', 'Approved: Round 1: Not interested. Pay', true],
    [1, 'SELECTED', 'Approved: Round 1: Selected', true],
    [1, 'SELECTED', 'Approved: Round 2: Selected', false],
    [1, 'REJECTED', 'Round 2: Rejected.', false],
    [1, 'REJECTED', 'Round 1: Selected.', false],
    [1, 'REJECTED', 'Approved: Round 1: Selected', false],
    [1, 'REJECTED', 'Round 1 went badly', false],
    [1, 'REJECTED', null, false],
    [1, null, 'Round 1: Rejected.', false],
  ] as const)('round %i, %s, %j: %s', (round, toStatus, note, expected) => {
    expect(outcomeSetByRound(round, { toStatus, note })).toBe(expected);
  });
});

describe('undoRoundOutcome (T-2509, D-22509)', () => {
  const run = async (state: {
    outcome: string | null;
    latest: { toStatus: string | null; note: string | null } | null;
    left?: { round: number; result: string | null } | null;
    request?: { status: string } | null;
    stageAfter?: Stage;
  }) => {
    const base = txMock(state.outcome);
    const tx = {
      ...base,
      submissionPostInterviewChange: {
        ...base.submissionPostInterviewChange,
        findFirst: vi.fn().mockResolvedValue(state.latest),
      },
      interview: { findFirst: vi.fn().mockResolvedValue(state.left ?? null) },
      stageChangeRequest: {
        findFirst: vi.fn().mockResolvedValue(state.request ?? null),
      },
    };
    await undoRoundOutcome(tx as never, {
      submissionId: SUBMISSION,
      interviewId: 'iv2',
      round: 2,
      why: 'Undone.',
      stageAfter: state.stageAfter ?? 'DROPPED',
      changedById: ME,
    });
    return tx;
  };
  const byRound2 = {
    outcome: 'SELECTED',
    latest: { toStatus: 'SELECTED', note: 'Round 2: Selected.' },
  };

  it('clears the outcome when no other round is completed', async () => {
    const tx = await run(byRound2);
    expect(tx.interview.findFirst).toHaveBeenCalledWith({
      where: {
        submissionId: SUBMISSION,
        status: 'COMPLETED',
        id: { not: 'iv2' },
      },
      orderBy: [{ round: 'desc' }, { id: 'desc' }],
      select: { round: true, result: true },
    });
    expect(
      tx.submissionPostInterviewChange.create.mock.calls[0]?.[0].data,
    ).toMatchObject({
      fromStatus: 'SELECTED',
      toStatus: null,
      note: 'Undone.',
    });
  });

  it.each([
    [null, null, 'FIRST_ROUND_DONE', 'Round 1: 1st round done. Undone.'],
    ['HOLD', null, 'SHORTLISTED', 'Round 1: Shortlisted. Undone.'],
    [
      'REJECTED',
      { status: 'APPROVED' },
      'REJECTED',
      'Round 1: Rejected. Undone.',
    ],
    // A result nobody approved never set its outcome (T-2479).
    [
      'REJECTED',
      { status: 'PENDING' },
      'FIRST_ROUND_DONE',
      'Round 1: 1st round done. Undone.',
    ],
    [
      'REJECTED',
      { status: 'CANCELLED' },
      'FIRST_ROUND_DONE',
      'Round 1: 1st round done. Undone.',
    ],
  ])(
    'restores round 1 with result %s and request %j as %s',
    async (result, request, to, note) => {
      const tx = await run({
        ...byRound2,
        left: { round: 1, result },
        request,
      });
      const { data } = tx.submissionPostInterviewChange.create.mock
        .calls[0]?.[0] as { data: { toStatus: never; note: string } };
      expect(data).toMatchObject({ toStatus: to, note });
      // Undoing round 1 next finds the outcome it now stands for.
      expect(outcomeSetByRound(1, data)).toBe(true);
    },
  );

  it.each<[string, Stage, string]>([
    ['SELECTED', 'INTERVIEW_SCHEDULED', 'FIRST_ROUND_DONE'],
    ['REJECTED', 'INTERVIEW_COMPLETED', 'FIRST_ROUND_DONE'],
    ['HOLD', 'INTERVIEW_COMPLETED', 'SHORTLISTED'],
  ])(
    'does not restore round 1 with result %s as decided at %s: %s (T-2547)',
    async (result, stageAfter, to) => {
      const tx = await run({
        outcome: 'SECOND_ROUND_DONE',
        latest: {
          toStatus: 'SECOND_ROUND_DONE',
          note: 'Round 2: 2nd round done.',
        },
        left: { round: 1, result },
        stageAfter,
      });
      expect(
        tx.submissionPostInterviewChange.create.mock.calls[0]?.[0].data
          .toStatus,
      ).toBe(to);
    },
  );

  it('shows the round left again when it stands for the same outcome (T-2560): round 2 Hold after round 1 Hold', async () => {
    const tx = await run({
      outcome: 'SHORTLISTED',
      latest: { toStatus: 'SHORTLISTED', note: 'Round 2: Shortlisted. Leave' },
      left: { round: 1, result: 'HOLD' },
    });
    expect(
      tx.submissionPostInterviewChange.create.mock.calls[0]?.[0].data,
    ).toMatchObject({
      fromStatus: 'SHORTLISTED',
      toStatus: 'SHORTLISTED',
      note: 'Round 1: Shortlisted. Undone.',
    });
  });

  const byHand = [
    { toStatus: 'HR_SELECT', note: 'Client called' },
    { toStatus: 'HR_SELECT', note: null },
    { toStatus: 'HR_SELECT', note: 'Round 1: HR select.' },
    null,
  ];

  it('keeps an outcome set by hand, by another round, or with no log while another round is completed', async () => {
    for (const latest of byHand) {
      const tx = await run({
        outcome: 'HR_SELECT',
        latest,
        left: { round: 1, result: null },
      });
      expect(tx.submission.updateMany).not.toHaveBeenCalled();
    }
  });

  it('clears it when no round is completed, whoever set it, with a log row (T-2560)', async () => {
    for (const latest of byHand) {
      const tx = await run({ outcome: 'HR_SELECT', latest });
      expect(
        tx.submissionPostInterviewChange.create.mock.calls[0]?.[0].data,
      ).toMatchObject({
        fromStatus: 'HR_SELECT',
        toStatus: null,
        note: 'Undone.',
      });
    }
    const none = await run({ outcome: null, latest: null });
    expect(none.submissionPostInterviewChange.create).not.toHaveBeenCalled();
  });

  it.each<Stage>(['SELECTED', 'JOINED'])(
    'clears nothing while the candidate stays at %s (T-2560)',
    async (stageAfter) => {
      for (const latest of [...byHand, byRound2.latest]) {
        const tx = await run({ outcome: 'SELECTED', latest, stageAfter });
        expect(tx.submission.updateMany).not.toHaveBeenCalled();
      }
    },
  );
});

describe('takeBackOutcome (T-2547, D-22547)', () => {
  const run = async (
    outcome: PostInterviewStatus | null,
    over: {
      from?: Stage;
      to?: Stage;
      status?: SubmissionStatus | null;
      note?: string | null;
      attended?: number;
      /** A round exists, Completed or not. */
      booked?: boolean;
      resultTakenBack?: boolean;
    } = {},
  ) => {
    const tx = {
      ...txMock(outcome),
      interview: {
        findFirst: vi.fn(async ({ where }: { where: { status?: string } }) =>
          where.status
            ? over.attended
              ? { round: over.attended }
              : null
            : over.booked
              ? { id: 'int-1' }
              : null,
        ),
      },
    };
    await takeBackOutcome(tx as never, {
      submissionId: SUBMISSION,
      from: over.from ?? 'SELECTED',
      to: over.to ?? 'SCREENING',
      status: over.status ?? null,
      changedById: ME,
      note: over.note,
      resultTakenBack: over.resultTakenBack,
    });
    return tx;
  };
  const written = (tx: Awaited<ReturnType<typeof run>>): unknown =>
    tx.submissionPostInterviewChange.create.mock.calls[0]?.[0].data;

  it.each([
    [1, 'FIRST_ROUND_DONE', 'Round 1: 1st round done. Reopened.'],
    [2, 'SECOND_ROUND_DONE', 'Round 2: 2nd round done. Reopened.'],
    [3, 'INTERVIEW_DONE', 'Round 3: Interview done. Reopened.'],
  ] as const)(
    'falls back to round %i, the latest attended one, with one log row',
    async (attended, toStatus, note) => {
      const tx = await run('SELECTED', { attended, note: ' Reopened. ' });
      expect(tx.interview.findFirst).toHaveBeenCalledWith({
        where: { submissionId: SUBMISSION, status: 'COMPLETED' },
        orderBy: [{ round: 'desc' }, { id: 'desc' }],
        select: { round: true },
      });
      expect(tx.submission.updateMany).toHaveBeenCalledExactlyOnceWith({
        where: { id: SUBMISSION, postInterviewStatus: 'SELECTED' },
        data: { postInterviewStatus: toStatus },
      });
      expect(tx.submissionPostInterviewChange.create).toHaveBeenCalledTimes(1);
      expect(written(tx)).toEqual({
        submissionId: SUBMISSION,
        fromStatus: 'SELECTED',
        toStatus,
        changedById: ME,
        note,
      });
      // Setting that round back later finds its own outcome.
      expect(outcomeSetByRound(attended, { toStatus, note })).toBe(true);
    },
  );

  it.each<Stage>(['SELECTED', 'JOINED', 'DROPPED'])(
    'clears it on a move back from %s with no attended round',
    async (from) => {
      for (const outcome of ['SELECTED', 'REJECTED'] as const) {
        const tx = await run(outcome, { from });
        expect(written(tx)).toMatchObject({
          fromStatus: outcome,
          toStatus: null,
          note: OUTCOME_TAKEN_BACK,
        });
      }
    },
  );

  it('keeps a row at Interview completed on Lineups, and a Hold is Shortlisted', async () => {
    const to = 'INTERVIEW_COMPLETED';
    expect(written(await run('REJECTED', { to }))).toMatchObject({
      toStatus: 'INTERVIEW_DONE',
      note: OUTCOME_TAKEN_BACK,
    });
    expect(
      written(
        await run('SELECTED', { to, status: 'SELECTED_HOLD', attended: 1 }),
      ),
    ).toMatchObject({
      toStatus: 'SHORTLISTED',
      note: `Round 1: Shortlisted. ${OUTCOME_TAKEN_BACK}`,
    });
  });

  const setByHand = POST_INTERVIEW_STATUSES.filter(
    (s) => s !== 'SELECTED' && s !== 'REJECTED',
  );

  it('reads no round when there is no outcome', async () => {
    const tx = await run(null, { booked: true });
    expect(tx.interview.findFirst).not.toHaveBeenCalled();
    expect(tx.submission.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ['a round is Completed', { attended: 1, booked: true }],
    ['no round was ever booked', {}],
    [
      'the move is to Interview completed',
      { to: 'INTERVIEW_COMPLETED' as Stage, booked: true },
    ],
    [
      'a result is taken back with another round Completed',
      {
        to: 'INTERVIEW_COMPLETED' as Stage,
        attended: 1,
        booked: true,
        resultTakenBack: true,
      },
    ],
  ])('leaves every other outcome when %s', async (_name, over) => {
    for (const outcome of setByHand) {
      const tx = await run(outcome, over);
      expect(tx.submission.updateMany).not.toHaveBeenCalled();
    }
  });

  it('clears every other outcome too when there are rounds and nobody attended (T-2560)', async () => {
    for (const outcome of setByHand) {
      const tx = await run(outcome, { booked: true, note: 'Wrong row.' });
      expect(written(tx)).toEqual({
        submissionId: SUBMISSION,
        fromStatus: outcome,
        toStatus: null,
        changedById: ME,
        note: 'Wrong row.',
      });
    }
  });

  it.each([null, 'SELECTED_HOLD'] as const)(
    'clears it at Interview completed / %s when the result is taken back and nobody attended (T-2560)',
    async (status) => {
      for (const outcome of ['SELECTED', 'HR_SELECT'] as const) {
        const tx = await run(outcome, {
          to: 'INTERVIEW_COMPLETED',
          status,
          booked: true,
          resultTakenBack: true,
        });
        expect(written(tx)).toMatchObject({
          fromStatus: outcome,
          toStatus: null,
        });
      }
    },
  );

  it.each<[Stage, Stage]>([
    ['JOINED', 'SELECTED'],
    ['SELECTED', 'DROPPED'],
    ['DROPPED', 'JOINED'],
    ['INTERVIEW_COMPLETED', 'SCREENING'],
    ['SELECTED', 'SELECTED'],
  ])('reads nothing on a move from %s to %s', async (from, to) => {
    const tx = await run('SELECTED', { from, to });
    expect(tx.submission.findUniqueOrThrow).not.toHaveBeenCalled();
    expect(tx.submission.updateMany).not.toHaveBeenCalled();
  });
});

describe('clearNotAttendedOutcome (T-2560, D-22560)', () => {
  const run = async (
    outcome: PostInterviewStatus | null,
    statuses: string[],
  ) => {
    const tx = {
      ...txMock(outcome),
      interview: {
        findMany: vi
          .fn()
          .mockResolvedValue(statuses.map((status) => ({ status }))),
      },
    };
    await clearNotAttendedOutcome(tx as never, {
      submissionId: SUBMISSION,
      changedById: ME,
      note: 'Never came.',
    });
    return tx;
  };

  it.each([
    ['SELECTED', ['NO_SHOW']],
    ['HR_SELECT', ['NO_SHOW']],
    ['SHARED_WITH_CLIENT', ['SCHEDULED', 'NO_SHOW']],
  ] as const)(
    'clears %s with the rounds %s, with a log row',
    async (outcome, statuses) => {
      const tx = await run(outcome, [...statuses]);
      expect(tx.interview.findMany).toHaveBeenCalledWith({
        where: { submissionId: SUBMISSION, status: { not: 'CANCELLED' } },
        select: { status: true },
      });
      expect(tx.submission.updateMany).toHaveBeenCalledExactlyOnceWith({
        where: { id: SUBMISSION, postInterviewStatus: outcome },
        data: { postInterviewStatus: null },
      });
      expect(
        tx.submissionPostInterviewChange.create,
      ).toHaveBeenCalledExactlyOnceWith({
        data: {
          submissionId: SUBMISSION,
          fromStatus: outcome,
          toStatus: null,
          changedById: ME,
          note: 'Never came.',
        },
      });
    },
  );

  it.each([
    ['no round that stands', 'HR_SELECT', []],
    ['another round Completed', 'SELECTED', ['NO_SHOW', 'COMPLETED']],
    ['no outcome', null, ['NO_SHOW']],
  ] as const)('writes nothing with %s', async (_name, outcome, statuses) => {
    const tx = await run(outcome, [...statuses]);
    expect(tx.submission.updateMany).not.toHaveBeenCalled();
    expect(tx.submissionPostInterviewChange.create).not.toHaveBeenCalled();
  });
});
