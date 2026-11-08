import { ApiProperty } from '@nestjs/swagger';

export class FundingPromiseResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  clientId: string;

  @ApiProperty({ type: String, example: '2026-10' })
  month: string;

  @ApiProperty({ type: Number })
  amountPaise: number;

  @ApiProperty({ type: String, format: 'date' })
  expectedOn: string;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  /** Who recorded it. */
  @ApiProperty()
  createdByName: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  /** Set once cancelled. A cancelled promise counts for nothing. */
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  archivedAt: string | null;
}

export class FundingPromisePage {
  @ApiProperty({ type: [FundingPromiseResponse] })
  items: FundingPromiseResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
