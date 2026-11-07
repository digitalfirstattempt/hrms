import { AGENCY_GRACE_DAYS_MAX, AGENCY_RESTRICTED_DAYS_MAX } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Max, Min } from 'class-validator';

/** `PUT /platform/access-settings` (T-1591, D-823): the two lengths, replaced together. */
export class UpdateAccessSettingsDto {
  @ApiProperty({
    minimum: 0,
    maximum: AGENCY_GRACE_DAYS_MAX,
    description: 'Days of full access after a lapse.',
  })
  @IsInt({ message: 'Enter the grace period as whole days.' })
  @Min(0, { message: 'The grace period cannot be negative.' })
  @Max(AGENCY_GRACE_DAYS_MAX, {
    message: `The grace period is at most ${AGENCY_GRACE_DAYS_MAX} days.`,
  })
  graceDays: number;

  @ApiProperty({
    minimum: 0,
    maximum: AGENCY_RESTRICTED_DAYS_MAX,
    description: 'Days of read-only access after the grace period.',
  })
  @IsInt({ message: 'Enter the read-only period as whole days.' })
  @Min(0, { message: 'The read-only period cannot be negative.' })
  @Max(AGENCY_RESTRICTED_DAYS_MAX, {
    message: `The read-only period is at most ${AGENCY_RESTRICTED_DAYS_MAX} days.`,
  })
  restrictedDays: number;
}

export class AccessSettingsResponse {
  @ApiProperty()
  graceDays: number;

  @ApiProperty()
  restrictedDays: number;

  @ApiProperty({ description: 'False while the shipped defaults apply.' })
  custom: boolean;
}
