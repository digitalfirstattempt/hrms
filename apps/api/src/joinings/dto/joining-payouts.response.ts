import {
  INCENTIVE_STATUSES,
  type IncentiveStatus,
  VENDOR_PAYOUT_STATUSES,
  type VendorPayoutStatus,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { FEE_INPUTS, type FeeInput } from '../../invoices/expected-invoice.js';
import { JOINING_FEE_BASES, type JoiningFeeBasis } from '../joining-payouts.js';
import { ExpectedIncentiveLine } from '../../incentives/dto/expected-incentive.response.js';
import { SubmissionPerson } from '../../submissions/dto/submission.response.js';
import { INCENTIVE_STATES, type IncentiveState } from '../joining-payouts.js';

/**
 * The fee the client is billed for the joining (T-2366): `expectedAmount` over the rate snapshot taken at Joined, else
 * the live approved JD and the client's terms in force, the same rule the raise and the billing-due list price by.
 */
export class JoiningClientFee {
  /** Integer paise before GST; null when nothing prices the joining yet. */
  @ApiProperty({ type: 'integer', nullable: true })
  amountPaise: number | null;

  /** Where the amount came from (`INVOICE` once billed, T-2522); null with no amount. */
  @ApiProperty({ enum: JOINING_FEE_BASES, nullable: true })
  basis: JoiningFeeBasis | null;

  /** The joining value the fee waits for (offered CTC or take-home); null when none is missing. */
  @ApiProperty({ enum: FEE_INPUTS, nullable: true })
  missing: FeeInput | null;

  /** True when the commercial was copied at Joined (the rate snapshot), false while it reads the live JD and client. */
  @ApiProperty()
  fromSnapshot: boolean;
}

/** One incentive the joining earned, in the caller's incentive scope (T-2366). */
export class JoiningIncentive {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: INCENTIVE_STATUSES })
  status: IncentiveStatus;

  /** Integer paise, always above zero. */
  @ApiProperty({ type: 'integer' })
  amountPaise: number;

  /** `YYYY-MM-DD`: the day it falls due. */
  @ApiProperty({ type: String, format: 'date' })
  dueOn: string;

  /** The rule (or job term) it was raised by, as named then. */
  @ApiProperty()
  ruleName: string;

  @ApiProperty({ type: SubmissionPerson })
  recipient: SubmissionPerson;

  /** True while a drop holds it (T-1748). */
  @ApiProperty()
  held: boolean;
}

/** The vendor that sourced the joiner, on its payout. */
export class JoiningPayoutVendor {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** The joining's latest vendor payout in the caller's payout scope (T-2366). */
export class JoiningVendorPayout {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: VENDOR_PAYOUT_STATUSES })
  status: VendorPayoutStatus;

  /** What is owed in integer paise: the amount plus its adjustments. */
  @ApiProperty({ type: 'integer' })
  amountPaise: number;

  /** What is still to pay (`payoutOutstandingPaise`); 0 once cancelled. */
  @ApiProperty({ type: 'integer' })
  outstandingPaise: number;

  /** `YYYY-MM-DD`. */
  @ApiProperty({ type: String, format: 'date' })
  dueOn: string;

  @ApiProperty({ type: JoiningPayoutVendor })
  vendor: JoiningPayoutVendor;
}

/**
 * The three payouts of one joining, shaped per role (T-2366, D-22366): the client fee and the vendor payout only for
 * `JOINING_PAYOUT_ALL_ROLES` (the keys are left out for any other role), the incentives for every caller in their
 * incentive scope (a Recruiter only their own). Read only: nothing is raised here.
 */
export class JoiningPayoutsResponse {
  @ApiProperty({ format: 'uuid' })
  joiningId: string;

  /** Left out for a role outside `JOINING_PAYOUT_ALL_ROLES`. */
  @ApiPropertyOptional({ type: JoiningClientFee })
  clientFee?: JoiningClientFee;

  /** NOT_RAISED until the raise sweep writes an incentive the caller may read; RAISED once one is listed. */
  @ApiProperty({ enum: INCENTIVE_STATES })
  incentiveState: IncentiveState;

  /** Soonest due first. */
  @ApiProperty({ type: [JoiningIncentive] })
  incentives: JoiningIncentive[];

  /**
   * What the raise will write and has not yet (T-2514a, D-22514): the same lines Lineups, Joinings and My incentives show,
   * for the people whose payout the caller reads. Never part of `incentives`; empty for Accounts.
   */
  @ApiProperty({ type: [ExpectedIncentiveLine] })
  expected: ExpectedIncentiveLine[];

  /** True when the joining counts in a monthly slab, which pays per month and has no amount per candidate. */
  @ApiProperty()
  inMonthlySlab: boolean;

  /** Null when the joining has no payout the caller may read. Left out for a role outside `JOINING_PAYOUT_ALL_ROLES`. */
  @ApiPropertyOptional({ type: JoiningVendorPayout, nullable: true })
  vendorPayout?: JoiningVendorPayout | null;
}
