import { INTERVIEW_STATUSES, type InterviewStatus } from '@fa/shared';
import { ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { trimOrNull } from '../../common/text.js';
import { CreateInterviewDto } from './create-interview.dto.js';

/**
 * `PATCH /interviews/:id`: reschedule (`scheduledAt`), change the `status`, or edit the details.
 * The candidate and the round cannot change. A missing field is left unchanged; `null` clears
 * `location`, `interviewerName` and `notes`. `note` is the reason, kept in the change log.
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
}
