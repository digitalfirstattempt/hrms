import { LIVE_SUBMISSION } from '../common/live-submission.js';
import type { Prisma } from '../generated/prisma/client.js';

/** The open replacement case a placement may be the answer to (T-2525, D-22523 line 3). */
export type OpenReplacementCase = {
  /** The dropped candidate of the case with the nearest deadline. */
  originalCandidateName: string;
  /** How many more open cases of the client it could answer. */
  moreCount: number;
};

/** A placement of the billable page, as linking a case reads it (`ReplacementCasesService.link`). */
export type MaybeReplacement = {
  joiningId: string;
  candidateId: string;
  clientId: string;
};

/** The most open cases one page reads; past it the furthest deadlines give no warning. */
export const OPEN_CASES_CAP = 500;

/**
 * The open replacement case each joined placement could be linked to, by joining id (T-2525): a warning on the billable
 * list, never a block. The rule is the one `ReplacementCasesService.link` accepts: a joining at Joined (the caller
 * passes only those), at the case's client, of another candidate than the dropped one, that replaces nobody yet. A case
 * linked or cancelled is not open, so it gives no warning, and a linked joining has `findReplacementBilling` instead.
 * One read for the whole page; the caller passes placements it read under its own scope.
 */
export async function findOpenReplacementCases(
  db: Pick<Prisma.TransactionClient, 'replacementCase'>,
  placements: MaybeReplacement[],
): Promise<Map<string, OpenReplacementCase>> {
  if (placements.length === 0) return new Map();
  const joiningIds = placements.map((p) => p.joiningId);
  const clientIds = [...new Set(placements.map((p) => p.clientId))];
  const cases = await db.replacementCase.findMany({
    where: {
      OR: [
        {
          status: 'OPEN',
          originalJoining: {
            submission: {
              AND: [
                LIVE_SUBMISSION,
                { requirement: { clientId: { in: clientIds } } },
              ],
            },
          },
        },
        // The page's placements that replace someone already.
        { replacementJoiningId: { in: joiningIds } },
      ],
    },
    select: {
      status: true,
      replacementJoiningId: true,
      originalJoining: {
        select: {
          submission: {
            select: {
              candidateId: true,
              candidate: { select: { name: true } },
              requirement: { select: { clientId: true } },
            },
          },
        },
      },
    },
    // The linked ones first (OPEN is the first status), so the cap can only cut open cases.
    orderBy: [{ status: 'desc' }, { deadlineOn: 'asc' }, { id: 'asc' }],
    take: OPEN_CASES_CAP + joiningIds.length,
  });
  const linked = new Set(cases.map((c) => c.replacementJoiningId));
  const open = cases.filter((c) => c.status === 'OPEN');
  return new Map(
    placements.flatMap((p) => {
      if (linked.has(p.joiningId)) return [];
      const [first, ...more] = open
        .map((c) => c.originalJoining.submission)
        .filter(
          (original) =>
            original.requirement.clientId === p.clientId &&
            original.candidateId !== p.candidateId,
        );
      return first
        ? [
            [
              p.joiningId,
              {
                originalCandidateName: first.candidate.name,
                moreCount: more.length,
              },
            ] as const,
          ]
        : [];
    }),
  );
}
