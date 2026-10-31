import { ApiProperty } from '@nestjs/swagger';

/** A client whose contract is about to end, on the dashboard alert. */
export class ContractEndingClient {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Human code; show it as `CLI-0001`. */
  @ApiProperty()
  code: number;

  @ApiProperty()
  name: string;

  /** Business date, `YYYY-MM-DD`. */
  @ApiProperty({ type: String, format: 'date' })
  contractEndsOn: string;

  /** Whole India days from today to `contractEndsOn` (0 = today). */
  @ApiProperty()
  daysLeft: number;
}

/**
 * The contract alert (T-773, D-113): clients in the caller's scope, not closed or archived, whose
 * contract ends today or within `withinDays` days. For the Owner and Managers only.
 */
export class ContractsEnding {
  /** The alert window in days, counted from today. */
  @ApiProperty()
  withinDays: number;

  /** How many clients match, of which `items` lists the soonest few. */
  @ApiProperty()
  total: number;

  @ApiProperty({ type: [ContractEndingClient] })
  items: ContractEndingClient[];
}
