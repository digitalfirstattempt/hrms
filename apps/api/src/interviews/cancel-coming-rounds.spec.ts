import type { Prisma } from '../generated/prisma/client.js';
import { matches } from '../submissions/lineup-states-spec.js';
import {
  CANCELLED_BY_DROP,
  CANCELLED_BY_SELECTION,
  cancelComingRounds,
} from './cancel-coming-rounds.js';

const NOW = new Date('2026-12-29T06:00:00.000Z');
const at = (ms: number) => new Date(+NOW + ms);
const round = (over: object = {}) => ({
  id: 'r1',
  submissionId: 'sub-1',
  round: 1,
  status: 'SCHEDULED',
  scheduledAt: at(1),
  timeSet: true,
  ...over,
});

/** A transaction holding `rounds`, read through the `where` the helper sends; it has no way to notify anybody. */
const mock = (rounds: ReturnType<typeof round>[], updated = [1]) => ({
  interview: {
    findMany: vi.fn(async ({ where }: { where: Prisma.InterviewWhereInput }) =>
      rounds.filter((r) => matches(where, r)),
    ),
    updateMany: vi
      .fn()
      .mockImplementation(async () => ({ count: updated.shift() ?? 1 })),
  },
  interviewChange: { create: vi.fn().mockResolvedValue({}) },
});
const run = (
  tx: ReturnType<typeof mock>,
  note: string | null | undefined = null,
) =>
  cancelComingRounds(tx as never, {
    submissionId: 'sub-1',
    changedById: 'deepa',
    why: CANCELLED_BY_DROP,
    note,
    now: NOW,
  });

describe('cancelComingRounds (T-2560, D-22560)', () => {
  it('cancels every round still to come, each with its log row and the reason', async () => {
    const tx = mock([
      round(),
      round({ id: 'r2', round: 2, scheduledAt: at(9), timeSet: false }),
    ]);
    expect(await run(tx, ' Took another job. ')).toBe(2);
    expect(tx.interview.updateMany.mock.calls.map(([arg]) => arg)).toEqual([
      {
        where: { id: 'r1', status: 'SCHEDULED', scheduledAt: at(1) },
        data: { status: 'CANCELLED' },
      },
      {
        where: { id: 'r2', status: 'SCHEDULED', scheduledAt: at(9) },
        data: { status: 'CANCELLED' },
      },
    ]);
    expect(tx.interviewChange.create).toHaveBeenCalledTimes(2);
    expect(tx.interviewChange.create).toHaveBeenLastCalledWith({
      data: {
        interviewId: 'r2',
        fromScheduledAt: at(9),
        toScheduledAt: at(9),
        fromTimeSet: false,
        toTimeSet: false,
        fromStatus: 'SCHEDULED',
        toStatus: 'CANCELLED',
        changedById: 'deepa',
        note: `${CANCELLED_BY_DROP} Took another job.`,
      },
    });
  });

  it.each([undefined, null, '', '  '])(
    'says why when the reason is %j',
    async (note) => {
      const tx = mock([round()]);
      await run(tx, note);
      expect(tx.interviewChange.create.mock.calls[0]?.[0].data.note).toBe(
        CANCELLED_BY_DROP,
      );
    },
  );

  it.each([
    ['due exactly now', round({ scheduledAt: NOW })],
    // Stored at the start of its India day, so it has come all day.
    [
      'of today with no time',
      round({
        scheduledAt: new Date('2026-12-28T18:30:00.000Z'),
        timeSet: false,
      }),
    ],
    ['already Completed', round({ status: 'COMPLETED' })],
    ['already Not attended', round({ status: 'NO_SHOW' })],
    ['already Cancelled', round({ status: 'CANCELLED' })],
    ['of another submission', round({ submissionId: 'sub-2' })],
  ])('leaves a round %s alone', async (_name, row) => {
    const tx = mock([row]);
    expect(await run(tx)).toBe(0);
    expect(tx.interview.updateMany).not.toHaveBeenCalled();
    expect(tx.interviewChange.create).not.toHaveBeenCalled();
  });

  it('writes no log row for a round someone changed meanwhile, and still cancels the next', async () => {
    const tx = mock([round(), round({ id: 'r2', round: 2 })], [0, 1]);
    expect(await run(tx)).toBe(1);
    expect(tx.interviewChange.create).toHaveBeenCalledTimes(1);
    expect(tx.interviewChange.create.mock.calls[0]?.[0].data.interviewId).toBe(
      'r2',
    );
  });

  it('words a drop and a selection apart', () => {
    expect(CANCELLED_BY_DROP).toContain('dropped');
    expect(CANCELLED_BY_SELECTION).toContain('selected');
  });
});
