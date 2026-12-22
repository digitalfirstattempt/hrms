import { AGING_BUCKETS, type AgingBucketKey, type Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

const BUCKET_KEYS: AgingBucketKey[] = AGING_BUCKETS.map((b) => b.key);

/** One age bucket over every client that matches the filters. */
export class AgingBucketTotal {
  @ApiProperty({ enum: BUCKET_KEYS })
  key: AgingBucketKey;

  /** Unpaid invoices in the bucket. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  invoiceCount: number;

  /** What they still owe: total less cash and TDS settled, plus unpaid debit notes, integer paise. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  outstandingPaise: number;

  /** The unpaid debit notes in `outstandingPaise` (D-972), so the screen can say "incl. debit note" (T-2508). */
  @ApiProperty({ type: 'integer', minimum: 0 })
  debitOwedPaise: number;
}

export class AgingClient {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** The client's name now (T-2508). */
  @ApiProperty()
  name: string;
}

/** One client's unpaid invoices by age (T-860, D-158). */
export class ReceivablesAgingRow {
  @ApiProperty({ type: AgingClient })
  client: AgingClient;

  @ApiProperty({ type: 'integer', minimum: 1 })
  invoiceCount: number;

  /** Outstanding paise per bucket, in the order of `buckets` on the page. */
  @ApiProperty({ type: [Number] })
  bucketPaise: number[];

  @ApiProperty({ type: 'integer', minimum: 1 })
  outstandingPaise: number;

  /** The unpaid debit notes in `outstandingPaise` (D-972), so the screen can say "incl. debit note" (T-2508). */
  @ApiProperty({ type: 'integer', minimum: 0 })
  debitOwedPaise: number;
}

export class ReceivablesAgingPage implements Page<ReceivablesAgingRow> {
  @ApiProperty({ type: [ReceivablesAgingRow] })
  items: ReceivablesAgingRow[];

  /** Clients with something unpaid, matching the filters. */
  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  /** The four buckets, oldest last, summed over every matching client (not just this page). */
  @ApiProperty({ type: [AgingBucketTotal] })
  buckets: AgingBucketTotal[];

  /** The sum of the buckets. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  outstandingPaise: number;
}
