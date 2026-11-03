import {
  REQUIREMENT_FILLED_RULES,
  REQUIREMENT_PRIORITIES,
  REQUIREMENT_STATUSES,
  type RequirementFilledRule,
  type RequirementPriority,
  type RequirementStatus,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { trim, trimOrNull } from '../../common/text.js';

/** Upper bound on openings for one requirement, to catch typos. */
export const MAX_OPENINGS = 1000;

/** Largest value of a Prisma `Int` column (₹2.14 crore in paise). */
const INT_MAX = 2_147_483_647;

/** Optional, but `null` fails: for required columns that have a default. */
const unlessUndefined = ValidateIf(
  (_: object, value: unknown) => value !== undefined,
);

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
  @unlessUndefined
  @IsIn(REQUIREMENT_STATUSES, { message: 'Choose open, on hold or closed.' })
  status?: RequirementStatus;

  /** Defaults to medium. `null` is rejected: the column is required. */
  @ApiPropertyOptional({ enum: REQUIREMENT_PRIORITIES, default: 'MEDIUM' })
  @unlessUndefined
  @IsIn(REQUIREMENT_PRIORITIES, { message: 'Choose low, medium or high.' })
  priority?: RequirementPriority;

  /** What to do when every opening is filled by a Joined candidate (D-162). Defaults to nothing. */
  @ApiPropertyOptional({ enum: REQUIREMENT_FILLED_RULES, default: 'OFF' })
  @unlessUndefined
  @IsIn(REQUIREMENT_FILLED_RULES, {
    message: 'Choose to leave it, put it on hold or close it.',
  })
  filledRule?: RequirementFilledRule;

  /** Whether the rule may open the job again when it is no longer filled (D-162). Defaults to yes. */
  @ApiPropertyOptional({ type: Boolean, default: true })
  @unlessUndefined
  @IsBoolean({ message: 'Choose yes or no for reopening.' })
  autoReopen?: boolean;

  /** Where the job is, free text (a city or area). */
  @ApiPropertyOptional({ type: String, nullable: true, example: 'Pune' })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(80)
  location?: string | null;

  /** The job description. */
  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string | null;

  /**
   * This opening's fee in paise (₹1 = 100) when it differs from the client's (D-012). `null`
   * means the client's fee applies.
   */
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 0,
    maximum: INT_MAX,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the fee in whole paise.' })
  @Min(0, { message: 'The fee cannot be negative.' })
  @Max(INT_MAX, { message: 'The fee is too large.' })
  feePaise?: number | null;
}
