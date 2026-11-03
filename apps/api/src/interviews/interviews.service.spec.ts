import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { Role } from '@fa/shared';
import type { PaginationQuery } from '../common/pagination.query.js';
import type { ListInterviewsQuery } from './dto/list-interviews.query.js';
import { interviewScope, submissionScope } from '../common/data-scope.js';
import { LIVE_SUBMISSION, submissionSearch } from '../common/live-submission.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { NO_SUBMISSION } from '../submissions/submission-messages.js';
import {
  CHANGED_MEANWHILE,
  COMPLETED_FIRST,
  DROPPED,
  DROPPED_UPDATE,
  InterviewsService,
  nextRound,
  revivesInterview,
  roundTaken,
  stageForStatus,
  timeFilter,
} from './interviews.service.js';

describe('nextRound', () => {
  it('starts at 1 and goes one past the last round', () => {
    expect(nextRound(null)).toBe(1);
    expect(nextRound(1)).toBe(2);
    expect(nextRound(4)).toBe(5);
  });
});

describe('stageForStatus', () => {
  it('moves the stage for scheduled and completed and names the round in the note', () => {
    expect(stageForStatus('SCHEDULED', 1)).toEqual({
      stage: 'INTERVIEW_SCHEDULED',
      note: 'Round 1 scheduled',
    });
    expect(stageForStatus('COMPLETED', 3)).toEqual({
      stage: 'INTERVIEW_COMPLETED',
      note: 'Round 3 completed',
    });
  });

  it('never moves the stage for cancelled or no show', () => {
    expect(stageForStatus('CANCELLED', 2)).toBeNull();
    expect(stageForStatus('NO_SHOW', 2)).toBeNull();
  });
});

describe('revivesInterview', () => {
  it('is true for a new time, or a change to scheduled or completed', () => {
    expect(revivesInterview(true, false, 'SCHEDULED')).toBe(true);
    expect(revivesInterview(true, true, 'CANCELLED')).toBe(true);
    expect(revivesInterview(false, true, 'SCHEDULED')).toBe(true);
    expect(revivesInterview(false, true, 'COMPLETED')).toBe(true);
  });

  it('is false for cancelling, a no show, or an edit that changes neither time nor status', () => {
    expect(revivesInterview(false, true, 'CANCELLED')).toBe(false);
    expect(revivesInterview(false, true, 'NO_SHOW')).toBe(false);
    expect(revivesInterview(false, false, 'SCHEDULED')).toBe(false);
  });
});

describe('timeFilter', () => {
  // 19:00 UTC on 10 Oct is 00:30 on 11 Oct in India: UTC and India dates differ.
  const now = new Date('2026-10-10T19:00:00Z');

  it('TODAY is the India day of now, soonest first', () => {
    const { where, order } = timeFilter({ when: 'TODAY' }, now);
    expect(where?.gte?.valueOf()).toBe(
      new Date('2026-10-10T18:30:00Z').valueOf(),
    );
    expect(where?.lt?.valueOf()).toBe(
      new Date('2026-10-11T18:30:00Z').valueOf(),
    );
    expect(order).toBe('asc');
  });

  it('UPCOMING is from now, soonest first; PAST is before now, latest first', () => {
    expect(timeFilter({ when: 'UPCOMING' }, now)).toEqual({
      where: { gte: now },
      order: 'asc',
    });
    expect(timeFilter({ when: 'PAST' }, now)).toEqual({
      where: { lt: now },
      order: 'desc',
    });
  });

  it('applies from and to as whole India days, and narrows `when`', () => {
    const { where } = timeFilter(
      { when: 'UPCOMING', from: '2026-10-12', to: '2026-10-12' },
      now,
    );
    expect(where?.gte?.valueOf()).toBe(
      new Date('2026-10-11T18:30:00Z').valueOf(),
    );
    expect(where?.lt?.valueOf()).toBe(
      new Date('2026-10-12T18:30:00Z').valueOf(),
    );
  });

  it('has no time filter without when, from or to', () => {
    expect(timeFilter({}, now)).toEqual({ where: undefined, order: 'desc' });
  });
});

// ---------------------------------------------------------------------------------------------
// create and update: stage side effect, change log, guards (T-305, D-037; T-715).
// ---------------------------------------------------------------------------------------------

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const SUBMISSION = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const INTERVIEW = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const caller = (role: Role = 'MANAGER') => ({ id: ME, role });
const T0 = new Date('2026-10-20T05:00:00.000Z');
const T1 = new Date('2026-10-22T09:30:00.000Z');

