import {
  INCENTIVE_LOOKBACK_MONTHS,
  isManager,
  isOwner,
  isRecruiter,
  isTeamLead,
  type Role,
} from '@fa/shared';
import { fromDbDate, toDbDate } from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  expectedAmount,
  JOINING_FEE_SELECT,
  joiningFeeInput,
  REQUIREMENT_FEE_SELECT,
} from '../invoices/expected-invoice.js';
import { commercialFor } from '../invoices/rate-snapshot.js';
import { incentiveDueOn, percentOfFeePaise } from './incentive-amount.js';
import {
  droppedOutsidePeriod,
  raisedDropAmountPaise,
} from './incentive-sync.js';

/**
 * Who a joining earns an incentive for and what it pays (T-783, D-119), in pure functions and selects shared by the raise
 * (`IncentiveRaiseService`) and the read-only Expected amounts (`incentive-expected.ts`, T-2514, D-22514), so what is
 * shown as Expected is what the raise will write.
 */

/** A person with the two links up the reporting line that decide who an incentive is for and which Manager covers them. */
export const PERSON_CHAIN = {
  id: true,
  role: true,
  archivedAt: true,
  reportsToId: true,
  reportsTo: {
    select: { id: true, role: true, archivedAt: true, reportsToId: true },
  },
} satisfies Prisma.UserSelect;

/** The ids the terms of a batch are read for: each joining's job and its owner and the owner's Team Lead. */
export function termPairs(
  joinings: {
    submission: {
      requirementId: string;
      owner: { id: string; reportsTo: { id: string } | null };
    };
  }[],
): { requirementId: string; userIds: string[] }[] {
  return joinings.map(({ submission }) => ({
    requirementId: submission.requirementId,
    userIds: [
      submission.owner.id,
      ...(submission.owner.reportsTo ? [submission.owner.reportsTo.id] : []),
    ],
  }));
}

export const JOINING_SELECT = {
  id: true,
  joiningDate: true,
  // A dropped joining is priced by its client's drop payout rule (T-2367a).
  droppedOn: true,
  // Whether it dropped outside the replacement period: then it is paid in full (T-2544).
  replacementCases: { select: { status: true, note: true } },
  // The fee a percent rule is a share of is the one the joining is invoiced at (T-2151): the same columns the raise reads.
  ...JOINING_FEE_SELECT,
  submission: {
    select: {
      requirementId: true,
      stage: true,
      owner: { select: PERSON_CHAIN },
      requirement: {
        select: {
          ...REQUIREMENT_FEE_SELECT,
          client: {
            select: {
              id: true,
              feePaise: true,
              billingDays: true,
              serviceType: true,
              sourcingFeePaise: true,
              sourcingFeeBasisPoints: true,
              sourcingFeeCtcBasis: true,
              feeCtcBasis: true,
              dropPayoutRule: true,
            },
          },
        },
      },
    },
  },
} satisfies Prisma.JoiningSelect;

export type JoiningRow = Prisma.JoiningGetPayload<{
  select: typeof JOINING_SELECT;
}>;

/**
 * The placement's live invoice line (not archived, on an issued invoice: a void one does not count) with the fee it was
 * invoiced at (D-22465): a percent rule is a share of that fee once the joining is invoiced.
 */
export const INVOICED_FEE_LINE = {
  where: { archivedAt: null, invoice: { status: 'ISSUED' } },
  select: { feePaise: true },
  take: 1,
} as const satisfies Prisma.Joining$invoiceLinesArgs;

/** `JOINING_SELECT` plus the live invoice line on the joining or on its selection, for a percent rule. */
export const PER_JOINING_SELECT = {
  ...JOINING_SELECT,
  invoiceLines: INVOICED_FEE_LINE,
  submission: {
    select: {
      ...JOINING_SELECT.submission.select,
      invoiceLines: INVOICED_FEE_LINE,
    },
  },
} satisfies Prisma.JoiningSelect;

/** The columns of a new incentive row the client's drop payout rule decides (T-2367a). */
export type DropRaise = Pick<
  Prisma.IncentiveCreateManyInput,
  'amountPaise' | 'amountBeforeDropPaise'
>;

