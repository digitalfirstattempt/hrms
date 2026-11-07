import { isOwner } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { addDays } from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';

/** Why a requested effective date is refused, or null. A day already gone would change what past months were priced at (D-336). */
export function effectiveFromError(
  effectiveFrom: string,
  today: string,
): string | null {
  return effectiveFrom < today
    ? 'The effective date cannot be in the past. Past months keep the rate they were priced at.'
    : null;
}

/** The last day a revision applies, given the day the next one starts; null when none follows. */
export function endsOnBefore(nextFrom: string | null): string | null {
  return nextFrom === null ? null : addDays(nextFrom, -1);
}

/**
 * A PENDING revision the caller may decide (T-1380, D-550): not their own request unless they are the
 * Owner, the rule `FeeRevisionsService.decide` applies. The one filter behind the dashboard alert's count
 * (`FEE_REVISIONS_PENDING`) and `GET /clients?feeRevision=PENDING`, so the two cannot drift. The client's
 * scope and archive state are added by whoever uses it; both already apply them to the client.
 */
export function decidablePendingRevision(
  user: Pick<SessionUser, 'id' | 'role' | 'agencyId'>,
): Prisma.ClientFeeRevisionWhereInput {
  return {
    AND: [
      { status: 'PENDING' },
      isOwner(user.role) ? {} : { requestedById: { not: user.id } },
    ],
  };
}