type Status = 'SCHEDULED' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW';

/** An interview row as `INTERVIEW_SELECT` returns it. */
const interviewRow = (
  over: { status?: Status; scheduledAt?: Date; round?: number } = {},
) => ({
  id: INTERVIEW,
  round: over.round ?? 2,
  scheduledAt: over.scheduledAt ?? T0,
  status: over.status ?? 'SCHEDULED',
  location: null,
  interviewerName: null,
  notes: null,
  submission: { id: SUBMISSION },
  createdBy: { id: ME, name: 'Deepa' },
  createdAt: new Date('2026-10-01T05:00:00.000Z'),
});

/**
 * A Prisma mock where `$transaction` runs the callback with `tx`. `order` records the statements
 * in sequence, so the lock can be shown to come before the reads and writes it protects.
 */
function mock(
  over: {
    submission?: { id: string; stage: string } | null;
    lockedStage?: string;
    lastRound?: number | null;
    roundTaken?: boolean;
    current?: ReturnType<typeof interviewRow> | null;
    updated?: number;
  } = {},
) {
  const order: string[] = [];
  const tx = {
    $queryRaw: vi.fn().mockImplementation(async () => {
      order.push('lock');
      return [];
    }),
    submission: {
      findUniqueOrThrow: vi.fn().mockImplementation(async () => {
        order.push('read stage');
        return { stage: over.lockedStage ?? 'SCREENING' };
      }),
      updateMany: vi.fn().mockImplementation(async () => {
        order.push('move stage');
        return { count: 1 };
      }),
    },
    submissionStageChange: {
      create: vi.fn().mockImplementation(async () => {
        order.push('stage log');
        return {};
      }),
    },
    interview: {
      aggregate: vi.fn().mockImplementation(async () => {
        order.push('last round');
        return { _max: { round: over.lastRound ?? null } };
      }),
      findFirst: vi
        .fn()
        .mockResolvedValue(over.roundTaken ? { id: 'other' } : null),
      create: vi.fn().mockImplementation(async () => {
        order.push('create interview');
        return { id: INTERVIEW };
      }),
      updateMany: vi.fn().mockImplementation(async () => {
        order.push('update interview');
        return { count: over.updated ?? 1 };
      }),
    },
    interviewChange: {
      create: vi.fn().mockImplementation(async () => {
        order.push('change log');
        return {};
      }),
    },
  };
  const prisma = {
    submission: {
      findFirst: vi
        .fn()
        .mockResolvedValue(
          over.submission === undefined
            ? { id: SUBMISSION, stage: 'SCREENING' }
            : over.submission,
        ),
    },
    interview: {
      findFirst: vi
        .fn()
        .mockResolvedValue(
          over.current === undefined ? interviewRow() : over.current,
        ),
    },
    $transaction: vi
      .fn()
      .mockImplementation(async (fn: (t: typeof tx) => Promise<unknown>) =>
        fn(tx),
      ),
  };
  return { prisma, tx, order };
}

const service = (prisma: object) =>
  new InterviewsService(prisma as unknown as PrismaService);

type CreateDto = Parameters<InterviewsService['create']>[1];
type UpdateDto = Parameters<InterviewsService['update']>[2];
const createDto = (over: Partial<CreateDto> = {}) =>
  ({
    submissionId: SUBMISSION,
    scheduledAt: T0.toISOString(),
    ...over,
  }) as CreateDto;
const updateDto = (over: Partial<UpdateDto> = {}) => over as UpdateDto;

