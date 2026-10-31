import { PRESENCE_STATUSES, type Page, type PresenceStatus } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';

/** One person's presence right now (`GET /attendance/presence`). */
export class PresenceResponse {
  @ApiProperty({ type: PersonSummary })
  person: PersonSummary;

  @ApiProperty({ enum: PRESENCE_STATUSES })
  status: PresenceStatus;

  /** Their last signed-in activity. Null when they have none recorded yet. */
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lastActiveAt: string | null;

  /** When the open break started. Null unless they are on a break. */
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  breakStartedAt: string | null;
}

export class PresencePage implements Page<PresenceResponse> {
  @ApiProperty({ type: [PresenceResponse] })
  items: PresenceResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  /** The Owner's idle threshold, so the board can say what Idle means. */
  @ApiProperty()
  idleMinutes: number;
}
