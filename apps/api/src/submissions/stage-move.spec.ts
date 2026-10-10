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
      data: { stage: 'SELECTED' },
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
