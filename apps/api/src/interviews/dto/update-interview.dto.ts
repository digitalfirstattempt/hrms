import {
  INTERVIEW_RESULTS,
  INTERVIEW_STATUSES,
  RESCHEDULE_SIDES,
  type InterviewResult,
  type InterviewStatus,
  type RescheduleSide,
} from '@fa/shared';
import { ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { trimOrNull } from '../../common/text.js';
import { CreateInterviewDto } from './create-interview.dto.js';

/**
 * `PATCH /interviews/:id`: reschedule (`scheduledAt`), change the `status`, or edit the details.
 * The candidate and the round cannot change. A missing field is left unchanged; `null` clears
 * `location`, `interviewerName` and `notes`. `note` is the reason, kept in the change log; a move to
 * another time needs it and `rescheduleSide` (T-1751, Excel FLOW-033), an outcome status needs it (T-1714)
 * and so does an edit of the place, interviewer or notes (T-1710); the service answers 400 without. `result`
 * (T-2059) completes the round and moves the candidate; every result but Selected needs the reason.
 */
export class UpdateInterviewDto extends PartialType(
  OmitType(CreateInterviewDto, ['submissionId', 'round'] as const),
  { skipNullProperties: false },
) {
  @ApiPropertyOptional({ enum: INTERVIEW_STATUSES })
  @IsOptional()
  @IsIn(INTERVIEW_STATUSES, { message: 'Choose a valid status.' })
  status?: InterviewStatus;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 500 })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'Keep the reason to 500 characters.' })
  note?: string | null;

  /** The round's result (T-2059, D-2282): sets the status to Completed and moves the candidate to the result's stage and status. */
  @ApiPropertyOptional({ enum: INTERVIEW_RESULTS })
  @IsOptional()
  @IsIn(INTERVIEW_RESULTS, { message: 'Choose a valid result.' })
  result?: InterviewResult;

  /** Who asked for the new time. Required with a move, refused without one. */
  @ApiPropertyOptional({ enum: RESCHEDULE_SIDES })
  @IsOptional()
  @IsIn(RESCHEDULE_SIDES, { message: 'Choose candidate or client.' })
  rescheduleSide?: RescheduleSide;
}
