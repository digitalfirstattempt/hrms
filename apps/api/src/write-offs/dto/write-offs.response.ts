import { WRITE_OFF_STATUSES, type Page, type WriteOffStatus } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

export class WriteOffPerson {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** A write-off request with the invoice it is against (T-862, D-204). */
export class WriteOffResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  invoiceId: string;

  /** The statutory invoice number. */
  @ApiProperty()
  number: string;

  @ApiProperty({ format: 'uuid' })
  clientId: string;

  @ApiProperty()
  clientName: string;

  @ApiProperty({ type: 'integer', minimum: 1 })
  amountPaise: number;

  /** What the invoice owes now (0 once paid, written off or void). */
  @ApiProperty({ type: 'integer', minimum: 0 })
  outstandingPaise: number;

  @ApiProperty()
  reason: string;

  @ApiProperty({ enum: WRITE_OFF_STATUSES })
  status: WriteOffStatus;

  @ApiProperty({ type: WriteOffPerson })
  requestedBy: WriteOffPerson;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  /** Set with `decidedBy` and `decidedAt` once the status is not PENDING; an approval may have no note. */
  @ApiProperty({ type: String, nullable: true })
  decisionNote: string | null;

  @ApiProperty({ type: WriteOffPerson, nullable: true })
  decidedBy: WriteOffPerson | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  decidedAt: string | null;
}

export class WriteOffPage implements Page<WriteOffResponse> {
  @ApiProperty({ type: [WriteOffResponse] })
  items: WriteOffResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  /** Over every request matching client and search (the status is ignored): how many wait, what they ask, and what was approved. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  pendingCount: number;

  @ApiProperty({ type: 'integer', minimum: 0 })
  pendingPaise: number;

  @ApiProperty({ type: 'integer', minimum: 0 })
  approvedPaise: number;
}
