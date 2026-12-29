import type { InterviewListStatus } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/**
 * The same counts for the period before (T-2462, D-22462): yesterday for Today, last India week (Monday to Sunday) for
 * This week, Selected and No show. Upcoming and Pending are counts of now and have no period before.
 */
export class InterviewCountsPrevious {
  /** Rounds on yesterday's India day, not cancelled. */
  @ApiProperty({ type: 'integer' })
  today: number;

  /** Rounds in last India week, Monday to Sunday, not cancelled. */
  @ApiProperty({ type: 'integer' })
  thisWeek: number;

  /** Past rounds of last week with the result Selected. */
  @ApiProperty({ type: 'integer' })
  selected: number;

  /** Past rounds of last week at No show. */
  @ApiProperty({ type: 'integer' })
  noShow: number;
}

/**
 * The total of `GET /interviews` under each `?status=` of the Interviews list (T-2377a), with the request's own `when`,
 * `q`, `outcome`, `from` and `to`. `all` is the list with no status.
 */
export class InterviewTabCounts implements Record<
  'all' | InterviewListStatus,
  number
> {
  @ApiProperty({ type: 'integer' })
  all: number;

  @ApiProperty({ type: 'integer' })
  SCHEDULED: number;

  @ApiProperty({ type: 'integer' })
  RESCHEDULED: number;

  @ApiProperty({ type: 'integer' })
  NO_SHOW: number;

  @ApiProperty({ type: 'integer' })
  CANCELLED: number;

  @ApiProperty({ type: 'integer' })
  COMPLETED: number;

  @ApiProperty({ type: 'integer' })
  SELECTED: number;

  @ApiProperty({ type: 'integer' })
  REJECTED: number;

  @ApiProperty({ type: 'integer' })
  NOT_INTERESTED: number;

  @ApiProperty({ type: 'integer' })
  HOLD: number;

  @ApiProperty({ type: 'integer' })
  PENDING: number;
}

/**
 * The numbers on the Lineups KPI strip (T-2462), counted in the caller's scope with the same filters as the list view
 * each card links to, so a card equals that list's total.
 */
export class InterviewCountsResponse {
  /** Rounds on today's India day that were not cancelled, attended ones included (T-2508): the Today view and the dashboard tile. */
  @ApiProperty({ type: 'integer' })
  today: number;

  /** Rounds in this India week, Monday to Sunday, not cancelled (T-2508). The week calendar. */
  @ApiProperty({ type: 'integer' })
  thisWeek: number;

  /** Rounds that have not started yet. The Upcoming view. */
  @ApiProperty({ type: 'integer' })
  upcoming: number;

  /** Past Scheduled rounds with no result yet (Pending, T-2332). The Past view, Pending tab. */
  @ApiProperty({ type: 'integer' })
  pending: number;

  /** Past rounds of this week (Monday to now) with the result Selected. The Past view, Selected tab, this week. */
  @ApiProperty({ type: 'integer' })
  selected: number;

  /** Past rounds of this week (Monday to now) at No show. The Past view, No show tab, this week. */
  @ApiProperty({ type: 'integer' })
  noShow: number;

  @ApiProperty({ type: InterviewCountsPrevious })
  previous: InterviewCountsPrevious;

  @ApiProperty({ type: InterviewTabCounts })
  tabs: InterviewTabCounts;
}
