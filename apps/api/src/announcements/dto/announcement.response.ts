import { ROLES, type Page, type Role } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** Who posted an announcement. */
export class AnnouncementAuthor {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: ROLES })
  role: Role;
}

/** One answer in a poll. */
export class AnnouncementPollOption {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  label: string;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Votes for this option. Only the author and the Owner see counts; `null` for everyone else.',
  })
  votes: number | null;
}

/** The poll on an announcement (T-413, D-024). The announcement's title is the question. */
export class AnnouncementPoll {
  @ApiProperty({ type: [AnnouncementPollOption] })
  options: AnnouncementPollOption[];

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'The option the caller voted for; `null` until they vote.',
  })
  myVoteOptionId: string | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'All votes. Only the author and the Owner see it.',
  })
  totalVotes: number | null;
}

/** An announcement in the list, and the body of create, vote and archive. */
export class AnnouncementResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  title: string;

  @ApiProperty()
  body: string;

  @ApiProperty({ type: AnnouncementAuthor })
  createdBy: AnnouncementAuthor;

  @ApiProperty({
    type: AnnouncementPoll,
    nullable: true,
    description: '`null` when the announcement has no poll.',
  })
  poll: AnnouncementPoll | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  archivedAt: string | null;
}

export class AnnouncementPage implements Page<AnnouncementResponse> {
  @ApiProperty({ type: [AnnouncementResponse] })
  items: AnnouncementResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
