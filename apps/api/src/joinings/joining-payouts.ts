import {
  canSeeAllJoiningPayouts,
  payoutOutstandingPaise,
  type IncentiveStatus,
  type Role,
  type VendorPayoutStatus,
} from '@fa/shared';
import { fromDbDate } from '../common/date-only.js';
import {
  creditDaysFor,
  FEE_BASES,
  type FeeInput,
} from '../invoices/expected-invoice.js';
import type { ExpectedIncentive } from '../incentives/incentive-expected.js';
import type { JoiningPayoutsResponse } from './dto/joining-payouts.response.js';

/** Whether the joining has an incentive the caller may read yet (T-2366): NOT_RAISED until the raise sweep writes one. */
export const INCENTIVE_STATES = ['NOT_RAISED', 'RAISED'] as const;
export type IncentiveState = (typeof INCENTIVE_STATES)[number];

/** At most this many incentive rows are read for one joining (several rules, job terms and receipt rows, T-2333). */
export const JOINING_INCENTIVES_MAX = 50;

/** Where a joining's client fee comes from: what priced it (`FEE_BASES`), or the invoice once billed (T-2522). */
export const JOINING_FEE_BASES = [...FEE_BASES, 'INVOICE'] as const;
export type JoiningFeeBasis = (typeof JOINING_FEE_BASES)[number];

/**
 * The client fee: the invoiced one once billed (T-2522), else as `expectedAmount` priced it, and whether that price reads
 * the rate snapshot.
 */
export type FeePiece = {
  amountPaise: number | null;
  basis: JoiningFeeBasis | null;
  missing: FeeInput | null;
  fromSnapshot: boolean;
};

/** An incentive row as `JoiningsService.payouts` selects it. */
export type IncentivePiece = {
  id: string;
  status: IncentiveStatus;
  amountPaise: number;
  dueOn: Date;
  ruleName: string;
  recipient: { id: string; name: string };
  heldAt: Date | null;
};

/** The latest vendor payout row as `JoiningsService.payouts` selects it. */
export type VendorPayoutPiece = {
  id: string;
  status: VendorPayoutStatus;
  amountPaise: number;
  adjustmentPaise: number;
  paidPaise: number;
  dueOn: Date;
  vendor: { id: string; name: string };
};

/**
 * The payouts of one joining shaped for the caller's role (T-2366, D-22366). For `canSeeAllJoiningPayouts` the client
 * fee and the vendor payout (null when there is none) are added; for any other role the two keys are left out, never
 * sent as null, so a Recruiter's response has no trace of them. The incentives are what the caller's scope read; what is
 * expected and not raised yet, and the slab label, are the Lineups and Joinings ones (T-2514a, D-22514).
 */
export function shapePayouts(
  role: Role,
  joiningId: string,
  pieces: {
    fee: FeePiece | null;
    incentives: IncentivePiece[];
    expected: ExpectedIncentive[];
    inMonthlySlab: boolean;
    vendorPayout: VendorPayoutPiece | null;
  },
): JoiningPayoutsResponse {
  const incentives = pieces.incentives.map((i) => ({
    id: i.id,
    status: i.status,
    amountPaise: i.amountPaise,
    dueOn: fromDbDate(i.dueOn) as string,
    ruleName: i.ruleName,
    recipient: i.recipient,
    held: i.heldAt !== null,
  }));
  const incentiveState: IncentiveState =
    incentives.length > 0 ? 'RAISED' : 'NOT_RAISED';
  const { expected, inMonthlySlab } = pieces;
  const base = {
    joiningId,
    incentiveState,
    incentives,
    expected,
    inMonthlySlab,
  };
  if (!canSeeAllJoiningPayouts(role)) return base;
  const p = pieces.vendorPayout;
  return {
    ...base,
    clientFee: pieces.fee ?? {
      amountPaise: null,
      basis: null,
      missing: null,
      fromSnapshot: false,
    },
    vendorPayout: p
      ? {
          id: p.id,
          status: p.status,
          amountPaise: p.amountPaise + p.adjustmentPaise,
          outstandingPaise:
            p.status === 'CANCELLED' ? 0 : payoutOutstandingPaise(p),
          dueOn: fromDbDate(p.dueOn) as string,
          vendor: p.vendor,
        }
      : null,
  };
}

/** The incentive statuses a joining's recruiter amount sums (T-2464): owed or paid, never rejected, cancelled or lapsed. */
export const LIVE_INCENTIVE_STATUSES = ['PENDING', 'APPROVED', 'PAID'] as const;

/**
 * One joining's money on the list (T-2464, D-22464a), for `canSeeAllJoiningPayouts` only (the service reads nothing for
 * any other role). The vendor amount is the latest live payout's amount plus its adjustment, as `shapePayouts` shows it;
 * a fee that cannot be priced stays null, never 0, and so does an incentive sum with nothing raised (T-2514). The payment terms are `creditDaysFor`, as the invoice's
 * due day (T-2508): the JD's terms (the Joined snapshot, else the live approved JD), else the client's credit days, else
 * the agency default.
 */
export function shapeJoiningAmounts(pieces: {
  clientFeePaise: number | null;
  paymentTermsDays: number | null;
  clientCreditDays: number | null;
  defaultDueDays: number;
  vendorPayout: { amountPaise: number; adjustmentPaise: number } | null;
  incentivePaise: number | null;
}): {
  clientFeePaise: number | null;
  vendorPayoutPaise: number | null;
  incentivePaise: number | null;
  paymentTermsDays: number;
} {
  const p = pieces.vendorPayout;
  return {
    clientFeePaise: pieces.clientFeePaise,
    vendorPayoutPaise: p ? p.amountPaise + p.adjustmentPaise : null,
    incentivePaise: pieces.incentivePaise,
    paymentTermsDays: creditDaysFor(
      pieces.paymentTermsDays,
      pieces.clientCreditDays,
      pieces.defaultDueDays,
    ),
  };
}
