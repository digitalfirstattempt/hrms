import {
  INTERVIEW_MODES,
  INTERVIEW_TIME_PATTERN,
  type InterviewMode,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsIn,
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

/** The message of an interview time that is neither a day nor a date-time with an offset (T-2157). */
export const INTERVIEW_TIME_MESSAGE =
  'Enter the interview date, and the time with a time zone offset if you know it.';

/** Most rounds one candidate can have for one job. */
export const MAX_ROUND = 20;

/** `POST /interviews`: the time and round for a candidate in the pipeline (T-305, D-037). */
export class CreateInterviewDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a candidate from the pipeline.' })
  submissionId: string;

  /**
   * ISO 8601 date-time with an offset, e.g. `2026-10-12T15:00:00+05:30`, or only the day `2026-10-12` when the time is
   * not known yet (T-2157, FLOW-031: the date is required, the time is not). A past time is allowed.
   */
  @ApiProperty({
    type: String,
    description: 'A day `YYYY-MM-DD`, or a date-time with an offset.',
    example: '2026-10-12T15:00:00+05:30',
  })
  @IsISO8601({ strict: true }, { message: INTERVIEW_TIME_MESSAGE })
  @Matches(INTERVIEW_TIME_PATTERN, { message: INTERVIEW_TIME_MESSAGE })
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

  /** In person, video or phone (T-2157, FLOW-031); `null` clears it. */
  @ApiPropertyOptional({ enum: INTERVIEW_MODES, nullable: true })
  @IsOptional()
  @IsIn(INTERVIEW_MODES, {
    message: 'Choose in person, video or phone.',
  })
  mode?: InterviewMode | null;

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
