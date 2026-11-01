import {
  MAX_DAILY_TARGET,
  MAX_MONTHLY_TARGET,
  MAX_TEAM_TARGET,
  MONTH_PATTERN,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsUUID, Matches, Max, Min } from 'class-validator';

/**
 * A recruiter's targets for one month. Setting it again replaces both numbers; 0 means no target
 * for that measure. Who set it comes from the session, never the body.
 */
export class SetTargetDto {
  @ApiProperty({ format: 'uuid', description: 'The recruiter.' })
  @IsUUID('all', { message: 'Choose a recruiter.' })
  userId: string;

  @ApiProperty({ type: String, example: '2026-10' })
  @Matches(MONTH_PATTERN, {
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

  @ApiPropertyOptional({
    minimum: 0,
    maximum: MAX_DAILY_TARGET,
    example: 3,
    description:
      'Submissions wanted each day of the month (T-817); 0 = none. Left out, the saved value stays.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'The daily submissions target must be a whole number.' })
  @Min(0, { message: 'The daily submissions target cannot be negative.' })
  @Max(MAX_DAILY_TARGET, {
    message: `The daily submissions target can be at most ${MAX_DAILY_TARGET}.`,
  })
  dailySubmissionsTarget?: number;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: MAX_DAILY_TARGET,
    example: 1,
    description:
      'Joinings wanted each day of the month (T-817); 0 = none. Left out, the saved value stays.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'The daily joinings target must be a whole number.' })
  @Min(0, { message: 'The daily joinings target cannot be negative.' })
  @Max(MAX_DAILY_TARGET, {
    message: `The daily joinings target can be at most ${MAX_DAILY_TARGET}.`,
  })
  dailyJoiningsTarget?: number;
}

/**
 * A Team Lead team's targets for one month (T-817). Setting it again replaces both numbers; 0 means no
 * target for that measure. Who set it comes from the session, never the body.
 */
export class SetTeamTargetDto {
  @ApiProperty({ format: 'uuid', description: 'The Team Lead.' })
  @IsUUID('all', { message: 'Choose a team lead.' })
  teamLeadId: string;

  @ApiProperty({ type: String, example: '2026-11' })
  @Matches(MONTH_PATTERN, { message: 'Enter the month as YYYY-MM.' })
  month: string;

  @ApiProperty({ minimum: 0, maximum: MAX_TEAM_TARGET, example: 200 })
  @Type(() => Number)
  @IsInt({ message: 'The submissions target must be a whole number.' })
  @Min(0, { message: 'The submissions target cannot be negative.' })
  @Max(MAX_TEAM_TARGET, {
    message: `The submissions target can be at most ${MAX_TEAM_TARGET}.`,
  })
  submissionsTarget: number;

  @ApiProperty({ minimum: 0, maximum: MAX_TEAM_TARGET, example: 20 })
  @Type(() => Number)
  @IsInt({ message: 'The joinings target must be a whole number.' })
  @Min(0, { message: 'The joinings target cannot be negative.' })
  @Max(MAX_TEAM_TARGET, {
    message: `The joinings target can be at most ${MAX_TEAM_TARGET}.`,
  })
  joiningsTarget: number;
}
