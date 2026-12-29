import {
  DEFAULT_VENDOR_TREND_PERIOD,
  STAGES,
  VENDOR_TREND_PERIODS,
  type Stage,
  type VendorTrendPeriod,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsOptional } from 'class-validator';

/** The period of the vendor dashboard's charts (T-2375d): the last 3, 6 or 12 India months, this one included. */
export class VendorTrendsQuery {
  @ApiPropertyOptional({
    type: Number,
    enum: VENDOR_TREND_PERIODS,
    default: DEFAULT_VENDOR_TREND_PERIOD,
  })
  @IsOptional()
  @Type(() => Number)
  @IsIn(VENDOR_TREND_PERIODS, { message: 'Choose 3, 6 or 12 months.' })
  months: VendorTrendPeriod = DEFAULT_VENDOR_TREND_PERIOD;
}

/** One India month of the signed-in vendor login's own numbers. */
export class VendorTrendMonth {
  @ApiProperty({ example: '2026-12' })
  month: string;

  /** Candidates of My submissions added in the month. */
  @ApiProperty({ type: 'integer' })
  submissions: number;

  /** Lineups rows at Joined now whose joining day is in the month. */
  @ApiProperty({ type: 'integer' })
  joined: number;
}

/** This India month's part of the three pipeline KPI cards, whatever the period. */
export class VendorThisMonth {
  @ApiProperty({ type: 'integer' })
  submissions: number;

  /** Lineups rows at Selected or Joined now that first reached either this month. */
  @ApiProperty({ type: 'integer' })
  selected: number;

  @ApiProperty({ type: 'integer' })
  joined: number;
}

/** How many of the period's candidates are at one stage now. */
export class VendorTrendStage {
  /** The stage My submissions shows on the row; null for a candidate in no pipeline ("Not put forward"). */
  @ApiProperty({ enum: STAGES, nullable: true })
  stage: Stage | null;

  /** The agency's name for the stage, as on the row; null with no stage. */
  @ApiProperty({ type: String, nullable: true })
  label: string | null;

  @ApiProperty({ type: 'integer' })
  count: number;
}

export class VendorTrendsResponse {
  /** Oldest first, every month of the period, zeros included. */
  @ApiProperty({ type: [VendorTrendMonth] })
  months: VendorTrendMonth[];

  @ApiProperty({ type: VendorThisMonth })
  thisMonth: VendorThisMonth;

  /** The candidates added in the period by where each is now, in pipeline order; only stages that hold one. */
  @ApiProperty({ type: [VendorTrendStage] })
  stages: VendorTrendStage[];
}
