import {
  DEPLOYMENT_NOTE_MAX,
  DEPLOYMENT_PLACE_MAX,
  type DeploymentStatus,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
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
} from 'class-validator';
import { OptionalDay } from '../../common/optional-day.js';
import { trim, trimOrNull } from '../../common/text.js';

/** A new deployment starts live or on hold; it is ended later, never created ended. */
export const CREATE_DEPLOYMENT_STATUSES = ['ACTIVE', 'ON_HOLD'] as const;

export class CreateDeploymentDto {
  @ApiProperty({ format: 'uuid', description: 'The employee to deploy.' })
  @IsUUID('all', { message: 'Choose an employee.' })
  userId: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a client.' })
  clientId: string;

  /** An agreement of the same client; `null` or missing means none. */
  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  @Transform(trimOrNull)
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid contract.' })
  agreementId?: string | null;

  @ApiProperty({ example: 'Pune plant' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter the site.' })
  @MaxLength(DEPLOYMENT_PLACE_MAX)
  site: string;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'Hinjewadi' })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(DEPLOYMENT_PLACE_MAX)
  branch?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'Operations' })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(DEPLOYMENT_PLACE_MAX)
  department?: string | null;

  /** `YYYY-MM-DD`. */
  @ApiProperty({ type: String, format: 'date', example: '2026-11-01' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Enter the start date as YYYY-MM-DD.',
  })
  @IsISO8601(
    { strict: true },
    { message: 'Enter a real start date as YYYY-MM-DD.' },
  )
  startsOn: string;

  /** `YYYY-MM-DD`, never before `startsOn`; `null` or missing means open-ended. */
  @OptionalDay('end date', '2027-03-31')
  endsOn?: string | null;

  @ApiPropertyOptional({
    enum: CREATE_DEPLOYMENT_STATUSES,
    description: 'Missing means ACTIVE.',
  })
  @IsOptional()
  @IsIn(CREATE_DEPLOYMENT_STATUSES, { message: 'Choose Active or On hold.' })
  status?: Extract<DeploymentStatus, 'ACTIVE' | 'ON_HOLD'>;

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
