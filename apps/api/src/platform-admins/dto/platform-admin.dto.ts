import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';
import { PLATFORM_NOTE_MAX, type Page } from '@fa/shared';
import { trimOrNull } from '../../common/text.js';

/** The body of `PUT /platform/admins/:userId`: grant or take away the platform admin flag. */
export class SetPlatformAdminDto {
  @ApiProperty({
    description: 'true grants platform admin, false takes it away.',
  })
  @IsBoolean({ message: 'Say whether this person is a platform admin.' })
  platformAdmin: boolean;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(PLATFORM_NOTE_MAX, {
    message: `Keep the note under ${PLATFORM_NOTE_MAX} characters.`,
  })
  note?: string | null;
}

/** One Owner of the platform agency and whether they are a platform admin. */
export class PlatformAdminResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  email: string;

  @ApiProperty()
  platformAdmin: boolean;
}

export class PlatformAdminListResponse {
  @ApiProperty({ type: [PlatformAdminResponse] })
  items: PlatformAdminResponse[];
}

/** One grant or revoke in the platform audit view (`platform_admin_changes`). */
export class PlatformAdminChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty()
  userName: string;

  /** Null when the person who made the change was deleted. */
  @ApiProperty({ type: String, nullable: true })
  actorName: string | null;

  @ApiProperty({ description: 'true = granted, false = taken away.' })
  granted: boolean;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class PlatformAdminChangePage implements Page<PlatformAdminChangeResponse> {
  @ApiProperty({ type: [PlatformAdminChangeResponse] })
  items: PlatformAdminChangeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
