import {
  DEPLOYMENT_NOTE_MAX,
  DEPLOYMENT_PLACE_MAX,
  DEPLOYMENT_STATUSES,
  type DeploymentStatus,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { OptionalDay } from '../../common/optional-day.js';
import { trim, trimOrNull } from '../../common/text.js';

const given = (_: object, value: unknown) => value !== undefined;

/**
 * A missing field is left unchanged. `agreementId`, `branch`, `department`, `endsOn` and `note`
 * accept `null` to clear; `site`, `startsOn` and `status` are required columns, so `null` is a 400.
 * The employee and the client never change: end the deployment and add a new one.
 */
export class UpdateDeploymentDto {
  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  @Transform(trimOrNull)
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid contract.' })
  agreementId?: string | null;

  @ApiPropertyOptional({ example: 'Pune plant' })
  @Transform(trim)
  @ValidateIf(given)
  @IsString()
  @IsNotEmpty({ message: 'Enter the site.' })
  @MaxLength(DEPLOYMENT_PLACE_MAX)
  site?: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(DEPLOYMENT_PLACE_MAX)
  branch?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(DEPLOYMENT_PLACE_MAX)
  department?: string | null;

  @ApiPropertyOptional({ type: String, format: 'date', example: '2026-11-01' })
  @ValidateIf(given)
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Enter the start date as YYYY-MM-DD.',
  })
  @IsISO8601(
    { strict: true },
    { message: 'Enter a real start date as YYYY-MM-DD.' },
  )
  startsOn?: string;

  @OptionalDay('end date', '2027-03-31')
  endsOn?: string | null;

  @ApiPropertyOptional({ enum: DEPLOYMENT_STATUSES })
  @ValidateIf(given)
  @IsIn(DEPLOYMENT_STATUSES, {
    message: 'Choose Active, On hold or Ended.',
  })
  status?: DeploymentStatus;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: DEPLOYMENT_NOTE_MAX,
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(DEPLOYMENT_NOTE_MAX)
  note?: string | null;
}
