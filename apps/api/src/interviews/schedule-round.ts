import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { advanceStage } from '../submissions/stage-move.js';

export const DROPPED =
  'This candidate is dropped, so no interview can be scheduled.';
export const roundTaken = (round: number) =>
  `Round ${round} already exists for this candidate. Reschedule it instead.`;

/** The round a new interview gets: one after the candidate's last round (1 for the first). */
export function nextRound(lastRound: number | null): number {
  return (lastRound ?? 0) + 1;
}

export type ScheduleRound = {
  submissionId: string;
  scheduledAt: Date;
  /** Left out = the next round. */
  round?: number;
  location?: string | null;
  interviewerName?: string | null;
  notes?: string | null;
  createdById: string;
};

/**
 * Books one interview round in the caller's transaction (T-305, D-037), the one write path for a new interview:
 * `POST /interviews` and a move to Proceed for interview (T-2058, D-2281) both call it. Locks the submission row (two
 * schedules at once would read the same last round), refuses a dropped candidate (400) and a taken round (409), writes
 * the interview with its first change-log row and moves the stage to Interview scheduled, forward only. The caller has
 * checked scope. Returns the interview id.
 */
export async function scheduleRound(
  tx: Prisma.TransactionClient,
  input: ScheduleRound,
): Promise<string> {
  await tx.$queryRaw`
    SELECT "id" FROM "submissions" WHERE "id" = ${input.submissionId} FOR UPDATE`;
  // A drop that committed after the caller's read is seen here.
  const locked = await tx.submission.findUniqueOrThrow({
    where: { id: input.submissionId },
    select: { stage: true },
  });
  if (locked.stage === 'DROPPED') throw new BadRequestException(DROPPED);
  const last = await tx.interview.aggregate({
    where: { submissionId: input.submissionId },
    _max: { round: true },
  });
  const round = input.round ?? nextRound(last._max.round);
  if (input.round !== undefined) {
    const taken = await tx.interview.findFirst({
      where: { submissionId: input.submissionId, round },
      select: { id: true },
    });
    if (taken) throw new ConflictException(roundTaken(round));
  }
  const created = await tx.interview.create({
    data: {
      submissionId: input.submissionId,
      round,
      scheduledAt: input.scheduledAt,
      originalScheduledAt: input.scheduledAt,
      location: input.location,
      interviewerName: input.interviewerName,
      notes: input.notes,
      createdById: input.createdById,
      changes: {
        create: {
          fromScheduledAt: null,
          toScheduledAt: input.scheduledAt,
          fromStatus: null,
          toStatus: 'SCHEDULED',
          changedById: input.createdById,
        },
      },
    },
    select: { id: true },
  });
  await advanceStage(
    tx,
    input.submissionId,
    'INTERVIEW_SCHEDULED',
    input.createdById,
    `Round ${round} scheduled`,
  );
  return created.id;
}
