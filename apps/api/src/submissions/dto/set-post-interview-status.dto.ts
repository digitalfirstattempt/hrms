import { POST_INTERVIEW_STATUSES, type PostInterviewStatus } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { trimOrNull } from '../../common/text.js';

/**
 * `POST /submissions/:id/post-interview-status` (T-2469, D-22469): sets where the candidate stands after an
 * attended round (HR select, Shortlisted, Shared with client, or any other outcome as a correction). Never moves the
 * stage. `note` is the optional reason, kept in the change log.
 */
export class SetPostInterviewStatusDto {
  @ApiProperty({ enum: POST_INTERVIEW_STATUSES })
  @IsIn(POST_INTERVIEW_STATUSES, {
    message: 'Choose a valid post-interview status.',
  })
  status: PostInterviewStatus;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 500 })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'Keep the reason to 500 characters.' })
  note?: string | null;
}
