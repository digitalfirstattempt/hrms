import { PAYMENT_METHODS, type Page, type PaymentMethod } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';
import { PaymentClient } from './payment.response.js';

/** Why, by whom and when a receipt was voided. */
export class ReceiptVoidResponse {
  @ApiProperty()
  reason: string;

  @ApiProperty({ type: PersonSummary })
  voidedBy: PersonSummary;

  @ApiProperty({ type: String, format: 'date-time' })
  voidedAt: string;
}

/** A receipt in the list, and the body of every receipt route. Its allocations are `GET /payments?receiptId=`. */
export class ReceiptResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Shown as RCT-0001. */
  @ApiProperty()
  code: number;

  @ApiProperty({ type: PaymentClient })
  client: PaymentClient;

  /** Cash received, integer paise. */
  @ApiProperty()
  amountPaise: number;

  /** Allocated to invoices by live allocations, integer paise. */
  @ApiProperty()
  allocatedPaise: number;

  /** Still to allocate: received minus allocated, integer paise; 0 for a voided receipt. */
  @ApiProperty()
  unallocatedPaise: number;

  /** Business date, `YYYY-MM-DD`. */
  @ApiProperty({ type: String, format: 'date' })
  receivedOn: string;

  @ApiProperty({ enum: PAYMENT_METHODS })
  method: PaymentMethod;

  @ApiProperty({ type: String, nullable: true })
  reference: string | null;

  @ApiProperty({ type: String, nullable: true })
  notes: string | null;

  @ApiProperty({ type: PersonSummary })
  recordedBy: PersonSummary;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  /** Set when the receipt was voided: it no longer counts. */
  @ApiProperty({ type: ReceiptVoidResponse, nullable: true })
  voided: ReceiptVoidResponse | null;
}

export class ReceiptPage implements Page<ReceiptResponse> {
  @ApiProperty({ type: [ReceiptResponse] })
  items: ReceiptResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  /** Cash received over every live receipt matching the filters, not just this page. */
  @ApiProperty()
  totalAmountPaise: number;

  /** Still to allocate over the same receipts. */
  @ApiProperty()
  totalUnallocatedPaise: number;
}
