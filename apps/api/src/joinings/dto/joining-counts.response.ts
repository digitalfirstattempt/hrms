import { ApiProperty } from '@nestjs/swagger';

/**
 * The numbers on the Joinings KPI strip (T-2434, CH-39), counted in the caller's scope with the same filters as the
 * list view each card links to, so a card equals that list's total.
 */
export class JoiningCountsResponse {
  /** Joinings dated today (India day), any status. The Today view. */
  @ApiProperty({ type: 'integer' })
  today: number;

  /** Joinings still waiting for confirmation (status Pending). The Due for joining view. */
  @ApiProperty({ type: 'integer' })
  pending: number;

  /** Confirmed joinings (Joined now) dated in the current India month. The Joined view with `month`. */
  @ApiProperty({ type: 'integer' })
  joinedThisMonth: number;

  /** Placements at Dropped now, before or after joining, all time. The Dropped view. */
  @ApiProperty({ type: 'integer' })
  dropped: number;
}
