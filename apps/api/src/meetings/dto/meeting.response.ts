import type { Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';

/** A meeting, and the body of create, update and cancel. */
export class MeetingResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  title: string;

  @ApiProperty({ type: String, format: 'date-time' })
  startsAt: string;

  @ApiProperty({ type: String, format: 'date-time' })
  endsAt: string;

  @ApiProperty({ type: String, nullable: true })
  location: string | null;

  @ApiProperty({ type: String, nullable: true })
  notes: string | null;

  @ApiProperty({ type: PersonSummary })
  organizer: PersonSummary;

  /** At most `MAX_ATTENDEES`, by name. */
  @ApiProperty({ type: [PersonSummary] })
  attendees: PersonSummary[];

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  archivedAt: string | null;
}

export class MeetingPage implements Page<MeetingResponse> {
  @ApiProperty({ type: [MeetingResponse] })
  items: MeetingResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
