import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  CLIENT_CUSTOM_FIELDS_MAX,
  CLIENT_FIELDS_REQUIRED_FOR_INTERVIEW,
  clientFieldsRequiredForInterviewSentence,
  isInterviewDayOnly,
  clientFormGaps,
  type InterviewMode,
} from '@fa/shared';
import {
  CLIENT_CUSTOM_FIELD_ORDER,
  CLIENT_CUSTOM_FIELD_SELECT,
} from '../clients/client-custom-field-select.js';
import { indiaDayStart } from '../common/date-only.js';
import { clientFieldAnswersOf } from '../submissions/client-field-answers.js';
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

/**
 * The 409 of a booking while the client form has gaps (`clientFormGaps`: a required question with no stored answer, or a
 * form nobody filled; T-2479, T-2519, D-22519), with the missing `fieldIds` so the web opens the client form on them.
 */
export function clientFormRequired(
  fields: readonly { id: string; label: string; required: boolean }[],
  missing: string[],
): ConflictException {
  return new ConflictException({
    statusCode: 409,
    message: clientFieldsRequiredForInterviewSentence(fields, missing) ?? '',
    error: 'Conflict',
    code: CLIENT_FIELDS_REQUIRED_FOR_INTERVIEW,
    fieldIds: missing,
  });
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
 * questions are unanswered (409 `CLIENT_FIELDS_REQUIRED_FOR_INTERVIEW` with `fieldIds`, T-2479) and a taken round (409), writes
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
    select: {
      stage: true,
      clientFieldAnswers: true,
      clientFormFilledAt: true,
      requirement: {
        select: {
          client: {
            select: {
              submissionCustomFields: {
                where: { archivedAt: null },
                select: CLIENT_CUSTOM_FIELD_SELECT,
                orderBy: CLIENT_CUSTOM_FIELD_ORDER,
                take: CLIENT_CUSTOM_FIELDS_MAX,
              },
            },
          },
        },
      },
    },
  });
  if (locked.stage === 'DROPPED') throw new BadRequestException(DROPPED);
  // Every candidate with a booked interview has the client form filled (T-2479, T-2519, Book1 REQUIREMENTS): the required
  // answers, and at least one when every question is optional. Answers recorded earlier in the same transaction (put forward with a round) count.
  const fields = locked.requirement.client.submissionCustomFields;
  const missing = clientFormGaps(
    fields,
    clientFieldAnswersOf(locked.clientFieldAnswers),
  );
  if (missing.length > 0) throw clientFormRequired(fields, missing);
  // A client that asks nothing has no more to fill than the candidate's own details, so its form counts as filled now
  // and the client tracker shows the candidate with a time (T-2519).
  if (fields.length === 0 && !locked.clientFormFilledAt) {
    await tx.submission.update({
      where: { id: input.submissionId },
      data: { clientFormFilledAt: new Date() },
    });
  }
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
