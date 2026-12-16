import { ForbiddenException } from '@nestjs/common';
import {
  canSeeLineupMoney,
  canWriteManagerRemark,
  LINEUP_STAGES,
  type Role,
} from '@fa/shared';
import { submissionScope } from '../common/data-scope.js';
import {
  LIVE_SUBMISSION,
  submissionSearch,
} from '../common/live-submission.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import type { Prisma } from '../generated/prisma/client.js';
import { shapeJoiningAmounts } from '../joinings/joining-payouts.js';
import { IN_FORCE_INVOICE_LINE } from '../joinings/joinings.service.js';
import type { LineupsQuery } from './dto/lineups.query.js';

/** 403 when someone other than the submission's owner writes the remark by reference (T-2471; the vendor has its own, T-2480). */
export const NOT_REFERENCE_WRITER =
  'Only the recruiter who owns this candidate can write the remark by reference.';

/** 403 when a role other than the Owner or a Manager writes the remark by manager (T-2471). */
export const NOT_MANAGER_REMARK_WRITER =
  'Only a Manager or the Owner can write the remark by manager.';

/**
 * A row that belongs on Lineups (T-2471, D-22475 line 11): the candidate has a post-interview outcome, or sits at
 * Selected, Joined or Dropped (`LINEUP_STAGES`). Holds no scope builder, so `OR` is safe here.
 */
export const LINEUP_ROW: Prisma.SubmissionWhereInput = {
  OR: [
    { postInterviewStatus: { not: null } },
    { stage: { in: [...LINEUP_STAGES] } },
  ],
};

/**
 * A billed Lineups row (T-2480, D-22475 line 6): an invoice line in force on the submission or on its joining, the
 * same rule as the row's Billed label (`SubmissionsService.billedOf`). Holds no scope builder, so `OR` is safe here.
 */
export const BILLED_LINEUP: Prisma.SubmissionWhereInput = {
  OR: [
    { invoiceLines: { some: IN_FORCE_INVOICE_LINE } },
    { joining: { invoiceLines: { some: IN_FORCE_INVOICE_LINE } } },
  ],
};

/**
 * The `where` of `GET /submissions/lineups` (T-2471): the caller's `submissionScope` (a Recruiter their own, a TL
 * their team's, a Manager their clients'), live (`LIVE_SUBMISSION`), on Lineups (`LINEUP_ROW`), plus the filters.
 * `billed` (T-2480) applies only for `canSeeLineupMoney` roles, who see the label; any other role's value is ignored,
 * so a Recruiter cannot learn which rows are billed by filtering. The list and its count use the same `where`.
 */
export function lineupsWhere(
  caller: Pick<SessionUser, 'id' | 'role' | 'agencyId'>,
  query: Pick<
    LineupsQuery,
    | 'q'
    | 'clientId'
    | 'requirementId'
    | 'postInterviewStatus'
    | 'stage'
    | 'billed'
  >,
): Prisma.SubmissionWhereInput {
  const filters: Prisma.SubmissionWhereInput[] = [
    submissionScope(caller),
    LIVE_SUBMISSION,
    LINEUP_ROW,
  ];
  if (query.clientId)
    filters.push({ requirement: { clientId: query.clientId } });
  if (query.requirementId) filters.push({ requirementId: query.requirementId });
  if (query.postInterviewStatus)
    filters.push({ postInterviewStatus: query.postInterviewStatus });
  if (query.stage) filters.push({ stage: query.stage });
  if (query.q) filters.push(submissionSearch(query.q));
  if (query.billed !== undefined && canSeeLineupMoney(caller.role)) {
    filters.push(query.billed ? BILLED_LINEUP : { NOT: BILLED_LINEUP });
  }
  return { AND: filters };
}

/** The money and labels of one Lineups row as the caller may see them (T-2471). */
export type LineupMoney = {
  /** The live incentives of the joining in the caller's payout scope (a Recruiter their own); null with no joining. */
  payoutPaise: number | null;
  /** The job's payment days, else the client's credit days (D-22475 line 8: every reader of the job). */
  paymentTermsDays: number | null;
  clientFeePaise?: number | null;
  vendorPayoutPaise?: number | null;
  billed?: boolean;
  replacement?: boolean;
};

/**
 * Shapes one Lineups row's money for the caller's role (T-2471, D-22475 lines 6 and 11), over `shapeJoiningAmounts`
 * (T-2464). Every role gets its own payout and the payment days. The client fee, the vendor payout, Billed and
 * Replacement are added for `canSeeLineupMoney` (Owner, Manager) only; for any other role the keys are left out,
 * never sent as null, so a Recruiter's row has no trace of them.
 */
export function shapeLineupMoney(
  role: Role,
  pieces: {
    hasJoining: boolean;
    incentivePaise: number;
    paymentTermsDays: number | null;
    clientCreditDays: number | null;
    clientFeePaise: number | null;
    vendorPayout: { amountPaise: number; adjustmentPaise: number } | null;
    billed: boolean;
    replacement: boolean;
  },
): LineupMoney {
  const amounts = shapeJoiningAmounts({
    clientFeePaise: pieces.clientFeePaise,
    paymentTermsDays: pieces.paymentTermsDays,
    clientCreditDays: pieces.clientCreditDays,
    vendorPayout: pieces.vendorPayout,
    incentivePaise: pieces.incentivePaise,
  });
  const base: LineupMoney = {
    payoutPaise: pieces.hasJoining ? amounts.incentivePaise : null,
    paymentTermsDays: amounts.paymentTermsDays,
  };
  if (!canSeeLineupMoney(role)) return base;
  return {
    ...base,
    clientFeePaise: amounts.clientFeePaise,
    vendorPayoutPaise: amounts.vendorPayoutPaise,
    billed: pieces.billed,
    replacement: pieces.replacement,
  };
}

/** Throws 403 unless the caller owns the submission (the staff side of the remark by reference, T-2471). */
export function assertReferenceRemarkWriter(
  caller: Pick<SessionUser, 'id'>,
  ownerId: string,
): void {
  if (caller.id !== ownerId) throw new ForbiddenException(NOT_REFERENCE_WRITER);
}

/** Throws 403 unless the caller is the Owner or a Manager (the remark by manager, T-2471). */
export function assertManagerRemarkWriter(
  caller: Pick<SessionUser, 'role'>,
): void {
  if (!canWriteManagerRemark(caller.role)) {
    throw new ForbiddenException(NOT_MANAGER_REMARK_WRITER);
  }
}
