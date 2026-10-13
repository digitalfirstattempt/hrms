import type { Prisma } from '../generated/prisma/client.js';

/**
 * A live submission (T-045, D-032): the submission is not archived, and neither is its candidate
 * nor its requirement. It is the one definition of "on the board" for the pipeline, interviews,
 * joinings and the dashboard, so a count on the dashboard always matches the list behind it.
 * Compose it with `AND`, or as `{ submission: LIVE_SUBMISSION }` on a model that hangs off one.
 */
export const LIVE_SUBMISSION: Prisma.SubmissionWhereInput = {
  archivedAt: null,
  candidate: { archivedAt: null },
  requirement: { archivedAt: null },
};

/**
 * The brief of a submission that interviews, joinings and the pipeline all return: its id and
 * stage, who the candidate is and which requirement and client it is for. Spread it into a
 * bigger `select`, or use it as `submission: { select: SUBMISSION_BRIEF_SELECT }`.
 */
export const SUBMISSION_BRIEF_SELECT = {
  id: true,
  stage: true,
  candidate: {
    select: { id: true, code: true, name: true, currentCompany: true },
  },
  requirement: {
    select: {
      id: true,
      code: true,
      title: true,
      client: { select: { id: true, name: true } },
    },
  },
} satisfies Prisma.SubmissionSelect;

/** The `q` filter: candidate name, requirement title or client name contains the text. */
export function submissionSearch(q: string): Prisma.SubmissionWhereInput {
  const contains = { contains: q, mode: 'insensitive' } as const;
  return {
    OR: [
      { candidate: { name: contains } },
      { requirement: { title: contains } },
      { requirement: { client: { name: contains } } },
    ],
  };
}
