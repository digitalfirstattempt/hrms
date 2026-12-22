import { ApiProperty } from '@nestjs/swagger';

/** The caps of a plan (T-824, F-091, D-730). Null is no cap. Storage is in bytes. */
export class PlanLimitsResponse {
  @ApiProperty({ type: Number, nullable: true })
  seats: number | null;

  @ApiProperty({ type: Number, nullable: true })
  branches: number | null;

  @ApiProperty({ type: Number, nullable: true })
  storageBytes: number | null;

  @ApiProperty({ type: Number, nullable: true, description: 'Per month.' })
  aiCalls: number | null;

  @ApiProperty({ type: Number, nullable: true, description: 'Per month.' })
  apiCalls: number | null;
}

/** What the agency has used now, next to the same keys of `limits`. */
export class PlanUsageFigures {
  @ApiProperty()
  seats: number;

  @ApiProperty()
  branches: number;

  @ApiProperty()
  storageBytes: number;

  @ApiProperty({ description: 'This month.' })
  aiCalls: number;

  @ApiProperty({ description: 'This month.' })
  apiCalls: number;
}

/** The agency's usage against its plan (T-824, F-091, D-730 to D-734). */
export class UsageResponse {
  @ApiProperty({ example: 'GROWTH' })
  planCode: string;

  @ApiProperty({
    example: 'Growth',
    description: 'Empty when the agency has no subscription.',
  })
  planName: string;

  @ApiProperty({ type: PlanLimitsResponse })
  limits: PlanLimitsResponse;

  @ApiProperty({ type: PlanUsageFigures })
  usage: PlanUsageFigures;

  @ApiProperty({
    type: String,
    format: 'date',
    description: 'First day of the month the AI and API counters cover.',
  })
  periodStart: string;
}
