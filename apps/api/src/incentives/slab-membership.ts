import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  fromDbDate,
  indiaDay,
  monthStartOf,
  toDbDate,
} from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';
import { LIVE_INCENTIVE_STATUSES } from '../joinings/joining-payouts.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  creatorCovers,
  lookbackStart,
  PERSON_CHAIN,
  readsPayoutOf,
  recipientOf,
} from './incentive-price.js';
import { SLAB_RAISABLE } from './incentive-sync.js';
import { loadRecruiterTerms, termKey } from './incentive-term.js';
import { coveredByEarlier, loadLinkedSeats } from './seat-earner.js';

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
      owner: { select: PERSON_CHAIN },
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
 * The joinings that count in a monthly slab of someone whose payout the caller reads (T-2505, D-22505). A slab incentive
 * is one row per person and month with no `joiningId`, so Lineups names it instead of showing no payout; it never
 * splits the slab into a per-candidate amount. A joining counts when it is Joined, or
 * dropped outside the replacement period (`SLAB_RAISABLE`, T-2544), and the job holds a closure-slab term for
 * that person (T-2514: its rate depends on the month's count, so it waits for the month to end), or no job term prices it
 * for them (`raiseSlab` leaves it to the term, T-2317) and either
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
    where: { AND: [{ id: { in: [...joiningIds] } }, SLAB_RAISABLE] },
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
  const [rules, raised, terms, seats] = await Promise.all([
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
    loadLinkedSeats(prisma, [...new Set(members.map((m) => m.id))]),
  ]);
  const earliest = lookbackStart(monthStartOf(indiaDay(now)));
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
        const term = terms.get(termKey(m.requirementId, m.person.id));
        // The job's term pays the joining, not a slab rule; a closure-slab term is itself a monthly slab (T-2514).
        if (term) {
          // A joining after one whose incentive stands earns no term row, however many replacements lie between (T-2544).
          return (
            term.kind === 'CLOSURE_SLAB' &&
            m.day >= earliest &&
            !coveredByEarlier(seats, m.id)
          );
        }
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
