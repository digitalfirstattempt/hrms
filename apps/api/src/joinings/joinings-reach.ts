import { hasRecordScope } from '@fa/shared';
import {
  joiningScope,
  joiningTotalsScope,
  joiningWriteScope,
  onboardingJoiningScope,
  recordOwnerFilter,
} from '../common/data-scope.js';
import type { Prisma } from '../generated/prisma/client.js';

type Caller = Parameters<typeof joiningScope>[0];

/** The joinings this page reads (or changes): the caller's scope plus those of clients they own onboarding for (T-2157). */
export function joiningsReach(
  caller: Caller,
  forWrite = false,
): Prisma.JoiningWhereInput {
  const own = forWrite ? joiningWriteScope(caller) : joiningScope(caller);
  // Only a TL can add onboarding joinings, whatever their record scope: even an agency-wide one does not reach a vendor's
  // joining without it (T-2486a, D-22486a).
  if (caller.role !== 'TL') return own;
  return { OR: [own, onboardingJoiningScope(caller)] };
}

/**
 * Whether the caller may be told of a joining linked by a replacement case to one they read (T-2486a, D-22486a): a vendor's
 * candidate outside their reach is not named there either. Only a Team Lead's or Recruiter's reach hides one, so
 * other roles read nothing. A staff candidate's joining is named as before. `ids` are one page's links.
 */
export async function linkedJoiningsShown(
  db: Pick<Prisma.TransactionClient, 'joining'>,
  caller: Caller,
  ids: readonly string[],
): Promise<(joiningId: string) => boolean> {
  if (!hasRecordScope(caller.role)) return () => true;
  if (ids.length === 0) return () => false;
  const shown = await db.joining.findMany({
    where: {
      AND: [
        { id: { in: [...ids] } },
        {
          OR: [
            { submission: { candidate: { vendorId: null } } },
            joiningsReach(caller),
          ],
        },
      ],
    },
    select: { id: true },
    take: ids.length,
  });
  const found = new Set(shown.map((joining) => joining.id));
  return (joiningId) => found.has(joiningId);
}

/**
 * `joiningsReach` as the dashboard counts it (T-2486a, D-22486a): the reach before vendor rows were hidden, so no tile
 * changes. An agency-wide TL's `joiningTotalsScope` is already every joining. Counts only.
 */
export function joiningsTotalsReach(caller: Caller): Prisma.JoiningWhereInput {
  const own = joiningTotalsScope(caller);
  if (caller.role !== 'TL' || recordOwnerFilter(caller) === null) return own;
  return { OR: [own, onboardingJoiningScope(caller)] };
}
