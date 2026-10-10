import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { trimOrNull } from '../../common/text.js';

/** An ISO date-time must end in `Z` or an offset, so it never depends on the server's time zone. */
const WITH_OFFSET = /(Z|[+-]\d{2}:?\d{2})$/;

/** Most rounds one candidate can have for one job. */
export const MAX_ROUND = 20;

/** `POST /interviews`: the time and round for a candidate in the pipeline (T-305, D-034). */
export class CreateInterviewDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a candidate from the pipeline.' })
  submissionId: string;

  /** ISO 8601 date-time with an offset, e.g. `2026-10-12T15:00:00+05:30`. A past time is allowed. */
  @ApiProperty({ type: String, format: 'date-time' })
  @IsISO8601(
    { strict: true },
    { message: 'Enter when the interview is as a date and time.' },
  )
  @Matches(WITH_OFFSET, {
    message: 'Give the interview time with a time zone offset.',
  })
  scheduledAt: string;

  /** Defaults to the next round after the candidate's last one. */
  @ApiPropertyOptional({ minimum: 1, maximum: MAX_ROUND })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'The round must be a whole number.' })
  @Min(1, { message: 'The round must be 1 or more.' })
  @Max(MAX_ROUND, { message: `The round can be at most ${MAX_ROUND}.` })
  round?: number;

  /** Room or video-call link. */
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 500 })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'Keep the place or link to 500 characters.' })
  location?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 200 })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(200, { message: 'Keep the interviewer name to 200 characters.' })
  interviewerName?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 2000 })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(2000, { message: 'Keep the notes to 2000 characters.' })
  notes?: string | null;
}
