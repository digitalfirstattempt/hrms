import type { Stage, SubmissionStatus } from '@fa/shared';
import {
  CANCELLED_BY_SELECTION,
  cancelComingRounds,
} from '../interviews/cancel-coming-rounds.js';
import { cancelRoundRequest } from '../interviews/no-show-return.js';
import {
  COMPLETED_BY_MOVE,
  NOT_ATTENDED_BY_MOVE,
  SELECTED_BY_MOVE,
  closeInterviewOnMove,
} from './interview-completed-move.js';
import {
  clearNotAttendedOutcome,
  setPostInterviewStatus,
  takeBackOutcome,
} from './post-interview-status.js';

vi.mock('./post-interview-status.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./post-interview-status.js')>()),
  clearNotAttendedOutcome: vi.fn(),
  setPostInterviewStatus: vi.fn(),
  takeBackOutcome: vi.fn(),
}));

vi.mock('../interviews/cancel-coming-rounds.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../interviews/cancel-coming-rounds.js')
  >()),
  cancelComingRounds: vi.fn(),
}));
vi.mock('../interviews/no-show-return.js', () => ({
  cancelRoundRequest: vi.fn(),
}));

const NOW = new Date('2026-12-06T06:00:00.000Z');
const PAST = new Date('2026-12-05T06:00:00.000Z');
const SOON = new Date(+NOW + 1);