describe('InterviewsService.create', () => {
  it('is 404 for a candidate outside the scope, looked up under the caller scope and the live rule', async () => {
    const { prisma } = mock({ submission: null });
    await expect(
      service(prisma).create(caller('RECRUITER'), createDto()),
    ).rejects.toThrow(new NotFoundException(NO_SUBMISSION));
    expect(prisma.submission.findFirst.mock.calls[0]?.[0].where.AND).toEqual([
      { id: SUBMISSION },
      submissionScope(caller('RECRUITER')),
      LIVE_SUBMISSION,
    ]);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses a dropped candidate before opening a transaction', async () => {
    const { prisma } = mock({
      submission: { id: SUBMISSION, stage: 'DROPPED' },
    });
    await expect(service(prisma).create(caller(), createDto())).rejects.toThrow(
      new BadRequestException(DROPPED),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses when a drop committed after the read, seen under the lock, and writes nothing', async () => {
    const { prisma, tx } = mock({ lockedStage: 'DROPPED' });
    await expect(service(prisma).create(caller(), createDto())).rejects.toThrow(
      new BadRequestException(DROPPED),
    );
    expect(tx.interview.create).not.toHaveBeenCalled();
    expect(tx.submission.updateMany).not.toHaveBeenCalled();
  });

  it('locks the submission row first, then picks the round, writes, and moves the stage', async () => {
    const { prisma, order } = mock({ lastRound: 1 });
    await service(prisma).create(caller(), createDto());
    expect(order).toEqual([
      'lock',
      'read stage',
      'last round',
      'create interview',
      'read stage', // advanceStage reads the stage again inside the transaction
      'move stage',
      'stage log',
    ]);
  });

  it('gives the first interview round 1, and later ones one past the last round', async () => {
    const first = mock({ lastRound: null });
    await service(first.prisma).create(caller(), createDto());
    expect(first.tx.interview.create.mock.calls[0]?.[0].data.round).toBe(1);

    const later = mock({ lastRound: 4 });
    await service(later.prisma).create(caller(), createDto());
    expect(later.tx.interview.create.mock.calls[0]?.[0].data.round).toBe(5);
    // A defaulted round needs no "taken" check: the lock makes max + 1 safe.
    expect(later.tx.interview.findFirst).not.toHaveBeenCalled();
  });

  it('uses a round the caller names when it is free', async () => {
    const { prisma, tx } = mock({ lastRound: 1 });
    await service(prisma).create(caller(), createDto({ round: 3 }));
    expect(tx.interview.findFirst).toHaveBeenCalledWith({
      where: { submissionId: SUBMISSION, round: 3 },
      select: { id: true },
    });
    expect(tx.interview.create.mock.calls[0]?.[0].data.round).toBe(3);
  });

  it('is 409 for a round that already exists, and writes nothing', async () => {
    const { prisma, tx } = mock({ roundTaken: true });
    await expect(
      service(prisma).create(caller(), createDto({ round: 2 })),
    ).rejects.toThrow(new ConflictException(roundTaken(2)));
    expect(tx.interview.create).not.toHaveBeenCalled();
    expect(tx.submission.updateMany).not.toHaveBeenCalled();
  });

  it('writes the first interview_changes row in the same create, from nothing to Scheduled', async () => {
    const { prisma, tx } = mock();
    await service(prisma).create(
      caller(),
      createDto({ scheduledAt: T1.toISOString() }),
    );
    const data = tx.interview.create.mock.calls[0]?.[0].data;
    expect(data.changes).toEqual({
      create: {
        fromScheduledAt: null,
        toScheduledAt: T1,
        fromStatus: null,
        toStatus: 'SCHEDULED',
        changedById: ME,
      },
    });
    expect(data.scheduledAt).toEqual(T1);
  });

  it('sets the creator from the session, not from the body', async () => {
    const { prisma, tx } = mock();
    await service(prisma).create(caller(), {
      ...createDto(),
      createdById: 'someone-else',
    } as CreateDto);
    expect(tx.interview.create.mock.calls[0]?.[0].data.createdById).toBe(ME);
  });

  it('moves a candidate in Screening to Interview scheduled, with the round in the log note', async () => {
    const { prisma, tx } = mock({ lastRound: 1, lockedStage: 'SCREENING' });
    await service(prisma).create(caller(), createDto());
    expect(tx.submission.updateMany).toHaveBeenCalledWith({
      where: { id: SUBMISSION, stage: 'SCREENING' },
      data: { stage: 'INTERVIEW_SCHEDULED' },
    });
    expect(tx.submissionStageChange.create).toHaveBeenCalledWith({
      data: {
        submissionId: SUBMISSION,
        fromStage: 'SCREENING',
        toStage: 'INTERVIEW_SCHEDULED',
        changedById: ME,
        note: 'Round 2 scheduled',
      },
    });
  });

  it.each(['INTERVIEW_COMPLETED', 'SELECTED', 'JOINED'])(
    'leaves a candidate at %s where they are: scheduling another round never moves a stage backward',
    async (stage) => {
      const { prisma, tx } = mock({ lockedStage: stage });
      await service(prisma).create(caller(), createDto());
      expect(tx.interview.create).toHaveBeenCalledTimes(1);
      expect(tx.submission.updateMany).not.toHaveBeenCalled();
      expect(tx.submissionStageChange.create).not.toHaveBeenCalled();
    },
  );

  it('allows a time in the past (back-filling an interview that already happened)', async () => {
    const { prisma, tx } = mock();
    await service(prisma).create(
      caller(),
      createDto({ scheduledAt: '2020-01-01T05:00:00.000Z' }),
    );
    expect(tx.interview.create.mock.calls[0]?.[0].data.scheduledAt).toEqual(
      new Date('2020-01-01T05:00:00.000Z'),
    );
  });

  it('returns the interview as the caller sees it', async () => {
    const { prisma } = mock();
    const result = await service(prisma).create(caller(), createDto());
    expect(result).toMatchObject({
      id: INTERVIEW,
      round: 2,
      status: 'SCHEDULED',
      scheduledAt: T0.toISOString(),
    });
  });
});

describe('InterviewsService.update: reading', () => {
  it('is 404 outside the scope or for a dropped-off board, looked up under interviewScope', async () => {
    const { prisma } = mock({ current: null });
    await expect(
      service(prisma).update(
        caller('RECRUITER'),
        INTERVIEW,
        updateDto({ notes: 'x' }),
      ),
    ).rejects.toThrow(new NotFoundException('This interview was not found.'));
    expect(prisma.interview.findFirst.mock.calls[0]?.[0].where.AND).toEqual([
      { id: INTERVIEW },
      interviewScope(caller('RECRUITER')),
      { submission: LIVE_SUBMISSION },
    ]);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('InterviewsService.update: a new time', () => {
  it('reschedules, logs from and to, and tries to advance the stage to Interview scheduled', async () => {
    const { prisma, tx, order } = mock({ lockedStage: 'SCREENING' });
    await service(prisma).update(
      caller(),
      INTERVIEW,
      updateDto({ scheduledAt: T1.toISOString(), note: 'Candidate asked' }),
    );
    expect(tx.interview.updateMany).toHaveBeenCalledWith({
      // Guarded on the time and status that were read, so a racing change is a 409.
      where: { id: INTERVIEW, scheduledAt: T0, status: 'SCHEDULED' },
      data: expect.objectContaining({ scheduledAt: T1, status: 'SCHEDULED' }),
    });
    expect(tx.interviewChange.create).toHaveBeenCalledWith({
      data: {
        interviewId: INTERVIEW,
        fromScheduledAt: T0,
        toScheduledAt: T1,
        fromStatus: 'SCHEDULED',
        toStatus: 'SCHEDULED',
        changedById: ME,
        note: 'Candidate asked',
      },
    });
    expect(tx.submissionStageChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        toStage: 'INTERVIEW_SCHEDULED',
        note: 'Round 2 scheduled',
        changedById: ME,
      }),
    });
    // The submission row is locked before the interview is changed.
    expect(order.indexOf('lock')).toBeLessThan(
      order.indexOf('update interview'),
    );
    expect(order.indexOf('update interview')).toBeLessThan(
      order.indexOf('change log'),
    );
  });

  it('writes a null note when none is given', async () => {
    const { prisma, tx } = mock();
    await service(prisma).update(
      caller(),
      INTERVIEW,
      updateDto({ scheduledAt: T1.toISOString() }),
    );
    expect(tx.interviewChange.create.mock.calls[0]?.[0].data.note).toBeNull();
  });

  it('takes the person who changed it from the session', async () => {
    const { prisma, tx } = mock();
    await service(prisma).update(
      { id: '11111111-2222-4333-8444-555555555555', role: 'TL' },
      INTERVIEW,
      updateDto({ scheduledAt: T1.toISOString() }),
    );
    expect(tx.interviewChange.create.mock.calls[0]?.[0].data.changedById).toBe(
      '11111111-2222-4333-8444-555555555555',
    );
  });

  it('treats the same instant as no move: no log row, no lock, no stage move', async () => {
    const { prisma, tx } = mock();
    await service(prisma).update(
      caller(),
      INTERVIEW,
      updateDto({ scheduledAt: T0.toISOString(), location: 'Pune office' }),
    );
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(tx.interviewChange.create).not.toHaveBeenCalled();
    expect(tx.submission.updateMany).not.toHaveBeenCalled();
    expect(tx.interview.updateMany).toHaveBeenCalledTimes(1);
  });

  it('re-opens a cancelled interview moved to a new time as Scheduled', async () => {
    const { prisma, tx } = mock({
      current: interviewRow({ status: 'CANCELLED' }),
    });
    await service(prisma).update(
      caller(),
      INTERVIEW,
      updateDto({ scheduledAt: T1.toISOString() }),
    );
    expect(tx.interview.updateMany.mock.calls[0]?.[0].data.status).toBe(
      'SCHEDULED',
    );
    expect(tx.interviewChange.create.mock.calls[0]?.[0].data).toMatchObject({
      fromStatus: 'CANCELLED',
      toStatus: 'SCHEDULED',
    });
  });

  it('re-opens a no-show interview moved to a new time as Scheduled', async () => {
    const { prisma, tx } = mock({
      current: interviewRow({ status: 'NO_SHOW' }),
    });
    await service(prisma).update(
      caller(),
      INTERVIEW,
      updateDto({ scheduledAt: T1.toISOString() }),
    );
    expect(tx.interview.updateMany.mock.calls[0]?.[0].data.status).toBe(
      'SCHEDULED',
    );
  });

  it('refuses to move a completed interview to another time without setting it back to scheduled', async () => {
    const { prisma, tx } = mock({
      current: interviewRow({ status: 'COMPLETED' }),
    });
    await expect(
      service(prisma).update(
        caller(),
        INTERVIEW,
        updateDto({ scheduledAt: T1.toISOString() }),
      ),
    ).rejects.toThrow(new BadRequestException(COMPLETED_FIRST));
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.interview.updateMany).not.toHaveBeenCalled();
  });

  it('refuses to move a completed interview when the same request names Completed again', async () => {
    const { prisma, tx } = mock({
      current: interviewRow({ status: 'COMPLETED' }),
    });
    await expect(
      service(prisma).update(
        caller(),
        INTERVIEW,
        updateDto({ scheduledAt: T1.toISOString(), status: 'COMPLETED' }),
      ),
    ).rejects.toThrow(new BadRequestException(COMPLETED_FIRST));
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.interview.updateMany).not.toHaveBeenCalled();
    expect(tx.interviewChange.create).not.toHaveBeenCalled();
  });

  it('lets a completed interview move when the same request sets it back to scheduled', async () => {
    const { prisma, tx } = mock({
      current: interviewRow({ status: 'COMPLETED' }),
    });
    await service(prisma).update(
      caller(),
      INTERVIEW,
      updateDto({ scheduledAt: T1.toISOString(), status: 'SCHEDULED' }),
    );
    expect(tx.interview.updateMany.mock.calls[0]?.[0].data).toMatchObject({
      scheduledAt: T1,
      status: 'SCHEDULED',
    });
    expect(tx.interviewChange.create.mock.calls[0]?.[0].data).toMatchObject({
      fromStatus: 'COMPLETED',
      toStatus: 'SCHEDULED',
    });
  });
});

