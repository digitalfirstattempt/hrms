import { ConflictException } from '@nestjs/common';
import {
  CLIENT_CUSTOM_FIELDS_MAX,
  CLIENT_FIELDS_REQUIRED_FOR_INTERVIEW,
  DROPPED_CLIENT_FORM_MESSAGE,
  clientFieldsRequiredForInterviewSentence,
  clientFormGaps,
  missingClientFormDetails,
  moveNeedsClientForm,
  type ClientFormDetail,
  type Stage,
} from '@fa/shared';
import {
  CLIENT_CUSTOM_FIELD_ORDER,
  CLIENT_CUSTOM_FIELD_SELECT,
} from '../clients/client-custom-field-select.js';
import { STANDING_ROUND } from '../common/interview-outcome.js';
import type { Prisma } from '../generated/prisma/client.js';
import { clientFieldAnswersOf } from '../submissions/client-field-answers.js';

/** The candidate columns of the client form's own details (`CLIENT_FORM_DETAILS`, T-2540). */
export const CLIENT_FORM_CANDIDATE = {
  email: true,
  education: true,
  experienceMonths: true,
  dateOfBirth: true,
} as const satisfies Prisma.CandidateSelect;

/** What `assertClientFormFilled` reads of a submission. */
export const CLIENT_FORM_SELECT = {
  clientFieldAnswers: true,
  clientFormFilledAt: true,
  candidate: { select: CLIENT_FORM_CANDIDATE },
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
} satisfies Prisma.SubmissionSelect;

type ClientFormRow = Prisma.SubmissionGetPayload<{
  select: typeof CLIENT_FORM_SELECT;
}>;

/**
 * The 409 while the client form has gaps (`clientFormGaps`: a required question with no stored answer, or a form nobody
 * filled; T-2479, T-2519, D-22519), with the missing `fieldIds` and the candidate `details` still blank (T-2540, D-22533),
 * so the web opens the client form on them.
 */
export function clientFormRequired(
  fields: readonly { id: string; label: string; required: boolean }[],
  missing: string[],
  details: ClientFormDetail[] = [],
): ConflictException {
  return new ConflictException({
    statusCode: 409,
    message:
      clientFieldsRequiredForInterviewSentence(fields, missing, details) ?? '',
    error: 'Conflict',
    code: CLIENT_FIELDS_REQUIRED_FOR_INTERVIEW,
    fieldIds: missing,
    details,
  });
}

function gapsOf(row: ClientFormRow) {
  const fields = row.requirement.client.submissionCustomFields;
  return {
    fields,
    missing: clientFormGaps(
      fields,
      clientFieldAnswersOf(row.clientFieldAnswers),
    ),
    details: missingClientFormDetails(row.candidate),
  };
}

/**
 * Every candidate with an interview has the client form filled (T-2479, T-2519, Book1 REQUIREMENTS): the required answers,
 * at least one when every question is optional, and the candidate's own details (T-2540). 409 otherwise. Answers recorded
 * earlier in the same transaction count.
 */
export function assertClientFormFilled(row: ClientFormRow): void {
  const { fields, missing, details } = gapsOf(row);
  if (missing.length > 0 || details.length > 0) {
    throw clientFormRequired(fields, missing, details);
  }
}

/**
 * A client that asks nothing has no more to fill than the candidate's own details, so its form counts as filled now and
 * the client tracker shows the candidate with a time (T-2519).
 */
export async function markClientFormFilled(
  tx: Prisma.TransactionClient,
  submissionId: string,
  row: ClientFormRow,
): Promise<void> {
  if (
    row.requirement.client.submissionCustomFields.length > 0 ||
    row.clientFormFilledAt
  ) {
    return;
  }
  await tx.submission.update({
    where: { id: submissionId },
    data: { clientFormFilledAt: new Date() },
  });
}

type HandMove = { submissionId: string; from: Stage; to: Stage };

/**
 * The booking asks for the client form, so a move by hand that skips the booking asks for it too (T-2535, D-22533,
 * `moveNeedsClientForm`): 409 while it has gaps. For a dropped candidate, whose form cannot be filled, the 409 has no
 * code and says to move them back first. Returns the row it read, or null when the move does not need the form.
 */
export async function assertClientFormForMove(
  db: Pick<Prisma.TransactionClient, 'submission'>,
  move: HandMove,
): Promise<ClientFormRow | null> {
  const { from, to } = move;
  // Most moves need no read: the answer is no even for a candidate with neither a round nor a joining.
  if (
    !moveNeedsClientForm(from, to, { interviewRound: false, joining: false })
  ) {
    return null;
  }
  const row = await db.submission.findUniqueOrThrow({
    where: { id: move.submissionId },
    select: {
      ...CLIENT_FORM_SELECT,
      interviews: { where: STANDING_ROUND, select: { id: true }, take: 1 },
      joining: { select: { id: true } },
    },
  });
  const has = {
    interviewRound: row.interviews.length > 0,
    joining: row.joining !== null,
  };
  if (!moveNeedsClientForm(from, to, has)) return null;
  if (from === 'DROPPED') {
    const { missing, details } = gapsOf(row);
    if (missing.length > 0 || details.length > 0) {
      throw new ConflictException(DROPPED_CLIENT_FORM_MESSAGE);
    }
  } else {
    assertClientFormFilled(row);
  }
  return row;
}

/** `assertClientFormForMove` inside the move's transaction, marking the form of a client that asks nothing as filled. */
export async function takeClientFormForMove(
  tx: Prisma.TransactionClient,
  move: HandMove,
): Promise<void> {
  const row = await assertClientFormForMove(tx, move);
  if (row) await markClientFormFilled(tx, move.submissionId, row);
}
