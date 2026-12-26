import type { PayoutTermValues, Role } from '@fa/shared';
import {
  monthStartOf,
  nextMonthStartOf,
  toDbDate,
} from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';
import { slabsOf } from '../requirements/requirement-payout-terms.service.js';
import { jdTermAmountPaise } from '../vendor-payouts/jd-payout-term.js';
import { PER_JOINING_RAISABLE } from './incentive-sync.js';
import { LINKED_JOINING } from './seat-earner.js';

/**
 * Recruiter terms on a job (T-2307, T-2317, D-22307, D-22317, FLOW-014): a term the job holds for a person pays that
 * person on that job as its own incentive row, with no rule. Keyed `requirementId|userId`.
 */
export type RecruiterTerms = Map<string, PayoutTermValues>;

export function termKey(requirementId: string, userId: string): string {
  return `${requirementId}|${userId}`;
}

/** The `ruleName` copy on a term row, which has no rule (T-2317, D-22317). */
export const TERM_RULE_NAME = 'Job term';

/** Someone who can hold a job term: a person of the reporting line of a submission's owner. */
type TermHolder = {
  id: string;
  role: Role;
  archivedAt: Date | null;
};

/**
 * The people a joining's job term pays (T-2317): the submission's owner when they are a Recruiter, and their Team
 * Lead, each only when the job holds a term for them. An owner who is not a Recruiter, and an archived person, earn
 * nothing. Each is paired with their term.
 */
export function termHolders(
  requirementId: string,
  owner: TermHolder & { reportsTo: TermHolder | null },
  terms: RecruiterTerms,
): { person: TermHolder; term: PayoutTermValues }[] {
  if (owner.role !== 'RECRUITER') return [];
  const candidates: TermHolder[] = [owner];
  if (owner.reportsTo?.role === 'TL') candidates.push(owner.reportsTo);
  const holders: { person: TermHolder; term: PayoutTermValues }[] = [];
  for (const person of candidates) {
    const term = terms.get(termKey(requirementId, person.id));
    if (term && person.archivedAt === null) holders.push({ person, term });
  }
  return holders;
}

/** The terms the jobs in `pairs` hold for the people in `pairs`, in one read. */
export async function loadRecruiterTerms(
  db: Pick<Prisma.TransactionClient, 'requirementPayoutTerm'>,
  pairs: { requirementId: string; userIds: string[] }[],
): Promise<RecruiterTerms> {
  const terms: RecruiterTerms = new Map();
  if (pairs.length === 0) return terms;
  const requirementIds = [...new Set(pairs.map((p) => p.requirementId))];
  const userIds = [...new Set(pairs.flatMap((p) => p.userIds))];
  const rows = await db.requirementPayoutTerm.findMany({
    where: { requirementId: { in: requirementIds }, userId: { in: userIds } },
    select: {
      requirementId: true,
      userId: true,
      kind: true,
      amountPaise: true,
      basisPoints: true,
      slabs: true,
    },
  });
  for (const row of rows) {
    if (!row.userId) continue;
    terms.set(termKey(row.requirementId, row.userId), {
      kind: row.kind,
      amountPaise: row.amountPaise,
      basisPoints: row.basisPoints,
      slabs: slabsOf(row.slabs),
    });
  }
  return terms;
}

/** What a flat or slab term writes on an incentive row: a per-joining row at the term's rate. */
export type TermPrice = { ratePaise: number; amountPaise: number };

/**
 * One joining's pay under a flat or closure-slab term; `null` for a percent-of-revenue term (it is raised on receipts,
 * `termReceiptPaise`) and below a slab's first tier. `joiningsInMonth` is the person's joinings on the job that month.
 */
export function termJoiningPrice(
  term: PayoutTermValues,
  joiningsInMonth: number,
): TermPrice | null {
  if (term.kind === 'PERCENT_OF_REVENUE') return null;
  const amountPaise = jdTermAmountPaise(term, {
    joiningsInMonth,
    revenuePaise: 0,
  });
  return amountPaise >= 1 ? { ratePaise: amountPaise, amountPaise } : null;
}

/** A percent-of-revenue term's pay on the client money received (cash and TDS) for the joining; 0 for the other kinds. */
export function termReceiptPaise(
  term: PayoutTermValues,
  receivedPaise: number,
): number {
  if (term.kind !== 'PERCENT_OF_REVENUE') return 0;
  return jdTermAmountPaise(term, {
    joiningsInMonth: 1,
    revenuePaise: receivedPaise,
  });
}

/** Whether a term is the percent-of-revenue kind, paid only on money received. */
export function isReceiptTerm(term: PayoutTermValues | undefined): boolean {
  return term?.kind === 'PERCENT_OF_REVENUE';
}

/** The joinings of one person (or their team) on one job in the month of `joiningDay`, at any stage. */
function termMonthWhere(
  requirementId: string,
  personId: string,
  joiningDay: string,
): Prisma.JoiningWhereInput[] {
  return [
    {
      submission: {
        requirementId,
        owner: { OR: [{ id: personId }, { reportsToId: personId }] },
      },
    },
    {
      joiningDate: {
        gte: toDbDate(monthStartOf(joiningDay)),
        lt: toDbDate(nextMonthStartOf(joiningDay)),
      },
    },
  ];
}

/** Those of a term's month that belong to a filled seat (T-2544a): `slabJoiningsWhere` counts one seat once. */
export function linkedSlabJoiningsWhere(
  requirementId: string,
  personId: string,
  joiningDay: string,
): Prisma.JoiningWhereInput {
  return {
    AND: [
      LINKED_JOINING,
      ...termMonthWhere(requirementId, personId, joiningDay),
    ],
  };
}

/** The joinings of filled seats that a term's month counts although they were replaced, or leaves out (T-2544a). */
export type SeatCount = { kept: readonly string[]; left: readonly string[] };

/**
 * The joinings a closure-slab term counts for one person on one job in the month of `joiningDay`: `PER_JOINING_RAISABLE`
 * (Joined, dropped outside the replacement period, or inside it under a paying client drop rule; T-2367a, T-2544: the same
 * set the term pass raises for, so a dropped joining is priced at a count that includes itself), owned by them (or by
 * someone who reports to them, a Team Lead's team), joining date in that India month. `seats` makes one seat count
 * once (T-2544a, D-22550): a replaced joining whose own incentive stands stays, the one that earns none for it is left out.
 */
export function slabJoiningsWhere(
  requirementId: string,
  personId: string,
  joiningDay: string,
  seats: SeatCount = { kept: [], left: [] },
): Prisma.JoiningWhereInput {
  return {
    AND: [
      seats.kept.length > 0
        ? { OR: [PER_JOINING_RAISABLE, { id: { in: [...seats.kept] } }] }
        : PER_JOINING_RAISABLE,
      ...(seats.left.length > 0 ? [{ id: { notIn: [...seats.left] } }] : []),
      ...termMonthWhere(requirementId, personId, joiningDay),
    ],
  };
}
