import type { Prisma } from '../generated/prisma/client.js';

/** Why a round still to come was cancelled by a move (T-2560, D-22560): the start of its change-log note. */
export const CANCELLED_BY_DROP =
  'Cancelled because the candidate was dropped before this interview.';
export const CANCELLED_BY_SELECTION =
  'Cancelled because the candidate was selected and this interview is no longer needed.';

/**
 * Cancels every Scheduled round of the submission still to come (T-2560, D-22560), in the caller's transaction, each with
 * its change-log row: `why`, then the reason typed with the move. A round whose day or time has come is not touched, so it
 * stays Not recorded (D-22508d). Like a Cancel by hand on Interviews it tells nobody, and reminders read Scheduled rounds
 * only. The caller has written the submission row, whose lock keeps a booking (`scheduleRound`) out. Returns how many.
 */
export async function cancelComingRounds(
  tx: Prisma.TransactionClient,
  input: {
    submissionId: string;
    changedById: string;
    why: string;
    note: string | null | undefined;
    now: Date;
  },
): Promise<number> {
  // Bounded: the rounds of one submission.
  const coming = await tx.interview.findMany({
    where: {
      submissionId: input.submissionId,
      status: 'SCHEDULED',
      scheduledAt: { gt: input.now },
    },
    orderBy: [{ round: 'asc' }, { id: 'asc' }],
    select: { id: true, scheduledAt: true, timeSet: true },
  });
  const reason = input.note?.trim();
  let cancelled = 0;
  for (const round of coming) {
    // Guarded on what was read, so a reschedule or a result landing meanwhile wins.
    const { count } = await tx.interview.updateMany({
      where: {
        id: round.id,
        status: 'SCHEDULED',
        scheduledAt: round.scheduledAt,
      },
      data: { status: 'CANCELLED' },
    });
    if (count === 0) continue;
    cancelled += 1;
    await tx.interviewChange.create({
      data: {
        interviewId: round.id,
        fromScheduledAt: round.scheduledAt,
        toScheduledAt: round.scheduledAt,
        fromTimeSet: round.timeSet,
        toTimeSet: round.timeSet,
        fromStatus: 'SCHEDULED',
        toStatus: 'CANCELLED',
        changedById: input.changedById,
        note: reason ? `${input.why} ${reason}` : input.why,
      },
    });
  }
  return cancelled;
}
