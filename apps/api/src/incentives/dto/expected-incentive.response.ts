import { type Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';
import { EXPECTED_STATES, type ExpectedState } from '../incentive-expected.js';
import { IncentiveCandidate } from './incentive.response.js';

/**
 * What a joining's incentives not raised yet will pay the people whose payouts the caller reads (T-2514, D-22514), worked
 * out on read by the raise's own pricing. Never part of a raised amount or a total. All null when nothing is expected.
 */
export class ExpectedIncentiveFields {
  /** Integer paise, only the incentives in `expectedState`; null when nothing is expected or no fee is set yet. */
  @ApiProperty({ type: 'integer', nullable: true })
  expectedPaise: number | null;

  /** The earliest due day; null when it waits for the client's payment. */
  @ApiProperty({ type: String, nullable: true, description: 'YYYY-MM-DD' })
  expectedDueOn: string | null;

  /** Days from today (India) to `expectedDueOn`: 0 or less is due now, not raised yet. */
  @ApiProperty({ type: 'integer', nullable: true })
  expectedDueInDays: number | null;

  /** EXPECTED: an amount with a due day. WAITS_FOR_CLIENT: paid on the client's money. NO_FEE: a percent of a fee not set yet. */
  @ApiProperty({ enum: EXPECTED_STATES, nullable: true })
  expectedState: ExpectedState | null;

  /** Integer paise that waits for the client's payment beside a dated `expectedPaise`, never part of it; null with none. */
  @ApiProperty({ type: 'integer', nullable: true })
  expectedWaitingPaise: number | null;
}

/** One incentive that is not raised yet: who gets it, under which rule or job term, how much and when. */
export class ExpectedIncentiveLine {
  @ApiProperty({ type: () => PersonSummary })
  recipient: PersonSummary;

  /** The rule's name, or "Job term". */
  @ApiProperty()
  ruleName: string;

  @ApiProperty({ enum: EXPECTED_STATES })
  state: ExpectedState;

  /** Integer paise; null while no fee is set. */
  @ApiProperty({ type: 'integer', nullable: true })
  amountPaise: number | null;

  /** `YYYY-MM-DD`: the joining date plus the client's billing days; null while it waits for the client's payment. */
  @ApiProperty({ type: String, nullable: true, example: '2026-12-03' })
  dueOn: string | null;

  /** Days from today (India) to `dueOn`; 0 or less is due now. */
  @ApiProperty({ type: 'integer', nullable: true })
  dueInDays: number | null;
}

/** A joined candidate with incentives still to come. */
export class ExpectedIncentiveRow {
  @ApiProperty({ format: 'uuid' })
  joiningId: string;

  @ApiProperty({ type: () => IncentiveCandidate })
  candidate: IncentiveCandidate;

  /** `YYYY-MM-DD`. */
  @ApiProperty({ example: '2026-11-03' })
  joiningDate: string;

  @ApiProperty({ type: () => [ExpectedIncentiveLine] })
  lines: ExpectedIncentiveLine[];
}

export class ExpectedIncentivePage implements Page<ExpectedIncentiveRow> {
  @ApiProperty({ type: () => [ExpectedIncentiveRow] })
  items: ExpectedIncentiveRow[];

  /** Joined candidates with an incentive still to come. */
  @ApiProperty({ type: 'integer' })
  total: number;

  @ApiProperty({ type: 'integer' })
  page: number;

  @ApiProperty({ type: 'integer' })
  pageSize: number;
}
