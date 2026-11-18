import { ConflictException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import {
  MOVED_MEANWHILE,
  advanceStage,
  isForward,
  moveStage,
} from './stage-move.js';

const SUBMISSION = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';

function fakeTx(stage: string, count = 1) {
  const tx = {
    submission: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({ stage }),
      updateMany: vi.fn().mockResolvedValue({ count }),
    },
    submissionStageChange: { create: vi.fn().mockResolvedValue({}) },
    stageChangeRequest: {
      findFirst: vi.fn().mockResolvedValue(null),
      updateMany: vi.fn(),
    },
    stageRequestStatusChange: { create: vi.fn() },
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
      where: { id: SUBMISSION, stage: 'SCREENING' },
      data: { stage: 'SELECTED', rejectionReasonId: null },
    });
    expect(tx.submissionStageChange.create).toHaveBeenCalledWith({
      data: {
        submissionId: SUBMISSION,
        fromStage: 'SCREENING',
        toStage: 'SELECTED',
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
    tx.stageChangeRequest.findFirst.mockResolvedValue({ id: 'req-1' });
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
        note: 'Candidate moved from Screening to Interview completed meanwhile.',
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
      submission: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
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
      where: { id: 's1', stage: 'SCREENING' },
      data: { stage: 'DROPPED', rejectionReasonId: 'r1' },
    });
    await moveStage(tx as never, { ...move, to: 'SELECTED' });
    expect(tx.submission.updateMany).toHaveBeenLastCalledWith({
      where: { id: 's1', stage: 'SCREENING' },
      data: { stage: 'SELECTED', rejectionReasonId: null },
    });
  });
});