function mock(
  over: {
    round?: object | null;
    /** Every round that stands, latest first; left out = `round` alone. */
    rounds?: object[];
    outcome?: string | null;
    updated?: number;
  } = {},
) {
  return {
    interview: {
      findMany: vi
        .fn()
        .mockResolvedValue(over.rounds ?? (over.round ? [over.round] : [])),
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
    resultTakenBack?: boolean;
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
    resultTakenBack: over.resultTakenBack,
  });
const outcome = (to: string, note: string) => ({
  submissionId: 'sub-1',
  to,
  changedById: 'deepa',
  note,
});

describe('closeInterviewOnMove (T-2521, D-22521)', () => {
  beforeEach(() => {
    vi.mocked(setPostInterviewStatus).mockReset();
    vi.mocked(cancelComingRounds).mockClear();
    vi.mocked(cancelRoundRequest).mockClear();
  });

  it('completes the latest round that has come, logs it and sets the outcome of its round', async () => {
    const tx = mock({ round: scheduled() });
    await run(tx, { note: ' Went well. ' });
    expect(tx.interview.findMany).toHaveBeenCalledWith(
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
    ['a round already completed', scheduled({ status: 'COMPLETED' })],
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

  describe('a round that was Not attended, or still to come (T-2560, D-22560)', () => {
    it.each<[Stage, 'SELECTED' | null, string, string]>([
      ['INTERVIEW_COMPLETED', null, 'FIRST_ROUND_DONE', '1st round done'],
      ['SELECTED', 'SELECTED', 'SELECTED', 'Selected'],
      ['JOINED', 'SELECTED', 'SELECTED', 'Selected'],
    ])(
      'corrects the latest Not attended round to Completed on a move to %s, and cancels the drop request it raised',
      async (to, result, status, label) => {
        const tx = mock({ round: scheduled({ status: 'NO_SHOW' }) });
        await run(tx, { from: 'DROPPED', to, note: 'She did come.' });
        expect(tx.interview.updateMany).toHaveBeenCalledExactlyOnceWith({
          where: { id: 'int-1', status: 'NO_SHOW', scheduledAt: PAST },
          data: { status: 'COMPLETED', result },
        });
        expect(tx.interviewChange.create.mock.calls[0]?.[0].data).toMatchObject(
          {
            fromStatus: 'NO_SHOW',
            toStatus: 'COMPLETED',
            result,
            note: 'She did come.',
          },
        );
        expect(cancelRoundRequest).toHaveBeenCalledExactlyOnceWith(tx, {
          submissionId: 'sub-1',
          round: 1,
          raisedBy: 'NO_SHOW',
          changedById: 'deepa',
          note: 'Round 1 is no longer Not attended. She did come.',
        });
        expect(setPostInterviewStatus).toHaveBeenCalledExactlyOnceWith(
          tx,
          outcome(status, `Round 1: ${label}. She did come.`),
        );
      },
    );

    it('names no reason for the request when none is typed, and leaves it alone when someone changed the round meanwhile', async () => {
      await run(mock({ round: scheduled({ status: 'NO_SHOW' }) }));
      expect(vi.mocked(cancelRoundRequest).mock.calls[0]?.[1].note).toBe(
        'Round 1 is no longer Not attended.',
      );
      vi.mocked(cancelRoundRequest).mockClear();
      await run(mock({ round: scheduled({ status: 'NO_SHOW' }), updated: 0 }));
      expect(cancelRoundRequest).not.toHaveBeenCalled();
    });

    it.each<[Stage, 'SELECTED' | null, string]>([
      ['INTERVIEW_COMPLETED', null, 'FIRST_ROUND_DONE'],
      ['SELECTED', 'SELECTED', 'SELECTED'],
      ['JOINED', 'SELECTED', 'SELECTED'],
    ])(
      'completes a round still to come on a move to %s when none is Completed: it took place early',
      async (to, result, status) => {
        const tx = mock({ round: scheduled({ scheduledAt: SOON }) });
        await run(tx, { to });
        expect(tx.interview.updateMany).toHaveBeenCalledExactlyOnceWith({
          where: { id: 'int-1', status: 'SCHEDULED', scheduledAt: SOON },
          data: { status: 'COMPLETED', result },
        });
        expect(setPostInterviewStatus).toHaveBeenCalledWith(
          tx,
          expect.objectContaining({ to: status }),
        );
        expect(cancelRoundRequest).not.toHaveBeenCalled();
      },
    );

    const attended = scheduled({ id: 'r1', status: 'COMPLETED' });
    const coming = (round: number) =>
      scheduled({ id: `r${round}`, round, scheduledAt: SOON });

    it('leaves a round still to come alone on a move to Interview completed after a Completed one: two facts (D-22505)', async () => {
      const tx = mock({
        rounds: [coming(2), attended],
        outcome: 'FIRST_ROUND_DONE',
      });
      await run(tx);
      expect(tx.interview.updateMany).not.toHaveBeenCalled();
      expect(cancelComingRounds).not.toHaveBeenCalled();
      expect(setPostInterviewStatus).not.toHaveBeenCalled();
    });

    it.each<Stage>(['SELECTED', 'JOINED'])(
      'cancels the rounds still to come on a move to %s, after a Completed one or the one it closes',
      async (to) => {
        for (const rounds of [
          [coming(2), attended],
          [coming(2), scheduled({ id: 'r1' })],
          [coming(2), coming(1)],
        ]) {
          vi.mocked(cancelComingRounds).mockClear();
          await run(mock({ rounds }), { to, note: ' Offer made. ' });
          expect(cancelComingRounds).toHaveBeenCalledExactlyOnceWith(
            expect.anything(),
            {
              submissionId: 'sub-1',
              changedById: 'deepa',
              why: CANCELLED_BY_SELECTION,
              note: 'Offer made.',
              now: NOW,
            },
          );
        }
      },
    );

    it.each([
      [
        'the round that has come, not the later one',
        [coming(2), scheduled({ id: 'r1' })],
        'r1',
      ],
      ['the first of two still to come', [coming(3), coming(2)], 'r2'],
      [
        'the due round after a Completed one',
        [coming(3), scheduled({ id: 'r2', round: 2 }), attended],
        'r2',
      ],
      [
        'the one still to come after a Not attended one',
        [coming(2), scheduled({ id: 'r1', status: 'NO_SHOW' })],
        'r2',
      ],
      [
        'the Not attended one after a Completed one',
        [scheduled({ id: 'r2', round: 2, status: 'NO_SHOW' }), attended],
        'r2',
      ],
    ])('closes %s', async (_name, rounds, id) => {
      const tx = mock({ rounds });
      await run(tx);
      expect(tx.interview.updateMany).toHaveBeenCalledTimes(1);
      expect(tx.interview.updateMany.mock.calls[0]?.[0].where.id).toBe(id);
    });

    it.each([
      ['still to come', scheduled({ scheduledAt: SOON })],
      ['already Not attended', scheduled({ status: 'NO_SHOW' })],
    ])('leaves a round %s on a drop as Not attended', async (_name, round) => {
      const tx = mock({ round });
      await run(tx, { to: 'DROPPED', status: 'NO_SHOW' });
      expect(tx.interview.updateMany).not.toHaveBeenCalled();
      expect(cancelComingRounds).not.toHaveBeenCalled();
    });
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

    it.each<[Stage, SubmissionStatus | null]>([
      ['INTERVIEW_COMPLETED', null],
      ['INTERVIEW_COMPLETED', 'SELECTED_HOLD'],
      ['INTERVIEW_SCHEDULED', null],
    ])(
      'closes no round when an approved request takes a result back to %s / %s (T-2560)',
      async (to, status) => {
        const tx = mock({ round: scheduled({ status: 'NO_SHOW' }) });
        await run(tx, { from: 'SELECTED', to, status, resultTakenBack: true });
        expect(tx.interview.findMany).not.toHaveBeenCalled();
        expect(tx.interview.updateMany).not.toHaveBeenCalled();
        expect(takeBackOutcome).toHaveBeenCalledExactlyOnceWith(
          tx,
          expect.objectContaining({ to, status, resultTakenBack: true }),
        );
      },
    );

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

    it.each([
      [undefined, NOT_ATTENDED_BY_MOVE],
      [' Never came. ', 'Never came.'],
    ])(
      'asks for the outcome of nobody attended to be cleared on that drop, note %s (T-2560)',
      async (note, logged) => {
        vi.mocked(clearNotAttendedOutcome).mockClear();
        const tx = mock({ round: scheduled({ status: 'NO_SHOW' }) });
        await run(tx, {
          from: 'SELECTED',
          to: 'DROPPED',
          status: 'NO_SHOW',
          note,
        });
        expect(clearNotAttendedOutcome).toHaveBeenCalledExactlyOnceWith(tx, {
          submissionId: 'sub-1',
          changedById: 'deepa',
          note: logged,
        });
      },
    );

    it.each<[Stage, SubmissionStatus | null]>([
      ['DROPPED', 'REJECTED'],
      ['DROPPED', null],
      ['SCREENING', null],
      ['INTERVIEW_SCHEDULED', null],
    ])('leaves the round alone on a move to %s / %s', async (to, status) => {
      const tx = mock({ round: scheduled() });
      await run(tx, { to, status });
      expect(tx.interview.findMany).not.toHaveBeenCalled();
      expect(setPostInterviewStatus).not.toHaveBeenCalled();
    });
  });
});
