import { CLIENT_SUBMISSION_FIELDS, type Page } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { trimOrNull } from '../../common/text.js';
import { ClientManager } from './client.response.js';

/** Replaces the list of extra candidate fields a client requires (T-2316, D-22316). */
export class SetClientSubmissionFieldsDto {
  @ApiProperty({
    enum: CLIENT_SUBMISSION_FIELDS,
    isArray: true,
    description: 'The whole list; an empty list means no extra fields.',
  })
  @IsArray({ message: 'Send the list of required fields.' })
  @ArrayUnique({ message: 'List each required field once.' })
  @IsIn(CLIENT_SUBMISSION_FIELDS, {
    each: true,
    message: `Choose from: ${CLIENT_SUBMISSION_FIELDS.join(', ')}.`,
  })
  fields: string[];

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 500 })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(500, { message: 'Keep the reason under 500 characters.' })
  reason?: string | null;
}

/** The fields a client requires now. */
export class ClientSubmissionFieldsResponse {
  @ApiProperty({ enum: CLIENT_SUBMISSION_FIELDS, isArray: true })
  fields: string[];
}

/** One change of a client's required fields, with before and after (T-2316). */
export class ClientSubmissionFieldEditResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: CLIENT_SUBMISSION_FIELDS, isArray: true })
  fromFields: string[];

  @ApiProperty({ enum: CLIENT_SUBMISSION_FIELDS, isArray: true })
  toFields: string[];

  @ApiProperty({ type: String, nullable: true })
  reason: string | null;

  @ApiProperty({ type: ClientManager })
  changedBy: ClientManager;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class ClientSubmissionFieldEditPage
  implements Page<ClientSubmissionFieldEditResponse>
{
  @ApiProperty({ type: [ClientSubmissionFieldEditResponse] })
  items: ClientSubmissionFieldEditResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
