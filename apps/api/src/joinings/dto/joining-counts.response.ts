import { ApiProperty } from '@nestjs/swagger';

/** The previous period of the cards with a change line (T-2463): the month before the chosen month, the week before. */
export class JoiningCountsPrevious {
  /** Confirmed joinings dated in the month before the chosen month. */
  @ApiProperty({ type: 'integer' })
  joinedThisMonth: number;

  /** Placements dropped before joining, dated in the month before. */
  @ApiProperty({ type: 'integer' })
  notJoinedThisMonth: number;

  /** Placements dropped after joining, dated in the month before. */
  @ApiProperty({ type: 'integer' })
  droppedThisMonth: number;

  /** Joinings dated in the India week before this one (Monday to Sunday). */
  @ApiProperty({ type: 'integer' })
  thisWeek: number;
}

/**
 * The numbers on the Joinings KPI strip (T-2434, CH-39; T-2463), counted in the caller's scope with the same filters as
 * the list view each card links to, so a card equals that list's total. "This month" is the chosen `month` (default the
 * current India month); today and this week are always the current India day and week.
 */
export class JoiningCountsResponse {
  /** Joinings dated today (India day), any status. The Today view. */
  @ApiProperty({ type: 'integer' })
  today: number;

  /** Joinings dated in this India week (Monday to Sunday), any status. */
  @ApiProperty({ type: 'integer' })
  thisWeek: number;

  /** Joinings still waiting for confirmation (status Pending). The Due for joining view. */
  @ApiProperty({ type: 'integer' })
  pending: number;

  /** Confirmed joinings (Joined now) dated in the chosen month. The Joined view with `month`. */
  @ApiProperty({ type: 'integer' })
  joinedThisMonth: number;

  /** Placements dropped before joining (status Not joined), dated in the chosen month. */
  @ApiProperty({ type: 'integer' })
  notJoinedThisMonth: number;

  /** Placements dropped after joining (status Dropped), dated in the chosen month. */
  @ApiProperty({ type: 'integer' })
  droppedThisMonth: number;

  /**
   * Joined / (joined + not joined + dropped) of the chosen month as a whole percent (rounded half up), or `null`
   * when none of the three has a row.
   */
  @ApiProperty({ type: 'integer', nullable: true })
  joiningRatio: number | null;

  /** Placements at Dropped now, before or after joining, all time. The Dropped view. */
  @ApiProperty({ type: 'integer' })
  dropped: number;

  @ApiProperty({ type: JoiningCountsPrevious })
  previous: JoiningCountsPrevious;
}
