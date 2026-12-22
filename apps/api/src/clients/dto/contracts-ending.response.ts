import { ApiProperty } from '@nestjs/swagger';

/** The agreement that ends. */
export class ContractEndingAgreement {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  title: string;
}

/** A client's contract to renew, on the dashboard alert. A client with two agreements ending has two rows. */
export class ContractEndingClient {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Human code; show it as `CLI-0001`. */
  @ApiProperty()
  code: number;

  @ApiProperty()
  name: string;

  /** The agreement that ends; null when it is the contract end date on the client. */
  @ApiProperty({ type: ContractEndingAgreement, nullable: true })
  agreement: ContractEndingAgreement | null;

  /** The day it ends, `YYYY-MM-DD`. */
  @ApiProperty({ type: String, format: 'date' })
  contractEndsOn: string;

  /** Whole India days from today to `contractEndsOn` (0 = today, negative = an agreement past its end). */
  @ApiProperty()
  daysLeft: number;
}

/**
 * The contract alert (T-773, D-113, T-2507): the open rows of the renewal worklist in the caller's scope, the same
 * count as `GET /agreement-renewals`. For the Owner and Managers only.
 */
export class ContractsEnding {
  /** The alert window in days, counted from today. */
  @ApiProperty()
  withinDays: number;

  /** How many contracts match, of which `items` lists the soonest few. */
  @ApiProperty()
  total: number;

  @ApiProperty({ type: [ContractEndingClient] })
  items: ContractEndingClient[];
}
