import {
  INCENTIVE_LOOKBACK_MONTHS,
  isManager,
  isOwner,
  isRecruiter,
  isTeamLead,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  fromDbDate,
  indiaDay,
  monthStartOf,
  toDbDate,
} from '../common/date-only.js';
import { JOINED_JOINING } from '../common/joined-joining.js';
import type { Prisma } from '../generated/prisma/client.js';
import { LIVE_INCENTIVE_STATUSES } from '../joinings/joining-payouts.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { creatorCovers, recipientOf } from './incentive-raise.service.js';
import { loadRecruiterTerms, termKey } from './incentive-term.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

const ROLE_SCOPES = ['RECRUITER', 'TL'] as const;

/** The joining columns that say who a rule pays for it (`recipientOf`, `creatorCovers`) and which rules cover it. */
const MEMBER_SELECT = {
  id: true,
  joiningDate: true,
  submission: {
    select: {
      requirementId: true,
      requirement: { select: { clientId: true } },
      owner: {
        select: {
          id: true,
          role: true,
          archivedAt: true,
          reportsToId: true,
          reportsTo: {
            select: {
              id: true,
              role: true,
              archivedAt: true,
              reportsToId: true,
            },
          },
        },
      },
    },
  },
} satisfies Prisma.JoiningSelect;

/** What a slab rule covers: whose joinings, of which client, from which day. */
const COVER_SELECT = {
  roleScope: true,
  clientId: true,
  activeFrom: true,
} satisfies Prisma.IncentiveRuleSelect;

/**
 * Whether the caller reads this person's payouts, as `payoutIncentiveScope` does: the Owner and the client's Manager
 * everyone's on a joining they see, a TL their own and their team's, a Recruiter only their own (so a Recruiter is never
 * told of their TL's slab).
 */
function readsPayoutOf(
  caller: Caller,
  person: { id: string; reportsToId: string | null },
): boolean {
  if (isRecruiter(caller.role)) return person.id === caller.id;
  if (isTeamLead(caller.role)) {
    return person.id === caller.id || person.reportsToId === caller.id;
  }
  return isOwner(caller.role) || isManager(caller.role);
}

/** The first day a slab month can still be raised for (`raiseSlab`: `INCENTIVE_LOOKBACK_MONTHS` before this month). */
function earliestSlabDay(now: Date): string {
  const date = toDbDate(monthStartOf(indiaDay(now)));
  date.setUTCMonth(date.getUTCMonth() - INCENTIVE_LOOKBACK_MONTHS);
  return fromDbDate(date);
}

/**
 * The joinings that count in a monthly slab of someone whose payout the caller reads (T-2505, D-22505). A slab incentive
 * is one row per person and month with no `joiningId`, so Lineups names it instead of showing no payout; it never
 * splits the slab into a per-candidate amount. A joining counts when it is Joined, no job term prices it for that person
 * (`raiseSlab` leaves it to the term, T-2317), and either
 * - a live SLAB rule covers its client, day and person (`recipientOf`, `creatorCovers`: the raise's own rules), or
 * - a live slab incentive is already raised for that person and month by a rule covering its client, so a rule switched
 *   off or archived later still explains the row.
 * Page-bounded: `joiningIds` must come from rows the caller already read in scope.
 */
export async function slabJoiningIds(
  prisma: PrismaService,
  caller: Caller,
  joiningIds: readonly string[],
  now: Date = new Date(),
): Promise<Set<string>> {
  if (joiningIds.length === 0) return new Set();
  const joinings = await prisma.joining.findMany({
    where: { AND: [{ id: { in: [...joiningIds] } }, JOINED_JOINING] },
    select: MEMBER_SELECT,
  });
  const members = joinings.flatMap(({ id, joiningDate, submission }) =>
    ROLE_SCOPES.flatMap((roleScope) => {
      const person = recipientOf(roleScope, submission.owner);
      if (!person || !readsPayoutOf(caller, person)) return [];
      return [
        {
          id,
          roleScope,
          person,
          day: fromDbDate(joiningDate),
          requirementId: submission.requirementId,
          clientId: submission.requirement.clientId,
        },
      ];
    }),
  );
  if (members.length === 0) return new Set();
  const clientIds = [...new Set(members.map((m) => m.clientId))];
  const months = [...new Set(members.map((m) => monthStartOf(m.day)))];
  const [rules, raised, terms] = await Promise.all([
    prisma.incentiveRule.findMany({
      where: {
        agencyId: caller.agencyId,
        kind: 'SLAB',
        archivedAt: null,
        active: true,
        OR: [{ clientId: null }, { clientId: { in: clientIds } }],
      },
      select: {
        ...COVER_SELECT,
        createdBy: { select: { id: true, role: true, archivedAt: true } },
      },
    }),
    prisma.incentive.findMany({
      where: {
        kind: 'SLAB',
        joiningId: null,
        status: { in: [...LIVE_INCENTIVE_STATUSES] },
        recipientId: { in: [...new Set(members.map((m) => m.person.id))] },
        month: { in: months.map((month) => toDbDate(month)) },
      },
      select: {
        recipientId: true,
        month: true,
        rule: { select: COVER_SELECT },
      },
    }),
    loadRecruiterTerms(
      prisma,
      members.map((m) => ({
        requirementId: m.requirementId,
        userIds: [m.person.id],
      })),
    ),
  ]);
  const earliest = earliestSlabDay(now);
  const covers = (
    rule: Pick<(typeof rules)[number], 'roleScope' | 'clientId' | 'activeFrom'>,
    m: (typeof members)[number],
  ) =>
    rule.roleScope === m.roleScope &&
    (rule.clientId === null || rule.clientId === m.clientId) &&
    fromDbDate(rule.activeFrom) <= m.day;
  return new Set(
    members
      .filter((m) => {
        if (terms.has(termKey(m.requirementId, m.person.id))) return false;
        return (
          (m.day >= earliest &&
            rules.some(
              (rule) =>
                covers(rule, m) && creatorCovers(rule.createdBy, m.person),
            )) ||
          raised.some(
            (row) =>
              row.recipientId === m.person.id &&
              fromDbDate(row.month) === monthStartOf(m.day) &&
              row.rule !== null &&
              covers(row.rule, m),
          )
        );
      })
      .map((m) => m.id),
  );
}