describe('InterviewsService.update: a new status', () => {
  it('Completed logs the change and advances the candidate to Interview completed', async () => {
    const { prisma, tx } = mock({
      lockedStage: 'INTERVIEW_SCHEDULED',
      current: interviewRow({ round: 3 }),
    });
    await service(prisma).update(
      caller(),
      INTERVIEW,
      updateDto({ status: 'COMPLETED' }),
    );
    expect(tx.interviewChange.create.mock.calls[0]?.[0].data).toMatchObject({
      fromScheduledAt: T0,
      toScheduledAt: T0,
      fromStatus: 'SCHEDULED',
      toStatus: 'COMPLETED',
    });
    expect(tx.submissionStageChange.create).toHaveBeenCalledWith({
      data: {
        submissionId: SUBMISSION,
        fromStage: 'INTERVIEW_SCHEDULED',
        toStage: 'INTERVIEW_COMPLETED',
        changedById: ME,
        note: 'Round 3 completed',
      },
    });
  });

  it.each(['CANCELLED', 'NO_SHOW'] as const)(
    '%s logs the change but leaves the stage alone, and needs no lock',
    async (status) => {
      const { prisma, tx } = mock();
      await service(prisma).update(caller(), INTERVIEW, updateDto({ status }));
      expect(tx.interviewChange.create.mock.calls[0]?.[0].data).toMatchObject({
        fromStatus: 'SCHEDULED',
        toStatus: status,
      });
      expect(tx.$queryRaw).not.toHaveBeenCalled();
      expect(tx.submission.findUniqueOrThrow).not.toHaveBeenCalled();
      expect(tx.submission.updateMany).not.toHaveBeenCalled();
    },
  );

  it('a status that did not change writes no log row and moves no stage', async () => {
    const { prisma, tx } = mock();
    await service(prisma).update(
      caller(),
      INTERVIEW,
      updateDto({ status: 'SCHEDULED', notes: 'Bring ID' }),
    );
    expect(tx.interviewChange.create).not.toHaveBeenCalled();
    expect(tx.submission.updateMany).not.toHaveBeenCalled();
    expect(tx.interview.updateMany.mock.calls[0]?.[0].data.notes).toBe(
      'Bring ID',
    );
  });

  it('setting Scheduled again on a candidate already past it does not move the stage backward', async () => {
    const { prisma, tx } = mock({
      lockedStage: 'SELECTED',
      current: interviewRow({ status: 'COMPLETED' }),
    });
    await service(prisma).update(
      caller(),
      INTERVIEW,
      updateDto({ status: 'SCHEDULED' }),
    );
    expect(tx.interviewChange.create).toHaveBeenCalledTimes(1);
    expect(tx.submission.updateMany).not.toHaveBeenCalled();
    expect(tx.submissionStageChange.create).not.toHaveBeenCalled();
  });
});

