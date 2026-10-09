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

/** An announcement in the list, and the body of create and archive. */
export class AnnouncementResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  title: string;

  @ApiProperty()
  body: string;

  @ApiProperty({ type: AnnouncementAuthor })
  createdBy: AnnouncementAuthor;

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
