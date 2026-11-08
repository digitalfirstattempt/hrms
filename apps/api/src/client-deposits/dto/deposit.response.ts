import {
  DEPOSIT_ENTRY_KINDS,
  DEPOSIT_KINDS,
  DEPOSIT_STATUSES,
  PAYMENT_METHODS,
  type DepositEntryKind,
  type DepositKind,
  type DepositStatus,
  type Page,
  type PaymentMethod,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

export class DepositPerson {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** A deposit or advance with its balance, which the API sums from the ledger (T-907, D-312). */
export class DepositResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: DEPOSIT_KINDS })
  kind: DepositKind;

  @ApiProperty()
  title: string;

  @ApiProperty({ enum: DEPOSIT_STATUSES })
  status: DepositStatus;

  @ApiProperty({ format: 'uuid' })
  clientId: string;

  @ApiProperty()
  clientName: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  agreementId: string | null;

  @ApiProperty({ type: String, nullable: true })
  agreementTitle: string | null;

  @ApiProperty()
  autoOffset: boolean;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  expiresOn: string | null;

  /** What is held now: the sum of the ledger. 0 once closed. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  balancePaise: number;

  @ApiProperty({ type: DepositPerson })
  openedBy: DepositPerson;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  /** Set with `closedBy` once the status is CLOSED. */
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  closedAt: string | null;

  @ApiProperty({ type: DepositPerson, nullable: true })
  closedBy: DepositPerson | null;
}

export class DepositPage implements Page<DepositResponse> {
  @ApiProperty({ type: [DepositResponse] })
  items: DepositResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  /** Over every deposit matching client, kind and search (the status is ignored): the money held now and how many are open. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  heldPaise: number;

  @ApiProperty({ type: 'integer', minimum: 0 })
  openCount: number;
}

/** One ledger row (T-907, D-313). `amountPaise` is the size; `deltaPaise` the signed effect on the balance. */
export class DepositEntryResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: DEPOSIT_ENTRY_KINDS })
  kind: DepositEntryKind;

  @ApiProperty({ type: 'integer', minimum: 1 })
  amountPaise: number;

  @ApiProperty({ type: 'integer' })
  deltaPaise: number;

  /** The balance just after this row. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  balanceAfterPaise: number;

  @ApiProperty({ type: String, format: 'date' })
  occurredOn: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  invoiceId: string | null;

  /** The statutory number of the invoice an offset settled. */
  @ApiProperty({ type: String, nullable: true })
  invoiceNumber: string | null;

  /** The row a REVERSAL undoes. */
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  reversesId: string | null;

  /** True once a REVERSAL undid this row; it can not be reversed again. */
  @ApiProperty()
  reversed: boolean;

  @ApiProperty({ enum: PAYMENT_METHODS, nullable: true })
  method: PaymentMethod | null;

  @ApiProperty({ type: String, nullable: true })
  reference: string | null;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ type: DepositPerson })
  createdBy: DepositPerson;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class DepositEntryPage implements Page<DepositEntryResponse> {
  @ApiProperty({ type: [DepositEntryResponse] })
  items: DepositEntryResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
