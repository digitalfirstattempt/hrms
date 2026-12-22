import {
  DISBURSEMENT_STATUSES,
  type DisbursementStatus,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { DisbursementPerson } from './payroll-disbursement.response.js';
import {
  SETTLEMENT_PAYMENT_STATES,
  type SettlementPaymentState,
} from '../../common/settlement-payment-state.js';

/** One recorded bank payment, refusal or reversal of a final settlement (T-1092, D-1105). */
export class SettlementPaymentResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  settlementId: string;

  @ApiProperty({ enum: DISBURSEMENT_STATUSES })
  status: DisbursementStatus;

  @ApiProperty({ description: 'Integer paise; the settlement net.' })
  amountPaise: number;

  @ApiProperty()
  reference: string;

  @ApiProperty({ type: String, format: 'date' })
  paidOn: string;

  @ApiProperty({ nullable: true, type: String })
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

/** An approved settlement with what the bank has done about it. */
export class SettlementPaymentRow {
  @ApiProperty({ format: 'uuid' })
  settlementId: string;

  @ApiProperty({ format: 'uuid' })
  deploymentId: string;

  @ApiProperty({ type: DisbursementPerson })
  employee: DisbursementPerson;

  @ApiProperty({ example: '2026-11' })
  month: string;

  @ApiProperty({ type: String, format: 'date' })
  lastWorkingDay: string;

  @ApiProperty({ description: 'Integer paise.' })
  netPaise: number;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  approvedAt: string | null;

  /** NOTHING_DUE when the net is 0: there is nothing to pay and it is not counted as unpaid. */
  @ApiProperty({ enum: SETTLEMENT_PAYMENT_STATES })
  state: SettlementPaymentState;

  @ApiProperty({ description: 'Payments the bank refused.' })
  failedCount: number;

  @ApiProperty({ description: 'Payments the bank took back.' })
  reversedCount: number;

  @ApiProperty({ type: [SettlementPaymentResponse] })
  payments: SettlementPaymentResponse[];
}

export class SettlementPaymentTotals {
  @ApiProperty({ description: 'Net of every approved settlement matched.' })
  approvedPaise: number;

  @ApiProperty()
  paidPaise: number;

  @ApiProperty()
  unpaidPaise: number;

  @ApiProperty()
  unpaidCount: number;
}

export class SettlementPaymentPage implements Page<SettlementPaymentRow> {
  @ApiProperty({ type: [SettlementPaymentRow] })
  items: SettlementPaymentRow[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  @ApiProperty({ type: SettlementPaymentTotals })
  totals: SettlementPaymentTotals;
}
