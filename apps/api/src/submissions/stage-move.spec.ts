import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import {
  CUSTOM_STAGE_GONE,
  CUSTOM_STAGE_OTHER_STAGE,
  MOVED_MEANWHILE,
  advanceStage,
  isForward,
  moveStage,
} from './stage-move.js';

const SUBMISSION = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';

function fakeTx(
  stage: string,
  count = 1,
  status: string | null = null,
  rejectionReasonId: string | null = null,
  customStageId: string | null = null,
) {
  const tx = {
    $queryRaw: vi.fn(),
    submission: {
      findUniqueOrThrow: vi
        .fn()
        .mockResolvedValue({ stage, status, rejectionReasonId, customStageId }),
      updateMany: vi.fn().mockResolvedValue({ count }),
    },
    submissionStageChange: { create: vi.fn().mockResolvedValue({}) },
    stageChangeRequest: {
      findFirst: vi.fn().mockResolvedValue(null),
      updateMany: vi.fn(),
    },
    stageRequestStatusChange: { create: vi.fn() },
    pipelineStageRule: { findMany: vi.fn().mockResolvedValue([]) },
    joining: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
  };
  return { tx, client: tx as unknown as Prisma.TransactionClient };
}

describe('isForward', () => {
  it('is true only for a later stage in the STAGES order', () => {
    expect(isForward('SCREENING', 'INTERVIEW_SCHEDULED')).toBe(true);
    expect(isForward('INTERVIEW_COMPLETED', 'INTERVIEW_SCHEDULED')).toBe(false);
    expect(isForward('SELECTED', 'SELECTED')).toBe(false);
    expect(isForward('DROPPED', 'INTERVIEW_SCHEDULED')).toBe(false);
  });
});

describe('moveStage', () => {
  it('updates guarded by the old stage and writes the log row', async () => {
    const { tx, client } = fakeTx('SCREENING');
    await moveStage(client, {
      submissionId: SUBMISSION,
      from: 'SCREENING',
      to: 'SELECTED',
      changedById: ME,
      note: 'ok',
    });
    expect(tx.submission.updateMany).toHaveBeenCalledWith({
      where: {
        id: SUBMISSION,
        stage: 'SCREENING',
        status: null,
        customStageId: null,
      },
      data: {
        stage: 'SELECTED',
        status: null,
        customStageId: null,
        rejectionReasonId: null,
      },
    });
    expect(tx.submissionStageChange.create).toHaveBeenCalledWith({
      data: {
        submissionId: SUBMISSION,
        fromStage: 'SCREENING',
        toStage: 'SELECTED',
        fromStatus: null,
        toStatus: null,
        fromCustomStageId: null,
        toCustomStageId: null,
        changedById: ME,
        note: 'ok',
      },
    });
  });

  it('answers 409 and logs nothing when the stage changed meanwhile', async () => {
    const { tx, client } = fakeTx('SCREENING', 0);
    await expect(
      moveStage(client, {
        submissionId: SUBMISSION,
        from: 'SCREENING',
        to: 'SELECTED',
        changedById: ME,
      }),
    ).rejects.toThrow(new ConflictException(MOVED_MEANWHILE));
    expect(tx.submissionStageChange.create).not.toHaveBeenCalled();
  });
});

describe('moveStage and the status within a stage (T-1904)', () => {
  it('sets the status with the move and logs the status before and after', async () => {
    const { tx, client } = fakeTx('SCREENING', 1, 'TELEPHONIC_DONE');
    await moveStage(client, {
      submissionId: SUBMISSION,
      from: 'SCREENING',
      to: 'INTERVIEW_SCHEDULED',
      status: 'FIRST_ROUND',
      changedById: ME,
    });
    expect(tx.submission.updateMany).toHaveBeenCalledWith({
      where: {
        id: SUBMISSION,
        stage: 'SCREENING',
        status: 'TELEPHONIC_DONE',
        customStageId: null,
      },
      data: {
        stage: 'INTERVIEW_SCHEDULED',
        status: 'FIRST_ROUND',
        customStageId: null,
        rejectionReasonId: null,
      },
    });
    expect(tx.submissionStageChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        fromStatus: 'TELEPHONIC_DONE',
        toStatus: 'FIRST_ROUND',
      }),
    });
  });

  it('changes only the status within the stage: keeps the drop reason, the joining days and pending requests', async () => {
    const { tx, client } = fakeTx('DROPPED', 1, 'REJECTED', 'r1');
    await moveStage(client, {
      submissionId: SUBMISSION,
      from: 'DROPPED',
      to: 'DROPPED',
      status: 'NOT_INTERESTED',
      changedById: ME,
      note: 'Changed mind',
    });
    expect(tx.submission.updateMany).toHaveBeenCalledWith({
      where: {
        id: SUBMISSION,
        stage: 'DROPPED',
        status: 'REJECTED',
        customStageId: null,
      },
      data: {
        stage: 'DROPPED',
        status: 'NOT_INTERESTED',
        customStageId: null,
        rejectionReasonId: 'r1',
      },
    });
    expect(tx.submissionStageChange.create).toHaveBeenCalledOnce();
    expect(tx.joining.updateMany).not.toHaveBeenCalled();
    expect(tx.stageChangeRequest.findFirst).not.toHaveBeenCalled();
  });

  it('clears the status on a move that names none (a system advance)', async () => {
    const { tx, client } = fakeTx('INTERVIEW_SCHEDULED', 1, 'SECOND_ROUND');
    await advanceStage(
      client,
      SUBMISSION,
      'INTERVIEW_COMPLETED',
      ME,
      'Round 2 completed',
    );
    expect(tx.submission.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: null }),
      }),
    );
  });
});

