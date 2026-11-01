import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/** One India calendar month of the dashboard trend. */
export class TrendMonth {
  /** `YYYY-MM`. */
  @ApiProperty({ type: String })
  month: string;

  /** Live submissions in the caller's scope created in the month. Absent for Accounts, who have no pipeline. */
  @ApiPropertyOptional({ type: Number })
  submissions?: number;

  /** Joinings in the caller's scope with a joining date in the month (live, at Joined now, D-095). Absent for Accounts. */
  @ApiPropertyOptional({ type: Number })
  joinings?: number;

  /** Issued invoices dated in the month, GST included, integer paise (Client billing's Invoiced). Only for Accounts: the Owner and Managers have the revenue chart. */
  @ApiPropertyOptional({ type: Number })
  revenuePaise?: number;
}

/** The trend chart on every role's dashboard, already computed for the caller's data scope (T-808). */
export class DashboardTrendsResponse {
  /** The last six India months, oldest first; the last one is this month so far. */
  @ApiProperty({ type: TrendMonth, isArray: true })
  months: TrendMonth[];
}
