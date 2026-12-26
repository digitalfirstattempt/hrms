import type { Stage, SubmissionStatus } from '@fa/shared';
import {
  COMPLETED_BY_MOVE,
  NOT_ATTENDED_BY_MOVE,
  SELECTED_BY_MOVE,
  closeInterviewOnMove,
} from './interview-completed-move.js';
import {
  setPostInterviewStatus,
  takeBackOutcome,
} from './post-interview-status.js';

vi.mock('./post-interview-status.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./post-interview-status.js')>()),
  setPostInterviewStatus: vi.fn(),
  takeBackOutcome: vi.fn(),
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
  over: {
    from?: Stage;
    to?: Stage;
    status?: SubmissionStatus | null;
    note?: string;
  } = {},
) =>
  closeInterviewOnMove(tx as never, {
    submissionId: 'sub-1',
    from: over.from ?? 'INTERVIEW_SCHEDULED',
    to: over.to ?? 'INTERVIEW_COMPLETED',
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

describe('closeInterviewOnMove (T-2521, D-22521)', () => {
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
      data: { status: 'COMPLETED', result: null },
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
        result: null,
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

  describe('a move back takes the outcome back (T-2547, D-22547)', () => {
    beforeEach(() => vi.mocked(takeBackOutcome).mockReset());

    it.each<[Stage, Stage]>([
      ['SELECTED', 'SCREENING'],
      ['DROPPED', 'INTERVIEW_SCHEDULED'],
      ['JOINED', 'INTERVIEW_COMPLETED'],
    ])('from %s to %s with no round to close', async (from, to) => {
      const tx = mock({ outcome: 'SELECTED' });
      await run(tx, { from, to, note: 'Client reopened.' });
      expect(takeBackOutcome).toHaveBeenCalledExactlyOnceWith(
        tx,
        expect.objectContaining({
          submissionId: 'sub-1',
          from,
          to,
          status: null,
          changedById: 'deepa',
          note: 'Client reopened.',
        }),
      );
      expect(setPostInterviewStatus).not.toHaveBeenCalled();
    });

    it('writes only the closed round’s own outcome', async () => {
      const tx = mock({
        round: scheduled({ round: 2 }),
        outcome: 'SELECTED',
      });
      await run(tx, { from: 'SELECTED' });
      expect(setPostInterviewStatus).toHaveBeenCalledExactlyOnceWith(
        tx,
        outcome('SECOND_ROUND_DONE', 'Round 2: 2nd round done.'),
      );
      expect(takeBackOutcome).not.toHaveBeenCalled();
    });
  });

  describe('a move past the interview, or a drop (T-2536, D-22533)', () => {
    it.each<Stage>(['SELECTED', 'JOINED'])(
      'completes the due round as Selected on a move to %s, and sets that outcome',
      async (to) => {
        const tx = mock({
          round: scheduled({ round: 2 }),
          outcome: 'FIRST_ROUND_DONE',
        });
        await run(tx, { to });
        expect(tx.interview.updateMany.mock.calls[0]?.[0].data).toEqual({
          status: 'COMPLETED',
          result: 'SELECTED',
        });
        expect(tx.interviewChange.create.mock.calls[0]?.[0].data).toMatchObject(
          {
            toStatus: 'COMPLETED',
            result: 'SELECTED',
            note: SELECTED_BY_MOVE,
          },
        );
        expect(setPostInterviewStatus).toHaveBeenCalledExactlyOnceWith(
          tx,
          outcome('SELECTED', 'Round 2: Selected.'),
        );
      },
    );

    it.each([
      ['no round', null, 1],
      [
        'a round still to come',
        scheduled({ scheduledAt: new Date(+NOW + 1) }),
        1,
      ],
      ['a round already completed', scheduled({ status: 'COMPLETED' }), 1],
      ['a round someone changed meanwhile', scheduled(), 0],
    ])(
      'sets no outcome on a move to Selected with %s',
      async (_name, round, updated) => {
        const tx = mock({ round, updated });
        await run(tx, { to: 'SELECTED' });
        expect(tx.interviewChange.create).not.toHaveBeenCalled();
        expect(setPostInterviewStatus).not.toHaveBeenCalled();
      },
    );

    it('marks the due round Not attended on a drop with that status, with no outcome', async () => {
      const tx = mock({ round: scheduled() });
      await run(tx, { to: 'DROPPED', status: 'NO_SHOW' });
      expect(tx.interview.updateMany.mock.calls[0]?.[0].data).toEqual({
        status: 'NO_SHOW',
        result: null,
      });
      expect(tx.interviewChange.create.mock.calls[0]?.[0].data).toMatchObject({
        toStatus: 'NO_SHOW',
        note: NOT_ATTENDED_BY_MOVE,
      });
      expect(setPostInterviewStatus).not.toHaveBeenCalled();
    });

    it.each<[Stage, SubmissionStatus | null]>([
      ['DROPPED', 'REJECTED'],
      ['DROPPED', null],
      ['SCREENING', null],
      ['INTERVIEW_SCHEDULED', null],
    ])('leaves the round alone on a move to %s / %s', async (to, status) => {
      const tx = mock({ round: scheduled() });
      await run(tx, { to, status });
      expect(tx.interview.findFirst).not.toHaveBeenCalled();
      expect(setPostInterviewStatus).not.toHaveBeenCalled();
    });
  });
});
