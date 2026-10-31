import { ApiProperty } from '@nestjs/swagger';

/** One India calendar month of revenue. */
export class RevenueMonth {
  /** `YYYY-MM`. */
  @ApiProperty({ type: String })
  month: string;

  /** Issued invoices dated in the month, GST included, integer paise: the Client billing report's Invoiced total for that month. */
  @ApiProperty({ type: Number })
  revenuePaise: number;
}

/** The revenue chart for the Owner or a Manager, already computed for the caller's data scope (T-780, D-114). */
export class RevenueChartResponse {
  /** The last six India months, oldest first; the last one is this month so far. */
  @ApiProperty({ type: RevenueMonth, isArray: true })
  months: RevenueMonth[];

  /** This month against last month, one decimal; `null` when last month had no revenue. Negative when it fell. */
  @ApiProperty({ type: Number, nullable: true })
  changePercent: number | null;

  /** The Owner's monthly revenue target in paise; `null` for a Manager and when the Owner has set none. */
  @ApiProperty({ type: Number, nullable: true })
  targetPaise: number | null;

  /** This month's revenue as a percentage of the target, one decimal (it can pass 100); `null` when there is no target. */
  @ApiProperty({ type: Number, nullable: true })
  progressPercent: number | null;
}
