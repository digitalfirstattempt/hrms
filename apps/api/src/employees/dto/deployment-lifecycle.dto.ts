import { DEPLOYMENT_REASON_MAX } from '@fa/shared';
import { ApiProperty, OmitType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsISO8601,
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { OptionalDay } from '../../common/optional-day.js';
import { trim } from '../../common/text.js';
import { CreateDeploymentDto } from './create-deployment.dto.js';

/** The day the client confirmed the joining; missing means today (India). */
export class ConfirmJoiningDto {
  @OptionalDay('confirmation date', '2026-11-03')
  confirmedOn?: string | null;
}

/**
 * Move an employee to another client or site (T-904, D-354). The old deployment ends the day before
 * `startsOn`; the employee and the status are never sent.
 */
export class TransferDeploymentDto extends OmitType(CreateDeploymentDto, [
  'userId',
  'endsOn',
  'status',
  'note',
] as const) {
  @ApiProperty({ example: 'Client moved the team to the Pune plant.' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter the reason for the transfer.' })
  @MaxLength(DEPLOYMENT_REASON_MAX)
  reason: string;
}

export class ExitDeploymentDto {
  /** `YYYY-MM-DD`, not before the deployment's start and not in the future. */
  @ApiProperty({ type: String, format: 'date', example: '2026-11-03' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Enter the last working day as YYYY-MM-DD.',
  })
  @IsISO8601(
    { strict: true },
    { message: 'Enter a real last working day as YYYY-MM-DD.' },
  )
  lastWorkingDay: string;

  @ApiProperty({ example: 'Resigned.' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter the reason for the exit.' })
  @MaxLength(DEPLOYMENT_REASON_MAX)
  reason: string;
}
