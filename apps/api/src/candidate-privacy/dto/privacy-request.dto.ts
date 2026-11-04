import {
  PRIVACY_NOTE_MAX,
  PRIVACY_REQUEST_KINDS,
  PRIVACY_REQUEST_STATUSES,
  type PrivacyRequestKind,
  type PrivacyRequestStatus,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';
import { trimOrNull } from '../../common/text.js';

export class CreatePrivacyRequestDto {
  @ApiProperty({ enum: PRIVACY_REQUEST_KINDS })
  @IsIn(PRIVACY_REQUEST_KINDS, {
    message: 'Choose a copy of the data or erasure.',
  })
  kind: PrivacyRequestKind;

  @ApiPropertyOptional({
    type: String,
    maxLength: PRIVACY_NOTE_MAX,
    nullable: true,
  })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(PRIVACY_NOTE_MAX, {
    message: `A note can be at most ${PRIVACY_NOTE_MAX} characters.`,
  })
  note?: string | null;
}

export class ResolvePrivacyRequestDto {
  @ApiPropertyOptional({
    type: String,
    maxLength: PRIVACY_NOTE_MAX,
    nullable: true,
  })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(PRIVACY_NOTE_MAX, {
    message: `A note can be at most ${PRIVACY_NOTE_MAX} characters.`,
  })
  note?: string | null;
}

export class ListPrivacyRequestsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: PRIVACY_REQUEST_STATUSES })
  @IsOptional()
  @IsIn(PRIVACY_REQUEST_STATUSES, { message: 'Choose a valid status.' })
  status?: PrivacyRequestStatus;
}
