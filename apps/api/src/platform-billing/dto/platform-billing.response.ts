import {
  BILLING_INTERVALS,
  INVOICE_STANDINGS,
  PAYMENT_METHODS,
  PLATFORM_INVOICE_STATUSES,
  PLATFORM_TRANSACTION_KINDS,
  SUBSCRIPTION_STATUSES,
  type BillingInterval,
  type InvoiceStanding,
  type Page,
  type PaymentMethod,
  type PlatformInvoiceStatus,
  type PlatformTransactionKind,
  type SubscriptionStatus,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** A platform invoice (T-825, F-092, D-740): every printed value was copied when it was issued. Amounts are integer paise. */
export class PlatformInvoiceResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** The internal reference number, shown as PINV-0001. */
  @ApiProperty()
  code: number;

  /** The statutory number, such as SUB/26-27/0001. */
  @ApiProperty()
  number: string;

  @ApiProperty({ format: 'uuid' })
  agencyId: string;

  @ApiProperty()
  agencyName: string;

  @ApiProperty()
  planName: string;

  @ApiProperty({ enum: BILLING_INTERVALS })
  interval: BillingInterval;

  @ApiProperty({ type: String, format: 'date-time' })
  periodStart: string;

  @ApiProperty({ type: String, format: 'date-time' })
  periodEnd: string;

  @ApiProperty({ type: String, format: 'date' })
  invoiceDate: string;

  @ApiProperty({ type: String, format: 'date' })
  dueDate: string;

  @ApiProperty()
  sellerName: string;

  @ApiProperty()
  sellerGstin: string;

  @ApiProperty({ type: String, nullable: true })
  sellerAddress: string | null;

  @ApiProperty({ type: String, nullable: true })
  sellerPan: string | null;

  @ApiProperty({ type: String, nullable: true })
  sacCode: string | null;

  @ApiProperty({ example: 'Karnataka (29)' })
  placeOfSupply: string;

  @ApiProperty()
  buyerName: string;

  @ApiProperty({ type: String, nullable: true })
  buyerGstin: string | null;

  @ApiProperty({ type: String, nullable: true })
  buyerAddress: string | null;

  @ApiProperty()
  interState: boolean;

  @ApiProperty()
  subtotalPaise: number;

  @ApiProperty()
  gstRatePercent: number;

  @ApiProperty()
  cgstPaise: number;

  @ApiProperty()
  sgstPaise: number;

  @ApiProperty()
  igstPaise: number;

  @ApiProperty()
  totalPaise: number;

  @ApiProperty()
  totalInWords: string;

  @ApiProperty({ enum: PLATFORM_INVOICE_STATUSES })
  status: PlatformInvoiceStatus;

  /** Open, part paid, paid, overdue or void, worked out by the API. */
  @ApiProperty({ enum: INVOICE_STANDINGS })
  standing: InvoiceStanding;

  /** Live payments only. */
  @ApiProperty()
  paidPaise: number;

  /** Still owed; 0 for a void invoice. */
  @ApiProperty()
  outstandingPaise: number;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  voidedAt: string | null;

  @ApiProperty({ type: String, nullable: true })
  voidReason: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  issuedAt: string;

  /** Null when the system issued it at renewal. */
  @ApiProperty({ type: String, nullable: true })
  issuedByName: string | null;
}

export class PlatformInvoicePage implements Page<PlatformInvoiceResponse> {
  @ApiProperty({ type: [PlatformInvoiceResponse] })
  items: PlatformInvoiceResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** What `POST /platform/billing/invoices` answers: the invoice, and whether this call made it. */
export class IssuedPlatformInvoiceResponse {
  @ApiProperty({ type: PlatformInvoiceResponse })
  invoice: PlatformInvoiceResponse;

  /** False when the period already had a live invoice and that one is returned. */
  @ApiProperty()
  created: boolean;
}

export class PlatformPaymentResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Shown as PPAY-0001. */
  @ApiProperty()
  code: number;

  @ApiProperty({ format: 'uuid' })
  invoiceId: string;

  @ApiProperty()
  invoiceNumber: string;

  @ApiProperty({ format: 'uuid' })
  agencyId: string;

  @ApiProperty()
  agencyName: string;

  @ApiProperty()
  amountPaise: number;

  @ApiProperty({ type: String, format: 'date' })
  receivedOn: string;

  @ApiProperty({ enum: PAYMENT_METHODS })
  method: PaymentMethod;

  @ApiProperty({ type: String, nullable: true })
  reference: string | null;

  @ApiProperty({ type: String, nullable: true })
  notes: string | null;

