import type { Prisma } from '../generated/prisma/client.js';

/**
 * How many replacements in a row one seat is followed over (T-2544, T-2545): the walk below, and the nested reads of
 * `seat-invoice-line.ts`. Far more than a client asks for on one seat, and it bounds every read.
 */
export const MAX_SEAT_LINKS = 5;

/**
 * Walks a seat's replacement links from one joining, nearest first, without it. `next` gives the joining one link on, or
 * null at the end. A joining met before ends the walk, so a cycle cannot loop, and it stops after `MAX_SEAT_LINKS`.
 */
export async function walkSeat(
  from: string,
  next: (joiningId: string) => Promise<string | null>,
): Promise<string[]> {
  const seen = new Set([from]);
  let at = from;
  while (seen.size <= MAX_SEAT_LINKS) {
    const linked = await next(at);
    if (linked === null || seen.has(linked)) break;
    seen.add(linked);
    at = linked;
  }
  return [...seen].slice(1);
}

/**
 * Locks the replacement cases of a dropped joining (T-2546), so a link, a cancel, a stage move and a drop-day correction
 * of the same seat run one after the other: read whether a case is open only after it. Lock order: submission, joining,
 * these cases, vendor, payouts, incentives; take it before any payout. `NO KEY`, so the history row of a reminder
 * email does not wait for it.
 */
export async function lockDropCases(
  tx: Pick<Prisma.TransactionClient, '$queryRaw'>,
  submissionId: string,
): Promise<void> {
  await tx.$queryRaw`
    SELECT rc."id" FROM "replacement_cases" rc
    JOIN "joinings" j ON j."id" = rc."originalJoiningId"
    WHERE j."submissionId" = ${submissionId}
    ORDER BY rc."id" FOR NO KEY UPDATE OF rc`;
}

/**
 * The joinings that held the seat before this one: the dropped joining it replaced (its FULFILLED case), the one that
 * replaced, and so on, nearest first. Empty when it replaces nobody.
 */
export function earlierSeatJoinings(
  tx: Pick<Prisma.TransactionClient, 'replacementCase'>,
  joiningId: string,
): Promise<string[]> {
  return walkSeat(joiningId, async (replacementJoiningId) => {
    const link = await tx.replacementCase.findFirst({
      where: { replacementJoiningId, status: 'FULFILLED' },
      select: { originalJoiningId: true },
    });
    return link?.originalJoiningId ?? null;
  });
}
