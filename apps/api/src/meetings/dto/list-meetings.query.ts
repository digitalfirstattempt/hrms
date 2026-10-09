import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** Upcoming: not ended yet, soonest first. Past: ended, most recent first. */
export const MEETING_WHEN = ['UPCOMING', 'PAST'] as const;
export type MeetingWhen = (typeof MEETING_WHEN)[number];

/** `q` matches the title. Cancelled (archived) meetings are left out. */
export class ListMeetingsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: MEETING_WHEN, default: 'UPCOMING' })
  @IsOptional()
  @IsIn(MEETING_WHEN, { message: 'Choose upcoming or past.' })
  when: MeetingWhen = 'UPCOMING';
}