describe('moveStage and the joining status days (T-2061)', () => {
  const base = { submissionId: SUBMISSION, changedById: ME } as const;

  it('records the given drop day on a move to Dropped and keeps the active date', async () => {
    const { tx, client } = fakeTx('JOINED');
    await moveStage(client, {
      ...base,
      from: 'JOINED',
      to: 'DROPPED',
      droppedOn: '2026-11-02',
    });
    expect(tx.joining.updateMany).toHaveBeenCalledWith({
      where: { submissionId: SUBMISSION },
      data: { droppedOn: new Date('2026-11-02T00:00:00.000Z') },
    });
  });

  it('records the India day of the move when no drop day is given', async () => {
    vi.useFakeTimers();
    // 19:00 UTC is already the next day in India.
    vi.setSystemTime(new Date('2026-11-02T19:00:00.000Z'));
    try {
      const { tx, client } = fakeTx('SELECTED');
      await moveStage(client, { ...base, from: 'SELECTED', to: 'DROPPED' });
      expect(tx.joining.updateMany).toHaveBeenCalledWith({
        where: { submissionId: SUBMISSION },
        data: { droppedOn: new Date('2026-11-03T00:00:00.000Z') },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('clears both days on any other move', async () => {
    const { tx, client } = fakeTx('DROPPED');
    await moveStage(client, { ...base, from: 'DROPPED', to: 'JOINED' });
    expect(tx.joining.updateMany).toHaveBeenCalledWith({
      where: { submissionId: SUBMISSION },
      data: { droppedOn: null, activeSince: null },
    });
  });
});

describe('moveStage and a pending request (T-816)', () => {
  const move = {
    submissionId: SUBMISSION,
    from: 'SCREENING',
    to: 'INTERVIEW_COMPLETED',
    changedById: ME,
  } as const;

  it('closes a pending request asked from the old stage as out of date, with an audit row', async () => {
    const { tx, client } = fakeTx('SCREENING');
    tx.stageChangeRequest.findFirst.mockResolvedValue({
      id: 'req-1',
      submission: { requirement: { client: { agencyId: 'a1' } } },
    });
    tx.pipelineStageRule.findMany.mockResolvedValue([
      { stage: 'SCREENING', label: 'First call', allowedFrom: [] },
    ]);
    tx.stageChangeRequest.updateMany.mockResolvedValue({ count: 1 });
    await moveStage(client, move);
    expect(tx.stageChangeRequest.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          submissionId: SUBMISSION,
          status: 'PENDING',
          fromStage: { not: 'INTERVIEW_COMPLETED' },
        },
      }),
    );
    // The names in the note are the agency's own (T-2508).
    expect(tx.pipelineStageRule.findMany.mock.calls[0][0].where).toEqual({
      agencyId: 'a1',
    });
    expect(tx.stageChangeRequest.updateMany).toHaveBeenCalledWith({
      where: { id: 'req-1', status: 'PENDING' },
      data: { status: 'OUT_OF_DATE' },
    });
    expect(tx.stageRequestStatusChange.create).toHaveBeenCalledWith({
      data: {
        requestId: 'req-1',
        fromStatus: 'PENDING',
        toStatus: 'OUT_OF_DATE',
        changedById: ME,
        note: 'Candidate moved from First call to Interview completed meanwhile.',
      },
    });
  });

  it('writes nothing for a request when none is pending', async () => {
    const { tx, client } = fakeTx('SCREENING');
    await moveStage(client, move);
    expect(tx.stageChangeRequest.updateMany).not.toHaveBeenCalled();
    expect(tx.stageRequestStatusChange.create).not.toHaveBeenCalled();
  });

  it('writes no audit row when someone settled the request first', async () => {
    const { tx, client } = fakeTx('SCREENING');
    tx.stageChangeRequest.findFirst.mockResolvedValue({ id: 'req-1' });
    tx.stageChangeRequest.updateMany.mockResolvedValue({ count: 0 });
    await moveStage(client, move);
    expect(tx.stageRequestStatusChange.create).not.toHaveBeenCalled();
  });
});

describe('advanceStage', () => {
  it('moves a candidate forward', async () => {
    const { tx, client } = fakeTx('SCREENING');
    const moved = await advanceStage(
      client,
      SUBMISSION,
      'INTERVIEW_SCHEDULED',
      ME,
      'Round 1 scheduled',
    );
    expect(moved).toBe(true);
    expect(tx.submissionStageChange.create).toHaveBeenCalledOnce();
  });

  it.each(['INTERVIEW_SCHEDULED', 'SELECTED', 'JOINED', 'DROPPED'] as const)(
    'leaves a candidate at %s alone: never backward',
    async (stage) => {
      const { tx, client } = fakeTx(stage);
      const moved = await advanceStage(
        client,
        SUBMISSION,
        'INTERVIEW_SCHEDULED',
        ME,
        'x',
      );
      expect(moved).toBe(false);
      expect(tx.submission.updateMany).not.toHaveBeenCalled();
      expect(tx.submissionStageChange.create).not.toHaveBeenCalled();
    },
  );
});

describe('moveStage rejection reason (T-882)', () => {
  it('keeps the reason on a move to Dropped and clears it on any other move', async () => {
    const tx = {
      submission: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          stage: 'SCREENING',
          status: null,
          rejectionReasonId: null,
          customStageId: null,
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      submissionStageChange: { create: vi.fn() },
      stageChangeRequest: { findFirst: vi.fn().mockResolvedValue(null) },
      joining: { updateMany: vi.fn() },
    };
    const move = {
      submissionId: 's1',
      from: 'SCREENING',
      changedById: 'u1',
      rejectionReasonId: 'r1',
    } as const;
    await moveStage(tx as never, { ...move, to: 'DROPPED' });
    expect(tx.submission.updateMany).toHaveBeenLastCalledWith({
      where: {
        id: 's1',
        stage: 'SCREENING',
        status: null,
        customStageId: null,
      },
      data: {
        stage: 'DROPPED',
        status: null,
        customStageId: null,
        rejectionReasonId: 'r1',
      },
    });
    await moveStage(tx as never, { ...move, to: 'SELECTED' });
    expect(tx.submission.updateMany).toHaveBeenLastCalledWith({
      where: {
        id: 's1',
        stage: 'SCREENING',
        status: null,
        customStageId: null,
      },
      data: {
        stage: 'SELECTED',
        status: null,
        customStageId: null,
        rejectionReasonId: null,
      },
    });
  });
});

describe('moveStage and the custom stage (T-2456)', () => {
  const C1 = '7a1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d01';
  const C2 = '7a1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d02';

  it('writes the custom stage after a FOR SHARE check and logs from and to', async () => {
    const { tx, client } = fakeTx('SCREENING');
    tx.$queryRaw.mockResolvedValue([
      { kind: 'INTERVIEW_SCHEDULED', archived: false },
    ]);
    await moveStage(client, {
      submissionId: SUBMISSION,
      from: 'SCREENING',
      to: 'INTERVIEW_SCHEDULED',
      customStageId: C1,
      changedById: ME,
    });
    const sql = (tx.$queryRaw.mock.calls[0][0] as string[]).join('?');
    expect(sql).toContain('FOR SHARE');
    expect(tx.$queryRaw.mock.calls[0][1]).toBe(C1);
    expect(tx.submission.updateMany).toHaveBeenCalledWith({
      where: {
        id: SUBMISSION,
        stage: 'SCREENING',
        status: null,
        customStageId: null,
      },
      data: expect.objectContaining({
        stage: 'INTERVIEW_SCHEDULED',
        customStageId: C1,
      }),
    });
    expect(tx.submissionStageChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        fromCustomStageId: null,
        toCustomStageId: C1,
      }),
    });
  });

  it('moves between the columns of one stage: guarded on the custom stage read, no side effects', async () => {
    const { tx, client } = fakeTx('INTERVIEW_SCHEDULED', 1, null, null, C1);
    tx.$queryRaw.mockResolvedValue([
      { kind: 'INTERVIEW_SCHEDULED', archived: false },
    ]);
    await moveStage(client, {
      submissionId: SUBMISSION,
      from: 'INTERVIEW_SCHEDULED',
      to: 'INTERVIEW_SCHEDULED',
      customStageId: C2,
      changedById: ME,
    });
    expect(tx.submission.updateMany.mock.calls[0][0].where.customStageId).toBe(
      C1,
    );
    expect(tx.submissionStageChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        fromStage: 'INTERVIEW_SCHEDULED',
        toStage: 'INTERVIEW_SCHEDULED',
        fromCustomStageId: C1,
        toCustomStageId: C2,
      }),
    });
    expect(tx.joining.updateMany).not.toHaveBeenCalled();
    expect(tx.stageChangeRequest.findFirst).not.toHaveBeenCalled();
  });

  it('clears the custom stage on a move to another stage that names none', async () => {
    const { tx, client } = fakeTx('INTERVIEW_SCHEDULED', 1, null, null, C1);
    await moveStage(client, {
      submissionId: SUBMISSION,
      from: 'INTERVIEW_SCHEDULED',
      to: 'SELECTED',
      changedById: ME,
    });
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(tx.submission.updateMany.mock.calls[0][0].data.customStageId).toBe(
      null,
    );
    expect(tx.submissionStageChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        fromCustomStageId: C1,
        toCustomStageId: null,
      }),
    });
  });

  it('keeps the custom stage on a status-only change within the stage that leaves it out', async () => {
    const { tx, client } = fakeTx('DROPPED', 1, 'REJECTED', 'r1', C1);
    await moveStage(client, {
      submissionId: SUBMISSION,
      from: 'DROPPED',
      to: 'DROPPED',
      status: 'NOT_INTERESTED',
      changedById: ME,
    });
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(tx.submission.updateMany).toHaveBeenCalledWith({
      where: {
        id: SUBMISSION,
        stage: 'DROPPED',
        status: 'REJECTED',
        customStageId: C1,
      },
      data: {
        stage: 'DROPPED',
        status: 'NOT_INTERESTED',
        customStageId: C1,
        rejectionReasonId: 'r1',
      },
    });
    expect(tx.submissionStageChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        fromCustomStageId: C1,
        toCustomStageId: C1,
      }),
    });
  });

  it('moves to the base column of the same stage on an explicit null, with no custom-stage check', async () => {
    const { tx, client } = fakeTx('DROPPED', 1, 'REJECTED', 'r1', C1);
    await moveStage(client, {
      submissionId: SUBMISSION,
      from: 'DROPPED',
      to: 'DROPPED',
      status: 'REJECTED',
      customStageId: null,
      changedById: ME,
    });
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(tx.submission.updateMany.mock.calls[0][0].data.customStageId).toBe(
      null,
    );
    expect(tx.submissionStageChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        fromCustomStageId: C1,
        toCustomStageId: null,
      }),
    });
  });

  it('keeps no custom stage when the submission had none and the change leaves it out', async () => {
    const { tx, client } = fakeTx('DROPPED', 1, 'REJECTED');
    await moveStage(client, {
      submissionId: SUBMISSION,
      from: 'DROPPED',
      to: 'DROPPED',
      status: 'NO_SHOW',
      changedById: ME,
    });
    expect(tx.submission.updateMany.mock.calls[0][0].data.customStageId).toBe(
      null,
    );
  });

  it('clears it on a system advance too', async () => {
    const { tx, client } = fakeTx('INTERVIEW_SCHEDULED', 1, null, null, C1);
    await advanceStage(client, SUBMISSION, 'INTERVIEW_COMPLETED', ME, 'Done');
    expect(tx.submission.updateMany.mock.calls[0][0].data.customStageId).toBe(
      null,
    );
  });

  it.each([
    ['missing', [], CUSTOM_STAGE_GONE],
    ['archived', [{ kind: 'SELECTED', archived: true }], CUSTOM_STAGE_GONE],
    [
      'of another stage',
      [{ kind: 'SCREENING', archived: false }],
      CUSTOM_STAGE_OTHER_STAGE,
    ],
  ])(
    'is 400 and writes nothing for a custom stage %s',
    async (_, rows, msg) => {
      const { tx, client } = fakeTx('SCREENING');
      tx.$queryRaw.mockResolvedValue(rows);
      await expect(
        moveStage(client, {
          submissionId: SUBMISSION,
          from: 'SCREENING',
          to: 'SELECTED',
          customStageId: C1,
          changedById: ME,
        }),
      ).rejects.toThrow(new BadRequestException(msg));
      expect(tx.submission.updateMany).not.toHaveBeenCalled();
      expect(tx.submissionStageChange.create).not.toHaveBeenCalled();
    },
  );

  it('is 409 when the custom stage changed meanwhile', async () => {
    const { tx, client } = fakeTx('INTERVIEW_SCHEDULED', 0, null, null, C1);
    tx.$queryRaw.mockResolvedValue([
      { kind: 'INTERVIEW_SCHEDULED', archived: false },
    ]);
    await expect(
      moveStage(client, {
        submissionId: SUBMISSION,
        from: 'INTERVIEW_SCHEDULED',
        to: 'INTERVIEW_SCHEDULED',
        customStageId: C2,
        changedById: ME,
      }),
    ).rejects.toThrow(new ConflictException(MOVED_MEANWHILE));
  });
});
