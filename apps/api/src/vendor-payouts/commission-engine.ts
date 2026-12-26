import type {
  VendorCommissionBlocker,
  VendorCommissionEligibility,
  VendorPayoutApprovalState,
  VendorPayoutStatus,
} from '@fa/shared';
import { toDbDate } from '../common/date-only.js';
import {
  replacementOverWhere,
  replacementPeriodOver,
  replacementPeriodOverFrom,
} from '../common/replacement-period.js';
import {
  anyOfSeatWhere,
  FILLED_SEAT,
  lineOfJoiningWhere,
} from '../common/seat-invoice-line.js';
import type { Prisma } from '../generated/prisma/client.js';
import { BILLABLE_JOINING } from '../invoices/billable-page.js';
import { standingWhere } from '../invoices/invoice-totals.js';
import { LINE_CREDIT_NOTES } from '../invoices/replacement-billing.js';

/** What the engine reads of a payout row and what is known of its placement. Days are `YYYY-MM-DD`. */
export type CommissionInput = {
  status: VendorPayoutStatus;
  dueOn: string;
  /** The end of the replacement period the row was raised under; null when none is agreed. */
  replacementEndsOn: string | null;
  /** First day the placement's days in seat satisfy the agreement's minimum (T-1004, D-970); null = no minimum. */
  seatEligibleOn: string | null;
  /**
   * The agreement's condition: wait for the client invoice to be paid (the vendor's standard terms always do). False too
   * for a payout whose client owes nothing for the seat (`clientOwesNothingWhere`, T-2545).
   */
  clientPaidRequired: boolean;
  /** The seat's owed client line is on an invoice paid in full (`standingOf` is `PAID`), whoever asks. */
  clientPaid: boolean;
  /** A replacement liability on the payout is proposed and not yet decided (T-851). */
  liabilityOpen: boolean;
};

export type CommissionResult = {
  eligibility: VendorCommissionEligibility;
  /** Why a `BLOCKED` payout is blocked; empty for every other state. */
  blockedBy: VendorCommissionBlocker[];
};

/**
 * Whether a payout's commission is safe to pay on `today` (T-849, F-116, D-297; T-995, D-390). A cancelled payout is
 * `CANCELLED`, a paid one `SETTLED`; a `DUE` one is `NOT_YET_DUE` while its due day or the end of its replacement
 * period is still ahead; once both have come it is `BLOCKED` when the client invoice is not paid in full or a liability
 * is undecided, and `ELIGIBLE` otherwise. Pure; `eligibilityWhere` and `commissionTotals` are its database twins:
 * change the three together; payout conditions of the agreement (T-1004, D-970) are inputs of all three (`test/vendor-commission-gating.e2e-spec.ts` fails when they differ).
 */
export function eligibilityOf(
  input: CommissionInput,
  today: string,
): CommissionResult {
  const none: VendorCommissionBlocker[] = [];
  if (input.status === 'CANCELLED') {
    return { eligibility: 'CANCELLED', blockedBy: none };
  }
  if (input.status === 'PAID')
    return { eligibility: 'SETTLED', blockedBy: none };
  if (
    input.dueOn > today ||
    (input.replacementEndsOn !== null &&
      !replacementPeriodOver(input.replacementEndsOn, today)) ||
    (input.seatEligibleOn !== null && input.seatEligibleOn > today)
  ) {
    return { eligibility: 'NOT_YET_DUE', blockedBy: none };
  }
  const blockedBy: VendorCommissionBlocker[] = [];
  if (input.clientPaidRequired && !input.clientPaid)
    blockedBy.push('CLIENT_NOT_PAID');
  if (input.liabilityOpen) blockedBy.push('LIABILITY_OPEN');
  return {
    eligibility: blockedBy.length === 0 ? 'ELIGIBLE' : 'BLOCKED',
    blockedBy,
  };
}

/**
 * The first day a payout's replacement period no longer keeps it `NOT_YET_DUE` (T-2439, D-22439); null when no
 * period is agreed. The screens show this day, never `replacementEndsOn`, so they follow `REPLACEMENT_LAST_DAY_INSIDE`.
 */
export function replacementOverFromOf(
  replacementEndsOn: string | null,
): string | null {
  return replacementEndsOn === null
    ? null
    : replacementPeriodOverFrom(replacementEndsOn);
}

/** What the approval state reads of a payout (T-850, D-325). `dueOn` is `YYYY-MM-DD`. */
export type ApprovalInput = {
  status: VendorPayoutStatus;
  /** The payout's commission is `ELIGIBLE` today (`eligibilityOf`, T-995). */
  eligible: boolean;
  approved: boolean;
  held: boolean;
};

