import {
  CLIENT_AGREEMENT_KINDS,
  CLIENT_AGREEMENT_STATUSES,
  DEPLOYMENT_EVENT_KINDS,
  SETTLEMENT_STATUSES,
  TAX_REGIMES,
  type ClientAgreementKind,
  type ClientAgreementStatus,
  type DeploymentEventKind,
  type Page,
  type SettlementStatus,
  type TaxRegime,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { ClientEscalationClient } from '../../clients/dto/client-escalation.response.js';
import { PersonSummary } from '../../common/person-summary.response.js';
import {
  SETTLEMENT_PAYMENT_STATES,
  type SettlementPaymentState,
} from '../../common/settlement-payment-state.js';
import { DeploymentResponse } from './deployment.response.js';

export class DeploymentEventRelated {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  clientName: string;

  @ApiProperty()
  site: string;
}

/** One lifecycle step of a deployment (T-904, F-171, D-354). */
export class DeploymentEventResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: DEPLOYMENT_EVENT_KINDS })
  kind: DeploymentEventKind;

  @ApiProperty({ type: String, format: 'date' })
  effectiveOn: string;

  @ApiProperty({ type: String, nullable: true })
  reason: string | null;

  /** The other end of a transfer, when it is in the caller's scope. */
  @ApiProperty({ type: DeploymentEventRelated, nullable: true })
  related: DeploymentEventRelated | null;

  @ApiProperty({ type: PersonSummary })
  createdBy: PersonSummary;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class DeploymentEventPage implements Page<DeploymentEventResponse> {
  @ApiProperty({ type: [DeploymentEventResponse] })
  items: DeploymentEventResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

export class SettlementLineResponse {
  @ApiProperty()
  name: string;

  @ApiProperty()
  amountPaise: number;
}

/** The final settlement draft of an exit, integer paise (T-904, D-355). Owner and Accounts only. */
export class SettlementResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  deploymentId: string;

  @ApiProperty({ enum: SETTLEMENT_STATUSES })
  status: SettlementStatus;

  @ApiProperty({ type: String, format: 'date' })
  lastWorkingDay: string;

  /** `YYYY-MM`, the month the pending salary is for. */
  @ApiProperty({ example: '2026-11' })
  month: string;

  @ApiProperty()
  monthlySalaryPaise: number;

  @ApiProperty()
  workedDays: number;

  @ApiProperty()
  workingDays: number;

  @ApiProperty()
  coveredByPayslip: boolean;

  @ApiProperty()
  salaryDuePaise: number;

  @ApiProperty()
  unpaidLeaveHalfDays: number;

  @ApiProperty()
  unpaidLeavePaise: number;

  @ApiProperty()
  deductionsPaise: number;

  @ApiProperty({ type: [SettlementLineResponse] })
  deductionLines: SettlementLineResponse[];

  /** The person's stored notice period in days when the draft was made; null = none stored (T-1091, D-965). */
  @ApiProperty({ type: 'integer', nullable: true })
  noticePeriodDays: number | null;

  /** The day notice was given; null = none given. */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  noticeGivenOn: string | null;

  /** Stored notice days not served by the last working day. */
  @ApiProperty()
  noticeShortDays: number;

  /** Monthly salary / 30, half-up, paise. */
  @ApiProperty()
  dailySalaryPaise: number;

  /** Days short x daily salary, as far as the pay left after deductions covers it. */
  @ApiProperty()
  noticeShortfallPaise: number;

  /** The part of the shortfall the pay could not cover, paise. */
  @ApiProperty()
  noticeShortfallUnrecoveredPaise: number;

  /** Earning components, pro-rated by days worked, as the payslip has them (T-1090, D-1131). */
  @ApiProperty()
  earningsPaise: number;

  @ApiProperty({ type: [SettlementLineResponse] })
  earningLines: SettlementLineResponse[];

  /** Approved incentives owed, paid when the settlement is approved. */
  @ApiProperty()
  incentivesPaise: number;

  /** TDS true-up on the year's income, paise. Negative = TDS the payslips over-withheld, refunded. */
  @ApiProperty()
  tdsPaise: number;

  @ApiProperty({ enum: TAX_REGIMES, nullable: true })
  tdsRegime: TaxRegime | null;

  @ApiProperty()
  netPaise: number;

  @ApiProperty({ type: String, format: 'date-time' })
  computedAt: string;

  @ApiProperty({ type: PersonSummary, nullable: true })
  approvedBy: PersonSummary | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  approvedAt: string | null;

  /** What the bank has done about it, as on Payroll > Disbursement; null while it is a draft (D-22508b). */
  @ApiProperty({ enum: SETTLEMENT_PAYMENT_STATES, nullable: true })
  paymentState: SettlementPaymentState | null;

  /** The day the bank paid it; null until then. */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  paidOn: string | null;
}

