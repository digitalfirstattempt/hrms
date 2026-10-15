import { MAX_MONTHLY_TARGET, PERFORMANCE_MONTH_PATTERN } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsUUID, Matches, Max, Min } from 'class-validator';

/**
 * A recruiter's targets for one month. Setting it again replaces both numbers; 0 means no target
 * for that measure. Who set it comes from the session, never the body.
 */
export class SetTargetDto {
  @ApiProperty({ format: 'uuid', description: 'The recruiter.' })
  @IsUUID('all', { message: 'Choose a recruiter.' })
  userId: string;

  @ApiProperty({ type: String, example: '2026-10' })
  @Matches(PERFORMANCE_MONTH_PATTERN, {
    message: 'Enter the month as YYYY-MM.',
  })
  month: string;

  @ApiProperty({ minimum: 0, maximum: MAX_MONTHLY_TARGET, example: 40 })
  @Type(() => Number)
  @IsInt({ message: 'The submissions target must be a whole number.' })
  @Min(0, { message: 'The submissions target cannot be negative.' })
  @Max(MAX_MONTHLY_TARGET, {
    message: `The submissions target can be at most ${MAX_MONTHLY_TARGET}.`,
  })
  submissionsTarget: number;

  @ApiProperty({ minimum: 0, maximum: MAX_MONTHLY_TARGET, example: 4 })
  @Type(() => Number)
  @IsInt({ message: 'The joinings target must be a whole number.' })
  @Min(0, { message: 'The joinings target cannot be negative.' })
  @Max(MAX_MONTHLY_TARGET, {
    message: `The joinings target can be at most ${MAX_MONTHLY_TARGET}.`,
  })
  joiningsTarget: number;
}
