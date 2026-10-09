import { REQUIREMENT_STATUSES, type RequirementStatus } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Upper bound on openings for one requirement, to catch typos. */
export const MAX_OPENINGS = 1000;

export class CreateRequirementDto {
  /** The client the opening is for. A Manager may use only their own clients. */
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a client.' })
  clientId: string;

  @ApiProperty({ example: 'Customer support executive' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter the job title.' })
  @MaxLength(160)
  title: string;

  /** How many people the client wants for this opening. */
  @ApiProperty({ minimum: 1, maximum: MAX_OPENINGS, example: 1 })
  @IsInt({ message: 'Openings must be a whole number.' })
  @Min(1, { message: 'Openings must be 1 or more.' })
  @Max(MAX_OPENINGS, { message: `Openings can be at most ${MAX_OPENINGS}.` })
  openings: number;

  /** Defaults to open. `null` is rejected: the column is required. */
  @ApiPropertyOptional({ enum: REQUIREMENT_STATUSES })
  @ValidateIf((_object, value) => value !== undefined)
  @IsIn(REQUIREMENT_STATUSES, { message: 'Choose open, on hold or closed.' })
  status?: RequirementStatus;
}