/**
 * What a per-joining raise writes for a joining (T-2367a, D-22367, D-22367a): a Joined one its full amount, and so does
 * one dropped outside the replacement period, whatever the client's drop payout rule (T-2544, D-22544). A joining
 * dropped inside the replacement period (`DROPPED_PAYABLE_JOINING`, its case open or cancelled, T-2367aaa) before its
 * incentive was raised gets what the client's
 * drop payout rule keeps (`raisedDropAmountPaise`, the one pro-rata formula), over the replacement days the case was
 * opened on (`commercialFor`, as `openReplacementCase`): Pro rata the share served, the full amount kept in
 * `amountBeforeDropPaise` so a replacement joining or a return to Joined restores it (`releaseIncentiveHold`); Full the
 * whole with no hold, payable at once like a row raised before the drop (`applyDropIncentiveRule` lifts that one's hold;
 * T-2367aa, D-22367a). Null raises nothing: Zero, unknown replacement days, or a cut below 1 paise.
 */
export function dropRaise(
  joining: Pick<
    JoiningRow,
    | 'joiningDate'
    | 'droppedOn'
    | 'replacementCases'
    | 'rateSnapshotAt'
    | 'rateFeePaise'
    | 'rateFeePercentBp'
    | 'rateReplacementDays'
  > & {
    submission: {
      stage: JoiningRow['submission']['stage'];
      requirement: Pick<
        JoiningRow['submission']['requirement'],
        'approvalStatus' | 'feePaise' | 'feePercentBp' | 'replacementDays'
      > & {
        client: Pick<
          JoiningRow['submission']['requirement']['client'],
          'dropPayoutRule'
        >;
      };
    };
  },
  amountPaise: number,
): DropRaise | null {
  const { droppedOn, submission } = joining;
  if (submission.stage !== 'DROPPED' || !droppedOn) return { amountPaise };
  if (droppedOutsidePeriod(joining)) return { amountPaise };
  const rule = submission.requirement.client.dropPayoutRule;
  const { replacementDays, jdApproved } = commercialFor(joining, {
    approvalStatus: submission.requirement.approvalStatus,
    feePaise: submission.requirement.feePaise,
    feePercentBp: submission.requirement.feePercentBp,
    replacementDays: submission.requirement.replacementDays,
  });
  if (!jdApproved || replacementDays === null) return null;
  const kept = raisedDropAmountPaise(
    rule,
    amountPaise,
    fromDbDate(joining.joiningDate),
    fromDbDate(droppedOn),
    replacementDays,
  );
  if (kept < 1) return null;
  return kept === amountPaise
    ? { amountPaise }
    : { amountPaise: kept, amountBeforeDropPaise: amountPaise };
}

export type Person = {
  id: string;
  role: Role;
  archivedAt: Date | null;
  reportsToId: string | null;
  reportsTo: { reportsToId: string | null } | null;
};

export const RULE_SELECT = {
  id: true,
  name: true,
  roleScope: true,
  kind: true,
  amountPaise: true,
  basisPoints: true,
  onReceipts: true,
  clientId: true,
  agencyId: true,
  activeFrom: true,
  createdAt: true,
  createdBy: { select: { id: true, role: true, archivedAt: true } },
  slabs: { select: { fromJoinings: true, amountPaise: true } },
} satisfies Prisma.IncentiveRuleSelect;

export type RuleRow = Prisma.IncentiveRuleGetPayload<{
  select: typeof RULE_SELECT;
}>;

/**
 * Who a joining earns for under a rule's `roleScope` (D-119): the submission's owner when they are
 * a Recruiter, or that Recruiter's Team Lead. A joining owned by a Team Lead or anyone else earns
 * nothing, and neither does an archived person.
 */
export function recipientOf(
  scope: RuleRow['roleScope'],
  owner: JoiningRow['submission']['owner'],
): Person | null {
  if (owner.role !== 'RECRUITER') return null;
  const person: Person | null =
    scope === 'RECRUITER'
      ? owner
      : owner.reportsTo?.role === 'TL'
        ? { ...owner.reportsTo, reportsTo: null }
        : null;
  return person && person.archivedAt === null ? person : null;
}

/**
 * Whether a rule's creator covers a person: the Owner everyone, a Manager the people who report to
 * them or to one of their reports (their `peopleScope`), nobody else, nobody if the creator has
 * been archived. A Manager's rule therefore never pays someone outside their chain.
 */
export function creatorCovers(
  creator: RuleRow['createdBy'],
  person: Person,
): boolean {
  if (creator.archivedAt !== null) return false;
  if (creator.role === 'BOSS') return true;
  if (creator.role !== 'MANAGER') return false;
  return (
    person.reportsToId === creator.id ||
    person.reportsTo?.reportsToId === creator.id
  );
}

/** The first day of the month `INCENTIVE_LOOKBACK_MONTHS` before `thisMonth` (`YYYY-MM-01`). */
export function lookbackStart(thisMonth: string): string {
  const date = toDbDate(thisMonth);
  date.setUTCMonth(date.getUTCMonth() - INCENTIVE_LOOKBACK_MONTHS);
  return fromDbDate(date);
}