describe('InterviewsService.update: guards', () => {
  it('is 409 when the interview changed between the read and the write, and logs nothing', async () => {
    const { prisma, tx } = mock({ updated: 0 });
    await expect(
      service(prisma).update(
        caller(),
        INTERVIEW,
        updateDto({ scheduledAt: T1.toISOString() }),
      ),
    ).rejects.toThrow(new ConflictException(CHANGED_MEANWHILE));
    expect(tx.interviewChange.create).not.toHaveBeenCalled();
    expect(tx.submission.updateMany).not.toHaveBeenCalled();
    expect(tx.submissionStageChange.create).not.toHaveBeenCalled();
  });

  it('refuses a new time for a dropped candidate (seen under the lock) and changes nothing', async () => {
    const { prisma, tx } = mock({ lockedStage: 'DROPPED' });
    await expect(
      service(prisma).update(
        caller(),
        INTERVIEW,
        updateDto({ scheduledAt: T1.toISOString() }),
      ),
    ).rejects.toThrow(new BadRequestException(DROPPED_UPDATE));
    expect(tx.interview.updateMany).not.toHaveBeenCalled();
    expect(tx.interviewChange.create).not.toHaveBeenCalled();
  });

  it.each(['SCHEDULED', 'COMPLETED'] as const)(
    "refuses setting a dropped candidate's interview to %s",
    async (status) => {
      const { prisma, tx } = mock({
        lockedStage: 'DROPPED',
        current: interviewRow({ status: 'CANCELLED' }),
      });
      await expect(
        service(prisma).update(caller(), INTERVIEW, updateDto({ status })),
      ).rejects.toThrow(new BadRequestException(DROPPED_UPDATE));
      expect(tx.interview.updateMany).not.toHaveBeenCalled();
    },
  );

  it.each(['CANCELLED', 'NO_SHOW'] as const)(
    "still lets a dropped candidate's interview be set to %s",
    async (status) => {
      const { prisma, tx } = mock({ lockedStage: 'DROPPED' });
      await service(prisma).update(caller(), INTERVIEW, updateDto({ status }));
      expect(tx.interview.updateMany).toHaveBeenCalledTimes(1);
      expect(tx.interviewChange.create).toHaveBeenCalledTimes(1);
    },
  );

  it("still lets a dropped candidate's interview details be edited (no time or status change)", async () => {
    const { prisma, tx } = mock({ lockedStage: 'DROPPED' });
    await service(prisma).update(
      caller(),
      INTERVIEW,
      updateDto({ interviewerName: 'Deepa' }),
    );
    expect(tx.interview.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.interviewChange.create).not.toHaveBeenCalled();
  });
});