export class DeploymentTransferResponse {
  /** The ended deployment. */
  @ApiProperty({ type: DeploymentResponse })
  from: DeploymentResponse;

  /** The new active deployment. */
  @ApiProperty({ type: DeploymentResponse })
  to: DeploymentResponse;
}

export class DeploymentExitResponse {
  @ApiProperty({ type: DeploymentResponse })
  deployment: DeploymentResponse;

  /** The settlement draft, only for Owner and Accounts; null for others or when none could be made. */
  @ApiProperty({ type: SettlementResponse, nullable: true })
  settlement: SettlementResponse | null;

  /** Why no draft was made (weekly pay, no salary set); null otherwise. */
  @ApiProperty({ type: String, nullable: true })
  settlementNote: string | null;

  /** How many people the contract this person left is now under its committed headcount; null with no commitment or while it is met (T-1093, D-1112). */
  @ApiProperty({ type: Number, nullable: true })
  underCommitmentBy: number | null;
}

export class BulkExitResult {
  @ApiProperty({ format: 'uuid' })
  deploymentId: string;

  /** True when this person was exited and (for Owner and Accounts, where possible) a draft made. */
  @ApiProperty()
  ok: boolean;

  /** The exit result; null when it failed. */
  @ApiProperty({ type: DeploymentExitResponse, nullable: true })
  exit: DeploymentExitResponse | null;

  /** Why this one failed; null when it worked. */
  @ApiProperty({ type: String, nullable: true })
  error: string | null;
}

/** One entry per requested deployment, in request order. Each exit is its own transaction (D-1107). */
export class BulkExitResponse {
  @ApiProperty({ type: [BulkExitResult] })
  results: BulkExitResult[];

  @ApiProperty()
  exited: number;

  @ApiProperty()
  failed: number;
}

export class ContractImpactAgreement {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  title: string;

  @ApiProperty({ enum: CLIENT_AGREEMENT_KINDS })
  kind: ClientAgreementKind;

  @ApiProperty({ enum: CLIENT_AGREEMENT_STATUSES })
  status: ClientAgreementStatus;

  @ApiProperty({ type: String, format: 'date' })
  effectiveOn: string;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  expiresOn: string | null;
}

/**
 * What an exit (or the exit already made) does to the client's contract, read-only (T-904, D-356).
 * The impact is the deployed headcount before and after, against the agreement's committed headcount (T-1093, D-1112).
 */
export class ContractImpactResponse {
  @ApiProperty({ format: 'uuid' })
  deploymentId: string;

  @ApiProperty({ type: ClientEscalationClient })
  client: ClientEscalationClient;

  @ApiProperty({ type: ContractImpactAgreement, nullable: true })
  agreement: ContractImpactAgreement | null;

  /** True while the deployment still counts in the headcount (ACTIVE). */
  @ApiProperty()
  countsInHeadcount: boolean;

  /** Active deployments of the client now. */
  @ApiProperty()
  clientHeadcount: number;

  @ApiProperty()
  clientHeadcountAfterExit: number;

  /** Active deployments on this contract now; null without a contract. */
  @ApiProperty({ type: Number, nullable: true })
  agreementHeadcount: number | null;

  @ApiProperty({ type: Number, nullable: true })
  agreementHeadcountAfterExit: number | null;

  /** The agreement's committed headcount; null without a contract or a commitment. */
  @ApiProperty({ type: Number, nullable: true })
  committedHeadcount: number | null;

  /** True when the headcount after this exit is under the commitment. */
  @ApiProperty()
  underCommitmentAfterExit: boolean;
}
