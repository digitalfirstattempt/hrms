import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { trim, trimOrNull } from '../../common/transforms.js';

/** An ISO date-time must end in `Z` or an offset, so it never depends on the server's time zone. */
const WITH_OFFSET = /(Z|[+-]\d{2}:?\d{2})$/;

/** Most people one meeting can invite. Keeps the attendee list in a response bounded. */
export const MAX_ATTENDEES = 50;

export class CreateMeetingDto {
  @ApiProperty({ example: 'Weekly team review' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter a title for the meeting.' })
  @MaxLength(200, { message: 'Keep the title to 200 characters.' })
  title: string;

  /** ISO 8601 date-time with an offset, e.g. `2026-10-09T10:00:00+05:30`. Stored as UTC. */
  @ApiProperty({ type: String, format: 'date-time' })
  @IsISO8601(
    { strict: true },
    { message: 'Enter when the meeting starts as a date and time.' },
  )
  @Matches(WITH_OFFSET, {
    message: 'Give the meeting start time with a time zone offset.',
  })
  startsAt: string;

  @ApiProperty({ type: String, format: 'date-time' })
  @IsISO8601(
    { strict: true },
    { message: 'Enter when the meeting ends as a date and time.' },
  )
  @Matches(WITH_OFFSET, {
    message: 'Give the meeting end time with a time zone offset.',
  })
  endsAt: string;

  /** Room or video-call link. */
  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'Keep the place or link to 500 characters.' })
  location?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(2000, { message: 'Keep the notes to 2000 characters.' })
  notes?: string | null;

  /** People to invite, from `GET /tasks/assignees`. The organiser is not listed. */
  @ApiProperty({ type: [String], format: 'uuid', maxItems: MAX_ATTENDEES })
  @IsArray({ message: 'Choose who to invite.' })
  @ArrayMinSize(1, { message: 'Invite at least one person.' })
  @ArrayMaxSize(MAX_ATTENDEES, {
    message: `Invite at most ${MAX_ATTENDEES} people.`,
  })
  @ArrayUnique({ message: 'Each person can be invited once.' })
  @IsUUID('all', { each: true, message: 'Choose who to invite.' })
  attendeeIds: string[];
}