describe('timeFilter edges', () => {
  const now = new Date('2026-10-10T19:00:00Z');

  it('keeps `when` when a from date is earlier, and keeps the upper bound when it is later', () => {
    const upcoming = timeFilter(
      { when: 'UPCOMING', from: '2026-10-01' },
      now,
    ).where;
    expect(upcoming?.gte).toEqual(now);
    const past = timeFilter({ when: 'PAST', to: '2026-12-01' }, now).where;
    expect(past?.lt).toEqual(now);
  });

  it('narrows an open-ended TODAY window with a to date that is later than it', () => {
    const { where } = timeFilter(
      { when: 'TODAY', to: '2026-10-30' },
      now,
    );
    expect(where?.lt?.valueOf()).toBe(
      new Date('2026-10-11T18:30:00Z').valueOf(),
    );
  });

  it('applies a from date alone when there is no `when`, newest first', () => {
    const { where, order } = timeFilter({ from: '2026-10-12' }, now);
    expect(where?.gte?.valueOf()).toBe(
      new Date('2026-10-11T18:30:00Z').valueOf(),
    );
    expect(where?.lt).toBeUndefined();
    expect(order).toBe('desc');
  });
});

describe('InterviewsService.create: details and round input', () => {
  it('stores the location, interviewer, notes and creator from the session', async () => {
    const { prisma, tx } = mock({ lastRound: 1 });
    await service(prisma).create(
      caller(),
      createDto({
        location: 'Room 4',
        interviewerName: 'Deepa',
        notes: 'Bring the portfolio',
      }),
    );
    expect(tx.interview.create.mock.calls[0]?.[0].data).toMatchObject({
      submissionId: SUBMISSION,
      round: 2,
      location: 'Room 4',
      interviewerName: 'Deepa',
      notes: 'Bring the portfolio',
      createdById: ME,
    });
  });

  it('is 409 for a round the caller names that already exists, even when it is past the last one', async () => {
    const { prisma, tx } = mock({ lastRound: 1, roundTaken: true });
    await expect(
      service(prisma).create(caller(), createDto({ round: 1 })),
    ).rejects.toThrow(new ConflictException(roundTaken(1)));
    expect(tx.interview.create).not.toHaveBeenCalled();
    expect(tx.submission.updateMany).not.toHaveBeenCalled();
  });
});