/**
 * Where a payout stands in approval on `today` (T-850, F-117, D-325): `CANCELLED` and `PAID` by status; a held
 * `DUE` payout is `HELD`; an approved one `APPROVED`; any other is `ELIGIBLE` when its commission is (T-995, D-390: due,
 * replacement period over, client paid, no open liability) and `PENDING` before. Never stored: the stored facts are the approval and hold columns.
 */
export function approvalOf(
  input: ApprovalInput,
  today: string,
): VendorPayoutApprovalState {
  if (input.status === 'CANCELLED') return 'CANCELLED';
  if (input.status === 'PAID') return 'PAID';
  if (input.held) return 'HELD';
  if (input.approved) return 'APPROVED';
  return input.eligible ? 'ELIGIBLE' : 'PENDING';
}

/** The `where` that selects the payouts `approval` names on `today`; the Prisma twin of `approvalOf`. */
export function approvalWhere(
  approval: VendorPayoutApprovalState,
  today: string,
  fields: Prisma.InvoiceFieldRefs,
  seatPaid: readonly string[],
): Prisma.VendorPayoutWhereInput {
  const open = { status: 'DUE', approvedAt: null, heldAt: null } as const;
  switch (approval) {
    case 'PENDING':
      return {
        ...open,
        NOT: eligibilityWhere('ELIGIBLE', today, fields, seatPaid),
      };
    case 'ELIGIBLE':
      return {
        ...open,
        ...eligibilityWhere('ELIGIBLE', today, fields, seatPaid),
      };
    case 'APPROVED':
      return { status: 'DUE', approvedAt: { not: null } };
    case 'HELD':
      return { status: 'DUE', heldAt: { not: null } };
    case 'PAID':
      return { status: 'PAID' };
    case 'CANCELLED':
      return { status: 'CANCELLED' };
  }
}

/** A `DUE` payout whose due day has come and whose replacement period is over (from the day after its end day, D-22439). */
function timeReachedWhere(day: Date): Prisma.VendorPayoutWhereInput {
  return {
    dueOn: { lte: day },
    AND: [
      {
        OR: [
          { replacementEndsOn: null },
          { replacementEndsOn: replacementOverWhere(day) },
        ],
      },
      { OR: [{ seatEligibleOn: null }, { seatEligibleOn: { lte: day } }] },
    ],
  };
}

/**
 * An invoice line in force on an invoice the client has paid in full with money (T-995, D-390): `ISSUED`, settled to
 * the total, and no credit note and no approved write-off on it. Credit notes, write-offs and deposit offsets all raise
 * `settledPaise` without cash arriving, and a sum of them against the total cannot be written in a Prisma `where`, so an
 * invoice that has been credited or written off is never counted as paid: such a payout stays `BLOCKED` until the
 * invoice is settled by hand (T-1210, T-1212). The one definition of "the client has paid".
 */
export function paidLineWhere(
  today: string,
  fields: Prisma.InvoiceFieldRefs,
): Prisma.InvoiceLineWhereInput {
  return {
    archivedAt: null,
    invoice: {
      AND: [
        standingWhere('PAID', today, fields),
        // Something was really owed after credits and write-offs (T-1212, D-946).
        { offsetPaise: { lt: fields.totalPaise } },
      ],
    },
  };
}

/** Whether the client has paid the invoice of a live line in full with money: the row twin of `paidLineWhere`. */
export function linePaid({
  invoice,
}: {
  invoice: {
    status: string;
    totalPaise: number;
    settledPaise: number;
    offsetPaise: number;
  };
}): boolean {
  return (
    invoice.status === 'ISSUED' &&
    invoice.settledPaise >= invoice.totalPaise &&
    invoice.offsetPaise < invoice.totalPaise
  );
}

/**
 * The note of the event that says the client's drop payout rule took nothing off a payout (T-2546, D-22546): a Pro rata
 * drop on the last day of the period. There is no liability to approve then, so this event is what settles the drop, as an
 * approved liability does when something is taken off (`DROP_SETTLED_WHERE`).
 */
export const DROP_RULE_KEPT_WHOLE_NOTE =
  "The client's drop payout rule takes nothing off on this drop day, so the whole payout is kept and is not held for a replacement.";

/** The events that say the drop rule took nothing off: what `seatFacts` reads of a payout beside its liabilities. */
export const KEPT_WHOLE_EVENTS = {
  where: { note: DROP_RULE_KEPT_WHOLE_NOTE },
  select: { id: true },
  take: 1,
} as const satisfies Prisma.VendorPayout$eventsArgs;

