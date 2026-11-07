import {
  SUPPORT_REQUEST_CATEGORIES,
  SUPPORT_REQUEST_DESCRIPTION_MAX,
  SUPPORT_REQUEST_NOTE_MAX,
  SUPPORT_REQUEST_OUTCOMES,
  SUPPORT_REQUEST_STATUSES,
  SUPPORT_REQUEST_SUBJECT_MAX,
  type SupportRequestCategory,
  type SupportRequestOutcome,
  type SupportRequestStatus,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';
import { trim, trimOrNull } from '../../common/text.js';

/** The agency's list: its requests by status and category. `q` matches the subject. */
export class ListSupportRequestsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: SUPPORT_REQUEST_STATUSES })
  @IsOptional()
  @IsIn(SUPPORT_REQUEST_STATUSES, { message: 'Choose a valid status.' })
  status?: SupportRequestStatus;

  @ApiPropertyOptional({ enum: SUPPORT_REQUEST_CATEGORIES })
  @IsOptional()
  @IsIn(SUPPORT_REQUEST_CATEGORIES, { message: 'Choose a valid category.' })
  category?: SupportRequestCategory;
}

/** The platform's list: also by agency and assignee. `q` also matches the agency's name. */
export class ListPlatformSupportRequestsQuery extends ListSupportRequestsQuery {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid agency.' })
  agencyId?: string;

  @ApiPropertyOptional({
    description: 'True: only the requests assigned to the caller.',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean({ message: 'Mine must be true or false.' })
  mine?: boolean;
}

/** An agency raising a request. The agency and the person come from the session. */
export class RaiseSupportRequestDto {
  @ApiProperty({ enum: SUPPORT_REQUEST_CATEGORIES })
  @IsIn(SUPPORT_REQUEST_CATEGORIES, { message: 'Choose a category.' })
  category: SupportRequestCategory;

  @ApiProperty({ maxLength: SUPPORT_REQUEST_SUBJECT_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Give the request a short subject.' })
  @MaxLength(SUPPORT_REQUEST_SUBJECT_MAX)
  subject: string;

  @ApiProperty({ maxLength: SUPPORT_REQUEST_DESCRIPTION_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Describe what you need.' })
  @MaxLength(SUPPORT_REQUEST_DESCRIPTION_MAX)
  description: string;
}

/** A note on a step. Optional; the agency reads it. */
export class SupportRequestNoteDto {
  @ApiPropertyOptional({
    type: String,
    maxLength: SUPPORT_REQUEST_NOTE_MAX,
    nullable: true,
  })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(SUPPORT_REQUEST_NOTE_MAX)
  note?: string | null;
}

/** Giving a request to a platform operator, or taking it back (`assigneeId` null). */
export class AssignSupportRequestDto extends SupportRequestNoteDto {
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  @ValidateIf((_, value) => value !== null)
  @IsUUID('all', { message: 'Choose a valid person.' })
  assigneeId: string | null;
}

/** Ending a request: the outcome and the note the agency reads. */
export class ResolveSupportRequestDto {
  @ApiProperty({ enum: SUPPORT_REQUEST_OUTCOMES })
  @IsIn(SUPPORT_REQUEST_OUTCOMES, { message: 'Choose resolved or closed.' })
  outcome: SupportRequestOutcome;

  @ApiProperty({ maxLength: SUPPORT_REQUEST_NOTE_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Tell the agency how this ended.' })
  @MaxLength(SUPPORT_REQUEST_NOTE_MAX)
  note: string;
}
