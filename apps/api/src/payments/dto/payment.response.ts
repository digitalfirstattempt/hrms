import { PAYMENT_METHODS, type Page, type PaymentMethod } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';

/** The client the invoice was raised to, as named on it. */
export class PaymentClient {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** The invoice a payment was made against, with what it owes now. */
export class PaymentInvoice {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** The internal reference, shown as INV-0001. */
  @ApiProperty()
  code: number;

  /** The invoice's statutory number, `FA/26-27/0001` (D-097): what to show. */
  @ApiProperty()
  number: string;

  @ApiProperty({ type: PaymentClient })
  client: PaymentClient;

  /** Integer paise, with GST. */
  @ApiProperty()
  totalPaise: number;

  /** Still owed after every live payment, integer paise; 0 for a void invoice. */
  @ApiProperty()
  outstandingPaise: number;
}

/** Why and by whom a payment was reversed. */
export class PaymentReversalResponse {
  @ApiProperty()
  reason: string;

  @ApiProperty({ type: PersonSummary })
  reversedBy: PersonSummary;

  @ApiProperty({ type: String, format: 'date-time' })
  reversedAt: string;
}

/** The receipt an allocation takes its cash from (T-859, D-243). */
export class PaymentReceipt {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Shown as RCT-0001. */
  @ApiProperty()
  code: number;
}

/** A payment (an allocation of a receipt to one invoice) in the list, and the body of every payment route. */
export class PaymentResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Shown as PMT-0001. */
  @ApiProperty()
  code: number;

  @ApiProperty({ type: PaymentInvoice })
  invoice: PaymentInvoice;

  @ApiProperty({ type: PaymentReceipt })
  receipt: PaymentReceipt;

  /** Cash allocated to the invoice, integer paise. */
  @ApiProperty()
  amountPaise: number;

  /** TDS the client withheld, integer paise; it settles the invoice but was not received. */
  @ApiProperty()
  tdsPaise: number;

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

  /** Set when the payment was reversed: it no longer counts. */
  @ApiProperty({ type: PaymentReversalResponse, nullable: true })
  reversed: PaymentReversalResponse | null;
}

export class PaymentPage implements Page<PaymentResponse> {
  @ApiProperty({ type: [PaymentResponse] })
  items: PaymentResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  /** Cash received over every live payment matching the filters, not just this page. */
  @ApiProperty()
  totalAmountPaise: number;

  /** TDS withheld over the same payments. */
  @ApiProperty()
  totalTdsPaise: number;
}