/** A payout whose drop is settled: an approved liability took its part, or the rule took nothing off (T-2546). */
const DROP_SETTLED_WHERE: Prisma.VendorPayoutWhereInput = {
  OR: [
    { liabilities: { some: { status: 'APPROVED' } } },
    { events: { some: { note: DROP_RULE_KEPT_WHOLE_NOTE } } },
  ],
};

/**
 * A payout whose dropped candidate was settled (`DROP_SETTLED_WHERE`: an approved liability, or a rule that took nothing off) while no joining of the seat has a client fee owed
 * (`BILLABLE_JOINING`): a Pro rata or Zero client's drop inside the period that nobody replaced (T-2545, D-22545, the
 * user's rule of 2026-12-26). With no owed client line on the seat either (`owedSeatLine`), the client will never pay for
 * it, so what the vendor keeps is released without client payment. Derived on every read, never stored: a replacement who
 * is billable or billed makes the payout wait for the client again. `links` and `earlier` are `seatLinksOf` and `earlierLinksOf` the longest seats asked about.
 */
export function clientOwesNothingWhere(
  links: number,
  earlier = 0,
): Prisma.VendorPayoutWhereInput {
  return {
    ...DROP_SETTLED_WHERE,
    joining: { NOT: anyOfSeatWhere(BILLABLE_JOINING, links, earlier) },
  };
}

/**
 * A payout whose own client line cannot say whether the client has paid for the seat (T-2545, D-22545): the candidate was
 * replaced or is a replacement, its drop is settled, or a credit note that can end its line (`LINE_CREDIT_NOTES`) is on the invoice. There are few, so their
 * seats are read as rows (`seatPaidPayoutIds`) and never written as a `where`: six joinings deep, twice over, that is one
 * query of 130 KB per tile.
 */
export const SEAT_DECIDES_WHERE: Prisma.VendorPayoutWhereInput = {
  status: 'DUE',
  needsClientPaid: true,
  OR: [
    DROP_SETTLED_WHERE,
    { joining: { replacementCases: { some: FILLED_SEAT } } },
    { joining: { replacementFor: FILLED_SEAT } },
    {
      joining: lineOfJoiningWhere({
        archivedAt: null,
        invoice: {
          creditDebitNotes: { some: LINE_CREDIT_NOTES.where },
        },
      }),
    },
  ],
};

/**
 * The payout need not wait for the client: its terms say so, its own client line is paid, or its seat says so (`seatPaid`,
 * the ids of `seatPaidPayoutIds`, for the `SEAT_DECIDES_WHERE` ones).
 */
function clientPaidWhere(
  today: string,
  fields: Prisma.InvoiceFieldRefs,
  seatPaid: readonly string[],
): Prisma.VendorPayoutWhereInput {
  return {
    OR: [
      { needsClientPaid: false },
      { id: { in: [...seatPaid] } },
      {
        joining: lineOfJoiningWhere(paidLineWhere(today, fields)),
        NOT: SEAT_DECIDES_WHERE,
      },
    ],
  };
}

const LIABILITY_OPEN_WHERE: Prisma.VendorPayoutWhereInput = {
  liabilities: { some: { status: 'PROPOSED' } },
};

/**
 * The `where` that selects the payouts `eligibility` names on `today`; the Prisma twin of `eligibilityOf`. `seatPaid` is
 * `seatPaidPayoutIds` of a scope that holds every payout the query can match (T-2545).
 */
export function eligibilityWhere(
  eligibility: VendorCommissionEligibility,
  today: string,
  fields: Prisma.InvoiceFieldRefs,
  seatPaid: readonly string[],
): Prisma.VendorPayoutWhereInput {
  const day = toDbDate(today);
  switch (eligibility) {
    case 'ELIGIBLE':
      return {
        status: 'DUE',
        AND: [
          timeReachedWhere(day),
          clientPaidWhere(today, fields, seatPaid),
          { NOT: LIABILITY_OPEN_WHERE },
        ],
      };
    case 'NOT_YET_DUE':
      return {
        status: 'DUE',
        NOT: timeReachedWhere(day),
      };
    case 'BLOCKED':
      return {
        status: 'DUE',
        AND: [
          timeReachedWhere(day),
          {
            OR: [
              { NOT: clientPaidWhere(today, fields, seatPaid) },
              LIABILITY_OPEN_WHERE,
            ],
          },
        ],
      };
    case 'SETTLED':
      return { status: 'PAID' };
    case 'CANCELLED':
      return { status: 'CANCELLED' };
  }
}