  @ApiProperty()
  recordedByName: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  reversedAt: string | null;

  @ApiProperty({ type: String, nullable: true })
  reversalReason: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class PlatformPaymentPage implements Page<PlatformPaymentResponse> {
  @ApiProperty({ type: [PlatformPaymentResponse] })
  items: PlatformPaymentResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

export class PlatformTransactionResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: PLATFORM_TRANSACTION_KINDS })
  kind: PlatformTransactionKind;

  @ApiProperty({ format: 'uuid' })
  agencyId: string;

  @ApiProperty()
  agencyName: string;

  @ApiProperty({ format: 'uuid' })
  invoiceId: string;

  @ApiProperty()
  invoiceNumber: string;

  /** The payment's PPAY number, for a payment step. */
  @ApiProperty({ type: Number, nullable: true })
  paymentCode: number | null;

  /** Always positive; the kind says which way it moves what the agency owes. */
  @ApiProperty()
  amountPaise: number;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  /** Null when the system did it. */
  @ApiProperty({ type: String, nullable: true })
  actorName: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class PlatformTransactionPage implements Page<PlatformTransactionResponse> {
  @ApiProperty({ type: [PlatformTransactionResponse] })
  items: PlatformTransactionResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** The agency's own billing standing. */
export class BillingSummaryResponse {
  @ApiProperty()
  outstandingPaise: number;

  @ApiProperty()
  overduePaise: number;

  @ApiProperty()
  openInvoices: number;

  @ApiProperty()
  paidPaise: number;
}

/** Who the platform bills the agency as. The name falls back to the agency's own. */
export class BillingDetailsResponse {
  @ApiProperty()
  name: string;

  @ApiProperty({ type: String, nullable: true })
  gstin: string | null;

  @ApiProperty({ type: String, nullable: true })
  address: string | null;

  /** The state the GSTIN names, for the confirmation line. */
  @ApiProperty({ type: String, nullable: true })
  placeOfSupply: string | null;
}

/** One agency in the platform operator's billing list. */
export class PlatformBillingAgencyResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  code: number;

  @ApiProperty()
  name: string;

  @ApiProperty({ type: String, nullable: true })
  planName: string | null;

  @ApiProperty({ enum: SUBSCRIPTION_STATUSES, nullable: true })
  subscriptionStatus: SubscriptionStatus | null;

  @ApiProperty({ type: Number, nullable: true })
  pricePaise: number | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  currentPeriodEnd: string | null;

  /** True when the current period already has a live invoice. */
  @ApiProperty()
  currentPeriodInvoiced: boolean;

  @ApiProperty()
  outstandingPaise: number;
}

export class PlatformBillingAgencyPage implements Page<PlatformBillingAgencyResponse> {
  @ApiProperty({ type: [PlatformBillingAgencyResponse] })
  items: PlatformBillingAgencyResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** The platform's seller profile on subscription invoices (T-1584, D-816). Every field is null until it is set. */
export class SellerProfileResponse {
  @ApiProperty({ type: String, nullable: true })
  legalName: string | null;

  @ApiProperty({ type: String, nullable: true })
  gstin: string | null;

  @ApiProperty({ type: String, nullable: true })
  address: string | null;

  @ApiProperty({ type: String, nullable: true })
  sacCode: string | null;

  /** The state the GSTIN names. */
  @ApiProperty({ type: String, nullable: true })
  placeOfSupply: string | null;
}

export class PlatformCreditNoteResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** PCN-0001. */
  @ApiProperty()
  code: string;

  /** SCN/26-27/0001. */
  @ApiProperty()
  number: string;

  @ApiProperty({ format: 'uuid' })
  agencyId: string;

  @ApiProperty()
  agencyName: string;

  @ApiProperty({ format: 'uuid' })
  invoiceId: string;

  /** The invoice credited. */
  @ApiProperty()
  invoiceNumber: string;

  @ApiProperty({ example: '2026-11-18' })
  noteDate: string;

  @ApiProperty()
  unusedDays: number;

  @ApiProperty()
  totalDays: number;

  @ApiProperty()
  subtotalPaise: number;

  @ApiProperty()
  cgstPaise: number;

  @ApiProperty()
  sgstPaise: number;

  @ApiProperty()
  igstPaise: number;

  @ApiProperty()
  totalPaise: number;

  @ApiProperty()
  totalInWords: string;

  @ApiProperty()
  reason: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class PlatformCreditNotePage implements Page<PlatformCreditNoteResponse> {
  @ApiProperty({ type: [PlatformCreditNoteResponse] })
  items: PlatformCreditNoteResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
