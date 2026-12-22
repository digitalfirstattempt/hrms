import {
  CONTRACT_END_SOURCES,
  type ContractEndSource,
  CLIENT_APPROVAL_STATUSES,
  CLIENT_FEE_CTC_BASES,
  CLIENT_BILLING_CYCLES,
  CLIENT_DROP_PAYOUT_RULES,
  CLIENT_FEE_MODELS,
  CLIENT_SERVICE_TYPES,
  CLIENT_SOURCING_FEE_BASES,
  CLIENT_STATUSES,
  CLIENT_SUBMISSION_FIELDS,
  type ClientApprovalStatus,
  type ClientFeeCtcBasis,
  type ClientBillingCycle,
  type ClientDropPayoutRule,
  type ClientFeeModel,
  type ClientServiceType,
  type ClientSourcingFeeBasis,
  type ClientStatus,
  type CustomFieldValue,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import {
  BillingTermsResponse,
  PaymentTermsResponse,
} from './billing-terms.response.js';

/** One place a client hires for (T-2051, D-2130). */
export class ClientLocationResponse {
  @ApiProperty()
  city: string;

  @ApiProperty({ type: String, nullable: true })
  state: string | null;

  @ApiProperty({ type: String, nullable: true })
  address: string | null;
}

/** The Manager who runs a client. */
export class ClientManager {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** A client's primary contact, shown in the list. */
export class ClientPrimaryContact {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ type: String, nullable: true })
  email: string | null;

  @ApiProperty({ type: String, nullable: true })
  phone: string | null;
}