/** The live invoice line a percent rule prices on (D-22465): the joining's own, else its selection's. */
export function invoicedLine(joining: {
  invoiceLines: { feePaise: number }[];
  submission: { invoiceLines: { feePaise: number }[] };
}): { feePaise: number } | undefined {
  return joining.invoiceLines[0] ?? joining.submission.invoiceLines[0];
}

/** A percent rule paid on receipts. */
export function onReceipts(
  rule: Pick<RuleRow, 'onReceipts' | 'kind'>,
): boolean {
  return rule.onReceipts && rule.kind === 'PERCENT_OF_FEE';
}

/** The day a joining's incentive falls due (`incentiveDueOn` on its client's billing days), for a rule or a flat term. */
export function joiningDueOn(joining: {
  joiningDate: Date;
  submission: { requirement: { client: { billingDays: number | null } } };
}): string {
  return incentiveDueOn(
    fromDbDate(joining.joiningDate),
    joining.submission.requirement.client.billingDays,
  );
}

/**
 * The fee a percent incentive is a share of: the fee on the joining's live invoice line (D-22465). Not invoiced yet (or
 * its invoice voided): the fee it will be invoiced at (`expectedAmount`, T-2151, D-2455): the commercial copied at
 * Joined, so a later JD fee edit waiting for approval never moves it, else the live approved JD, else the client's
 * terms. `terms` are the client's in force (`FeeRevisionsService.applyInForce`); an invoiced joining needs none.
 */
export function incentiveFeePaise(
  joining: Parameters<typeof joiningFeeInput>[0] &
    Parameters<typeof invoicedLine>[0],
  terms: Parameters<typeof joiningFeeInput>[1],
): number | null {
  return (
    invoicedLine(joining)?.feePaise ??
    expectedAmount(joiningFeeInput(joining, terms)).amountPaise
  );
}

/** What a flat or percent rule pays for one joining, before any drop rule. */
export type RulePrice =
  | { amountPaise: number; feePaise: number | null }
  /** A percent rule on a joining with no fee yet. */
  | 'NO_FEE';

/**
 * The one price of a joining under a flat or percent rule (T-2514): what the raise writes and what is shown as Expected
 * until then. Null when the rule pays nothing (below 1 paise, or a slab rule, which pays per month).
 */
export function ruleJoiningPrice(
  rule: Pick<RuleRow, 'kind' | 'amountPaise' | 'basisPoints'>,
  joining: Parameters<typeof incentiveFeePaise>[0],
  terms: Parameters<typeof incentiveFeePaise>[1],
): RulePrice | null {
  if (rule.kind === 'SLAB') return null;
  if (rule.kind === 'PERCENT_OF_FEE') {
    const feePaise = incentiveFeePaise(joining, terms);
    if (!feePaise || feePaise < 1 || rule.basisPoints === null) return 'NO_FEE';
    const amountPaise = percentOfFeePaise(feePaise, rule.basisPoints);
    return amountPaise < 1 ? null : { amountPaise, feePaise };
  }
  return rule.amountPaise === null || rule.amountPaise < 1
    ? null
    : { amountPaise: rule.amountPaise, feePaise: null };
}

/**
 * Whether the caller reads this person's payouts, as `payoutIncentiveScope` does: the Owner and the client's Manager
 * everyone's on a joining they see, a TL their own and their team's, a Recruiter only their own (so a Recruiter is never
 * told of their TL's slab).
 */
export function readsPayoutOf(
  caller: { id: string; role: Role },
  person: { id: string; reportsToId: string | null },
): boolean {
  if (isRecruiter(caller.role)) return person.id === caller.id;
  if (isTeamLead(caller.role)) {
    return person.id === caller.id || person.reportsToId === caller.id;
  }
  return isOwner(caller.role) || isManager(caller.role);
}

/**
 * Whether the caller reads this person's incentives on My incentives, as `incentiveScope` does: `readsPayoutOf`, except
 * that a Manager reads only the people of their own chain there (on Lineups and Joinings everyone on their clients).
 */
export function readsIncentiveOf(
  caller: { id: string; role: Role },
  person: Pick<Person, 'id' | 'reportsToId' | 'reportsTo'>,
): boolean {
  if (!isManager(caller.role)) return readsPayoutOf(caller, person);
  return (
    person.id === caller.id ||
    person.reportsToId === caller.id ||
    person.reportsTo?.reportsToId === caller.id
  );
}