describe('InterviewsService.update: partial edits', () => {
  it('keeps a scheduled interview scheduled when only the time moves', async () => {
    const { prisma, tx } = mock();
    await service(prisma).update(
      caller(),
      INTERVIEW,
      updateDto({ scheduledAt: T1.toISOString() }),
    );
    expect(tx.interview.updateMany.mock.calls[0]?.[0].data).toMatchObject({
      status: 'SCHEDULED',
    });
    expect(tx.interviewChange.create.mock.calls[0]?.[0].data).toMatchObject({
      fromStatus: 'SCHEDULED',
      toStatus: 'SCHEDULED',
    });
  });

  it('writes the note the caller gives with the change row', async () => {
    const { prisma, tx } = mock();
    await service(prisma).update(
      caller(),
      INTERVIEW,
      updateDto({ status: 'CANCELLED', note: 'Candidate asked to move' }),
    );
    expect(tx.interviewChange.create.mock.calls[0]?.[0].data).toMatchObject({
      toStatus: 'CANCELLED',
      note: 'Candidate asked to move',
    });
    expect(tx.submission.updateMany).not.toHaveBeenCalled();
  });

  it('lets a time change through when the candidate is not dropped under the lock', async () => {
    const { prisma, tx } = mock({ lockedStage: 'INTERVIEW_SCHEDULED' });
    await service(prisma).update(
      caller(),
      INTERVIEW,
      updateDto({ scheduledAt: T1.toISOString() }),
    );
    expect(tx.interview.updateMany).toHaveBeenCalledTimes(1);
  });
});

