import { BadRequestException, ConflictException } from '@nestjs/common';
import { isInterviewDayOnly, type InterviewMode } from '@fa/shared';
import { indiaDayStart } from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';
import { advanceStage } from '../submissions/stage-move.js';
import {
  CLIENT_FORM_SELECT,
  assertClientFormFilled,
  markClientFormFilled,
} from './client-form-check.js';

export const DROPPED =
  'This candidate is dropped, so no interview can be scheduled.';
export const roundTaken = (round: number) =>
  `Round ${round} already exists for this candidate. Reschedule it instead.`;

/** The round a new interview gets: one after the candidate's last round (1 for the first). */
export function nextRound(lastRound: number | null): number {
  return (lastRound ?? 0) + 1;
}

/**
 * An interview time from a request (T-2157, FLOW-031, D-22157a): a day `YYYY-MM-DD` is the start of that India day with
 * no time set; a date-time with an offset is that instant.
 */
export function interviewTime(value: string): { at: Date; timeSet: boolean } {
  if (isInterviewDayOnly(value)) {
    return { at: indiaDayStart(value), timeSet: false };
  }
  return { at: new Date(value), timeSet: true };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Bounds on an interview's start instant. */
export type StartBound = { gt?: Date; gte?: Date; lt?: Date; lte?: Date };

/**
 * When a round starts (T-2157, D-22157a): its `scheduledAt` when a time is set. A day-only round is
 * stored at the start of its India day but has no start time, so it counts as starting at the end
 * of that day: it is upcoming all day, and overdue for an outcome (and its feedback clock running)
 * only once the day is over.
 */
export function interviewStart(row: {
  scheduledAt: Date;
  timeSet: boolean;
}): Date {
  return row.timeSet
    ? row.scheduledAt
    : new Date(row.scheduledAt.getTime() + DAY_MS);
}

/** Interviews whose start (`interviewStart`) is inside `bound`, as a filter on `scheduledAt`. */
export function interviewStartWhere(
  bound: StartBound,
): Prisma.InterviewWhereInput {
  const back = (at: Date | undefined) => at && new Date(at.getTime() - DAY_MS);
  return {
    OR: [
      { timeSet: true, scheduledAt: bound },
      {
        timeSet: false,
        scheduledAt: {
          gt: back(bound.gt),
          gte: back(bound.gte),
          lt: back(bound.lt),
          lte: back(bound.lte),
        },
      },
    ],
  };
}

export type ScheduleRound = {
  submissionId: string;
  scheduledAt: Date;
  /** False when only the day is known (T-2157); left out = a time was given. */
  timeSet?: boolean;
  mode?: InterviewMode | null;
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
 * schedules at once would read the same last round), refuses a dropped candidate (400), a client form whose required
 * questions or candidate details are blank (409 `CLIENT_FIELDS_REQUIRED_FOR_INTERVIEW`, `assertClientFormFilled`) and a taken round (409), writes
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
    select: { stage: true, ...CLIENT_FORM_SELECT },
  });
  if (locked.stage === 'DROPPED') throw new BadRequestException(DROPPED);
  assertClientFormFilled(locked);
  await markClientFormFilled(tx, input.submissionId, locked);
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
      timeSet: input.timeSet ?? true,
      originalScheduledAt: input.scheduledAt,
      location: input.location,
      mode: input.mode,
      interviewerName: input.interviewerName,
      notes: input.notes,
      createdById: input.createdById,
      changes: {
        create: {
          fromScheduledAt: null,
          toScheduledAt: input.scheduledAt,
          toTimeSet: input.timeSet ?? true,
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