/** A client, in the list and as the body of get, create, update and archive. */
export class ClientResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Human code; show it as `CLI-0001`. */
  @ApiProperty()
  code: number;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: CLIENT_STATUSES })
  status: ClientStatus;

  @ApiProperty({ type: String, nullable: true })
  industry: string | null;

  @ApiProperty({ type: String, nullable: true })
  gstin: string | null;

  @ApiProperty({ type: String, nullable: true })
  address: string | null;

  @ApiProperty({ type: String, nullable: true })
  city: string | null;

  @ApiProperty({ type: String, nullable: true })
  state: string | null;

  /** The places the client hires for (T-2051), by city. `city`, `state` and `address` above are the billing address. */
  @ApiProperty({ type: [ClientLocationResponse] })
  locations: ClientLocationResponse[];

  @ApiProperty({ type: Number, nullable: true })
  billingDays: number | null;

  /** Days after the invoice date an invoice falls due; null = the Owner's default `invoices.defaultDueDays`. */
  @ApiProperty({ type: Number, nullable: true })
  creditDays: number | null;

  /** The payment days billing uses for the client: its `creditDays`, else the agency default (T-2508). */
  @ApiProperty({ type: PaymentTermsResponse })
  paymentTerms: PaymentTermsResponse;

  /** Days after a placed candidate drops within which the client expects a replacement; null = none set (T-1650). */
  @ApiProperty({ type: Number, nullable: true })
  replacementDeadlineDays: number | null;

  /** Replacement conditions in the client's words (T-2344); null = none set. */
  @ApiProperty({ type: String, nullable: true })
  replacementConditions: string | null;

  /** How often the client is billed (T-2344); null = none agreed. */
  @ApiProperty({ enum: CLIENT_BILLING_CYCLES, nullable: true })
  billingCycle: ClientBillingCycle | null;

  /** What a drop after joining inside the replacement period does to the vendor payout and the incentive (T-2367). */
  @ApiProperty({ enum: CLIENT_DROP_PAYOUT_RULES })
  dropPayoutRule: ClientDropPayoutRule;

  /** How the recruitment fee is earned; null for a Payroll Staffing client, which has no recruitment fee (T-2344c). */
  @ApiProperty({ enum: CLIENT_FEE_MODELS, nullable: true })
  feeModel: ClientFeeModel | null;

  @ApiProperty({ enum: CLIENT_SERVICE_TYPES })
  serviceType: ClientServiceType;

  /** Integer paise. */
  @ApiProperty({ type: Number, nullable: true })
  feePaise: number | null;

  @ApiProperty({ enum: CLIENT_FEE_CTC_BASES, nullable: true })
  feeCtcBasis: ClientFeeCtcBasis | null;

  /** The fee terms billing uses today (T-2507): show these as the client's fee, not `feePaise` alone. Null for a role that may not see fees. */
  @ApiProperty({ type: BillingTermsResponse, nullable: true })
  billingTerms: BillingTermsResponse | null;

  /** Integer paise; one-time, apart from `feePaise` (T-1642). */
  @ApiProperty({ type: Number, nullable: true })
  sourcingFeePaise: number | null;

  /** The sourcing fee as a share of the client's fee basis (`sourcingFeeCtcBasis`, else `feeCtcBasis`, annual CTC when null), in basis points (T-2053, T-2306, T-2312); at most one of this and `sourcingFeePaise` is set. Null for a role that may not see fees. */
  @ApiProperty({ type: Number, nullable: true, minimum: 1, maximum: 10000 })
  sourcingFeeBasisPoints: number | null;

  /** Extra candidate fields this client needs before a candidate is put forward (T-2316): `CLIENT_SUBMISSION_FIELDS` keys. */
  @ApiProperty({ enum: CLIENT_SUBMISSION_FIELDS, isArray: true })
  requiredSubmissionFields: string[];

  /** What the percent sourcing fee is a share of; null = it follows `feeCtcBasis` (T-2312). Null for a role that may not see fees. */
  @ApiProperty({ enum: CLIENT_SOURCING_FEE_BASES, nullable: true })
  sourcingFeeCtcBasis: ClientSourcingFeeBasis | null;

  @ApiProperty({ type: Number, nullable: true })
  targetJoinings: number | null;

  /** Business date, `YYYY-MM-DD`. */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  closingDate: string | null;

  /** Business date, `YYYY-MM-DD` (T-773). */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  contractStartsOn: string | null;

  /** Business date, `YYYY-MM-DD`, never before `contractStartsOn` (T-773). */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  contractEndsOn: string | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Whole India days until the contract ends (0 = today, negative = an agreement already past its end) while the client is on the renewal worklist (T-773, T-2507); otherwise null. The chip on the clients list shows exactly when this is set.',
  })
  contractEndsInDays: number | null;

  @ApiProperty({
    enum: CONTRACT_END_SOURCES,
    nullable: true,
    description:
      'What `contractEndsInDays` counts to: the contract end date on the client, or the expiry of an agreement. Null when it is null.',
  })
  contractEndsFrom: ContractEndSource | null;

  @ApiProperty({
    enum: CLIENT_APPROVAL_STATUSES,
    description:
      'Onboarding approval (T-831). Clients that existed before it are APPROVED.',
  })
  approvalStatus: ClientApprovalStatus;

  /** Who decided and when; null while PENDING and on clients approved before T-831. */
  @ApiProperty({ type: ClientManager, nullable: true })
  approvalDecidedBy: ClientManager | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  approvalDecidedAt: string | null;

  /** Why it was rejected. */
  @ApiProperty({ type: String, nullable: true })
  approvalReason: string | null;

  @ApiProperty({ type: ClientManager })
  manager: ClientManager;

  /** The named onboarding owner (T-1715, D-2191); null = the agency's default, else the Manager. */
  @ApiProperty({ type: ClientManager, nullable: true })
  onboardingOwner: ClientManager | null;

  @ApiProperty({ type: ClientPrimaryContact, nullable: true })
  primaryContact: ClientPrimaryContact | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  archivedAt: string | null;

  @ApiProperty({
    type: ClientManager,
    nullable: true,
    description:
      'Who archived it (T-461). Null while active, and for clients archived before it was recorded.',
  })
  archivedBy: ClientManager | null;

  /** Values of the agency's custom client fields by field id, without the ones hidden from the caller's role (T-2421, D-22407). */
  @ApiProperty({
    type: 'object',
    additionalProperties: {
      oneOf: [
        { type: 'string' },
        { type: 'number' },
        { type: 'boolean' },
        { type: 'array', items: { type: 'string' } },
      ],
    },
  })
  customFields: Record<string, CustomFieldValue>;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class ClientPage implements Page<ClientResponse> {
  @ApiProperty({ type: [ClientResponse] })
  items: ClientResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