describe('InterviewsService.list', () => {
  function listPrisma() {
    return {
      $transaction: vi.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
      interview: {
        findMany: vi.fn().mockResolvedValue([
          {
            ...interviewRow(),
            scheduledAt: T0,
            createdAt: new Date('2026-10-01T05:00:00.000Z'),
          },
        ]),
        count: vi.fn().mockResolvedValue(1),
      },
    };
  }

  it('scopes to the caller and live submissions, and applies every filter', async () => {
    const prisma = listPrisma();
    const page = await service(prisma).list(caller('RECRUITER'), {
      page: 2,
      pageSize: 10,
      status: 'SCHEDULED',
      submissionId: SUBMISSION,
      q: 'Deepa',
    } as ListInterviewsQuery);
    const args = prisma.interview.findMany.mock.calls[0]?.[0];
    expect(args.where.AND).toEqual([
      interviewScope(caller('RECRUITER')),
      { submission: LIVE_SUBMISSION },
      { status: 'SCHEDULED' },
      { submissionId: SUBMISSION },
      { submission: submissionSearch('Deepa') },
    ]);
    expect(args).toMatchObject({ skip: 10, take: 10 });
    expect(page).toEqual({
      items: [
        {
          ...interviewRow(),
          scheduledAt: T0.toISOString(),
          createdAt: '2026-10-01T05:00:00.000Z',
        },
      ],
      total: 1,
      page: 2,
      pageSize: 10,
    });
  });

  it('lists upcoming interviews soonest first with a time filter', async () => {
    const prisma = listPrisma();
    await service(prisma).list(caller(), {
      page: 1,
      pageSize: 20,
      when: 'UPCOMING',
    } as ListInterviewsQuery);
    const args = prisma.interview.findMany.mock.calls[0]?.[0];
    expect(args.orderBy).toEqual([{ scheduledAt: 'asc' }, { id: 'asc' }]);
    expect(args.where.AND).toHaveLength(3);
    expect(args.where.AND[2]).toEqual({
      scheduledAt: expect.objectContaining({ gte: expect.any(Date) }),
    });
  });

  it('with no filter, only the scope and live rule apply', async () => {
    const prisma = listPrisma();
    await service(prisma).list(caller(), {
      page: 1,
      pageSize: 20,
    } as ListInterviewsQuery);
    expect(prisma.interview.findMany.mock.calls[0]?.[0].where.AND).toEqual([
      interviewScope(caller()),
      { submission: LIVE_SUBMISSION },
    ]);
  });
});

describe('InterviewsService.changes', () => {
  function changesPrisma(found: ReturnType<typeof interviewRow> | null) {
    const base = mock({ current: found });
    return {
      prisma: {
        ...base.prisma,
        $transaction: vi.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
        interviewChange: {
          findMany: vi.fn().mockResolvedValue([
            {
              id: 'c2',
              fromScheduledAt: null,
              toScheduledAt: T1,
              fromStatus: null,
              toStatus: 'SCHEDULED',
              note: null,
              changedBy: { id: ME, name: 'Deepa' },
              createdAt: new Date('2026-10-21T05:00:00.000Z'),
            },
            {
              id: 'c1',
              fromScheduledAt: T0,
              toScheduledAt: T1,
              fromStatus: 'SCHEDULED',
              toStatus: 'COMPLETED',
              note: 'Moved',
              changedBy: { id: ME, name: 'Deepa' },
              createdAt: new Date('2026-10-20T05:00:00.000Z'),
            },
          ]),
          count: vi.fn().mockResolvedValue(2),
        },
      },
    };
  }

  it('lists the change log newest first, paged, with dates as ISO strings', async () => {
    const { prisma } = changesPrisma(interviewRow());
    const page = await service(prisma).changes(
      caller(),
      INTERVIEW,
      { page: 1, pageSize: 1 } as PaginationQuery,
    );
    expect(prisma.interviewChange.findMany.mock.calls[0]?.[0]).toMatchObject({
      where: { interviewId: INTERVIEW },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: 0,
      take: 1,
    });
    expect(page.total).toBe(2);
    expect(page.items[0]).toMatchObject({
      id: 'c2',
      fromScheduledAt: null,
      toScheduledAt: T1.toISOString(),
      createdAt: '2026-10-21T05:00:00.000Z',
    });
    expect(page.items[1]).toMatchObject({
      fromScheduledAt: T0.toISOString(),
      note: 'Moved',
    });
  });

  it('is 404 for an interview outside the caller scope, and reads no log', async () => {
    const { prisma } = changesPrisma(null);
    await expect(
      service(prisma).changes(caller('RECRUITER'), INTERVIEW, {
        page: 1,
        pageSize: 20,
      } as PaginationQuery),
    ).rejects.toThrow(new NotFoundException('This interview was not found.'));
    expect(prisma.interviewChange.findMany).not.toHaveBeenCalled();
  });
});
