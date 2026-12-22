import {
  CLIENT_CUSTOM_FIELD_ANSWER_MAX,
  CLIENT_CUSTOM_FIELDS_MAX,
  INTERVIEW_MODES,
  INTERVIEW_TIME_PATTERN,
  MAX_PRESCREEN_QUESTIONS,
  type InterviewMode,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  isUUID,
  Matches,
  MaxLength,
  ValidateBy,
  ValidateNested,
} from 'class-validator';
import { trimOrNull } from '../../common/text.js';
import { INTERVIEW_TIME_MESSAGE } from '../../interviews/dto/create-interview.dto.js';
import { PrescreenAnswerDto } from '../../prescreening/dto/prescreen-answer.dto.js';

export const CLIENT_FIELD_ANSWERS_MESSAGE = `Send the client's field answers as text by field, at most ${CLIENT_CUSTOM_FIELDS_MAX}, each up to ${CLIENT_CUSTOM_FIELD_ANSWER_MAX} characters.`;

/** A plain object of field id to text answer, small enough to be one client's fields (T-2457). */
export function isClientFieldAnswerMap(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const entries = Object.entries(value);
  return (
    entries.length <= CLIENT_CUSTOM_FIELDS_MAX &&
    entries.every(
      ([id, answer]) =>
        isUUID(id) &&
        typeof answer === 'string' &&
        answer.length <= CLIENT_CUSTOM_FIELD_ANSWER_MAX,
    )
  );
}

/** `POST /submissions`: put a candidate forward for a requirement. It starts at Interested. */
export class CreateSubmissionDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a candidate.' })
  candidateId: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a requirement.' })
  requirementId: string;

  /** Answers to the requirement's pre-screening questions (T-888). Required for the mandatory ones. */
  @ApiPropertyOptional({ type: [PrescreenAnswerDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_PRESCREEN_QUESTIONS)
  @ValidateNested({ each: true })
  @Type(() => PrescreenAnswerDto)
  answers?: PrescreenAnswerDto[];

  /**
   * When round 1 is (T-2356, D-22356): ISO 8601 with an offset, or only the day `YYYY-MM-DD` when the time is not known
   * yet (T-2157). Given = the submission and its first interview are written in one transaction.
   */
  @ApiPropertyOptional({
    type: String,
    description: 'A day `YYYY-MM-DD`, or a date-time with an offset.',
  })
  @IsOptional()
  @IsISO8601({ strict: true }, { message: INTERVIEW_TIME_MESSAGE })
  @Matches(INTERVIEW_TIME_PATTERN, { message: INTERVIEW_TIME_MESSAGE })
  interviewAt?: string;

  /** In person, video or phone for round 1 (T-2356). Only with `interviewAt`. */
  @ApiPropertyOptional({ enum: INTERVIEW_MODES, nullable: true })
  @IsOptional()
  @IsIn(INTERVIEW_MODES, { message: 'Choose in person, video or phone.' })
  interviewMode?: InterviewMode | null;

  /** Room or video-call link of round 1 (T-2356). Only with `interviewAt`. */
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 500 })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'Keep the place or link to 500 characters.' })
  interviewLocation?: string | null;

  /** Who interviews in round 1 (T-2356). Only with `interviewAt`. */
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 200 })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(200, { message: 'Keep the interviewer name to 200 characters.' })
  interviewerName?: string | null;

  /**
   * Answers to the client's own submission fields (T-2457, D-22457), keyed by field id. Required ones must be answered
   * on the staff path; answers to archived or unknown fields are ignored. Blank text is no answer.
   */
  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: {
      type: 'string',
      maxLength: CLIENT_CUSTOM_FIELD_ANSWER_MAX,
    },
    description: 'Field id to answer text.',
  })
  @IsOptional()
  @ValidateBy(
    {
      name: 'isClientFieldAnswerMap',
      validator: { validate: isClientFieldAnswerMap },
    },
    { message: CLIENT_FIELD_ANSWERS_MESSAGE },
  )
  clientFieldAnswers?: Record<string, string>;
}
