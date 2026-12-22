import {
  DISBURSEMENT_EXCEPTIONS,
  DISBURSEMENT_STATES,
  DISBURSEMENT_STATUSES,
  type DisbursementException,
  type DisbursementState,
  type DisbursementStatus,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

export class DisbursementPerson {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** One payslip of the reconciliation: what is owed, what the bank has paid and what is left. */
export class ReconciliationRow {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ description: 'The payslip code number, shown as PAY-0001.' })
  code: number;

  @ApiProperty({ type: DisbursementPerson })
  employee: DisbursementPerson;

  @ApiProperty({ example: '2026-10' })
  month: string;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  weekStart: string | null;

  @ApiProperty({ description: 'Net pay, integer paise.' })
  netPaise: number;

  @ApiProperty({ description: 'Paid and not reversed, integer paise.' })
  disbursedPaise: number;

  @ApiProperty({ description: 'Net less paid, integer paise.' })
  balancePaise: number;

  @ApiProperty({ enum: DISBURSEMENT_STATES })
  state: DisbursementState;

  @ApiProperty({ enum: DISBURSEMENT_EXCEPTIONS, nullable: true })
  exception: DisbursementException | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'When the payslip was approved for payment; null until then.',
  })
  approvedAt: string | null;

  @ApiProperty({ type: DisbursementPerson, nullable: true })
  approvedBy: DisbursementPerson | null;

  @ApiProperty({
    description:
      'Whether the caller may approve it: not their own run, unless they are the Owner.',
  })
  canApprove: boolean;

  @ApiProperty({
    description:
      'Whether its approval may be revoked: approved and no bank payment, failure or reversal recorded.',
  })
  canRevoke: boolean;

  @ApiProperty()
  failedCount: number;

  @ApiProperty()
  reversedCount: number;
}

/** Totals over every payslip the filters match, not only this page. */
export class ReconciliationTotals {
  @ApiProperty({ description: 'Net pay of every match, integer paise.' })
  duePaise: number;

  @ApiProperty()
  disbursedPaise: number;

  @ApiProperty()
  balancePaise: number;

  @ApiProperty({
    description: 'Payslips with a failed, reversed or part payment.',
  })
  exceptionCount: number;

  @ApiProperty({ description: 'Payslips not yet approved for payment.' })
  unapprovedCount: number;

  @ApiProperty()
  pendingCount: number;

  @ApiProperty()
  partPaidCount: number;

  @ApiProperty()
  paidCount: number;
}

/** What the month's "Approve for payment" would approve for this caller, whatever the filters show (D-22508b). */
export class AwaitingApproval {
  @ApiProperty({ description: 'Payslips this caller may approve.' })
  count: number;

  @ApiProperty({ description: 'Their net pay, integer paise.' })
  netPaise: number;

  @ApiProperty({
    description:
      'Payslips the caller ran, which another person must approve. Not in `count`.',
  })
  needOtherApprover: number;
}

export class ReconciliationPage implements Page<ReconciliationRow> {
  @ApiProperty({ type: [ReconciliationRow] })
  items: ReconciliationRow[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  @ApiProperty({ type: ReconciliationTotals })
  totals: ReconciliationTotals;

  @ApiProperty({ type: AwaitingApproval })
  awaitingApproval: AwaitingApproval;
}

/** One recorded bank payment, refusal or reversal. */
export class DisbursementResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  payslipId: string;

  @ApiProperty({ enum: DISBURSEMENT_STATUSES })
  status: DisbursementStatus;

  @ApiProperty({ description: 'Integer paise.' })
  amountPaise: number;

  @ApiProperty()
  reference: string;

  @ApiProperty({ type: String, format: 'date' })
  paidOn: string;

  @ApiProperty({
    nullable: true,
    type: String,
    description: "The bank's reason, on a failed payment.",
  })
  failureReason: string | null;

  @ApiProperty({ nullable: true, type: String })
  reverseReason: string | null;

  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  reversedAt: string | null;

  @ApiProperty({ type: DisbursementPerson })
  recordedBy: DisbursementPerson;

  @ApiProperty({ type: DisbursementPerson, nullable: true })
  reversedBy: DisbursementPerson | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class DisbursementPage implements Page<DisbursementResponse> {
  @ApiProperty({ type: [DisbursementResponse] })
  items: DisbursementResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** What a batch wrote: one row per payslip. */
export class BatchDisbursementResponse {
  @ApiProperty({ type: [DisbursementResponse] })
  items: DisbursementResponse[];
}

/** What approving a month did: how many payslips were approved, and how many the caller ran themselves and a second person must approve. */
export class ApprovePayslipsResponse {
  @ApiProperty()
  approved: number;

  @ApiProperty()
  needOtherApprover: number;
}

export class RevokePayslipApprovalResponse {
  @ApiProperty()
  revoked: number;
}
