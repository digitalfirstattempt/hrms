import type { SubmissionStatus } from '@fa/shared';
import {
  COMPLETED_BY_MOVE,
  completeInterviewOnMove,
} from './interview-completed-move.js';
import { setPostInterviewStatus } from './post-interview-status.js';

vi.mock('./post-interview-status.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./post-interview-status.js')>()),
  setPostInterviewStatus: vi.fn(),
}));

const NOW = new Date('2026-12-06T06:00:00.000Z');
const PAST = new Date('2026-12-05T06:00:00.000Z');

function mock(
  over: {
    round?: object | null;
    outcome?: string | null;
    updated?: number;
  } = {},
) {
  return {
    interview: {
      findFirst: vi.fn().mockResolvedValue(over.round ?? null),
      updateMany: vi.fn().mockResolvedValue({ count: over.updated ?? 1 }),
    },
    interviewChange: { create: vi.fn().mockResolvedValue({}) },
    submission: {
      findUniqueOrThrow: vi
        .fn()
        .mockResolvedValue({ postInterviewStatus: over.outcome ?? null }),
    },
  };
}
const scheduled = (over: object = {}) => ({
  id: 'int-1',
  round: 1,
  status: 'SCHEDULED',
  scheduledAt: PAST,
  timeSet: true,
  ...over,
});
const run = (
  tx: ReturnType<typeof mock>,
  over: { status?: SubmissionStatus | null; note?: string } = {},
) =>
  completeInterviewOnMove(tx as never, {
    submissionId: 'sub-1',
    status: over.status ?? null,
    changedById: 'deepa',
    note: over.note,
    now: NOW,
  });
const outcome = (to: string, note: string) => ({
  submissionId: 'sub-1',
  to,
  changedById: 'deepa',
  note,
});

describe('completeInterviewOnMove (T-2521, D-22521)', () => {
  beforeEach(() => vi.mocked(setPostInterviewStatus).mockReset());

  it('completes the latest round that has come, logs it and sets the outcome of its round', async () => {
    const tx = mock({ round: scheduled() });
    await run(tx, { note: ' Went well. ' });
    expect(tx.interview.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { submissionId: 'sub-1', status: { not: 'CANCELLED' } },
        orderBy: [{ round: 'desc' }, { id: 'desc' }],
      }),
    );
    expect(tx.interview.updateMany).toHaveBeenCalledWith({
      where: { id: 'int-1', status: 'SCHEDULED', scheduledAt: PAST },
      data: { status: 'COMPLETED' },
    });
    expect(tx.interviewChange.create).toHaveBeenCalledWith({
      data: {
        interviewId: 'int-1',
        fromScheduledAt: PAST,
        toScheduledAt: PAST,
        fromTimeSet: true,
        toTimeSet: true,
        fromStatus: 'SCHEDULED',
        toStatus: 'COMPLETED',
        changedById: 'deepa',
        note: 'Went well.',
      },
    });
    expect(setPostInterviewStatus).toHaveBeenCalledExactlyOnceWith(
      tx,
      outcome('FIRST_ROUND_DONE', 'Round 1: 1st round done. Went well.'),
    );
  });

  it('counts a round that starts at this moment as come, and says who closed it when no note is typed', async () => {
    const tx = mock({ round: scheduled({ round: 2, scheduledAt: NOW }) });
    await run(tx);
    expect(tx.interviewChange.create.mock.calls[0]?.[0].data.note).toBe(
      COMPLETED_BY_MOVE,
    );
    expect(setPostInterviewStatus).toHaveBeenCalledWith(
      tx,
      outcome('SECOND_ROUND_DONE', 'Round 2: 2nd round done.'),
    );
  });

  it('replaces an earlier outcome when a later round closes', async () => {
    const tx = mock({
      round: scheduled({ round: 3 }),
      outcome: 'FIRST_ROUND_DONE',
    });
    await run(tx);
    expect(setPostInterviewStatus).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ to: 'INTERVIEW_DONE' }),
    );
  });

  it.each([
    ['a round still to come', scheduled({ scheduledAt: new Date(+NOW + 1) })],
    ['a round already completed', scheduled({ status: 'COMPLETED' })],
    ['a no show', scheduled({ status: 'NO_SHOW' })],
    ['no round at all', null],
  ])(
    'leaves %s alone and sets Interview done, so the row is on Lineups',
    async (_name, round) => {
      const tx = mock({ round });
      await run(tx);
      expect(tx.interview.updateMany).not.toHaveBeenCalled();
      expect(tx.interviewChange.create).not.toHaveBeenCalled();
      expect(setPostInterviewStatus).toHaveBeenCalledExactlyOnceWith(
        tx,
        outcome('INTERVIEW_DONE', COMPLETED_BY_MOVE),
      );
    },
  );

  it('keeps an outcome already set when no round closes', async () => {
    const tx = mock({ outcome: 'HR_SELECT' });
    await run(tx, { status: 'SELECTED_HOLD' });
    expect(setPostInterviewStatus).not.toHaveBeenCalled();
  });

  it('writes no log for a round someone changed meanwhile', async () => {
    const tx = mock({ round: scheduled(), updated: 0 });
    await run(tx);
    expect(tx.interviewChange.create).not.toHaveBeenCalled();
    expect(setPostInterviewStatus).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ to: 'INTERVIEW_DONE' }),
    );
  });

  it.each([
    ['with a closed round', scheduled(), 'Round 1: Shortlisted.'],
    ['with no round', null, COMPLETED_BY_MOVE],
  ])('gives Shortlisted for the status Hold %s', async (_name, round, note) => {
    const tx = mock({ round });
    await run(tx, { status: 'SELECTED_HOLD' });
    expect(setPostInterviewStatus).toHaveBeenCalledWith(
      tx,
      outcome('SHORTLISTED', note),
    );
  });
});
