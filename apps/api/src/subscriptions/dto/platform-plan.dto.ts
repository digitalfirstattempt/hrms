import {
  PLATFORM_COMP_MAX_DAYS,
  PLATFORM_TRIAL_EXTENSION_MAX_DAYS,
  type Page,
} from '@fa/shared';
import {
  ApiProperty,
  ApiPropertyOptional,
  OmitType,
  PartialType,
} from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { trim, trimOrNull } from '../../common/text.js';

const MAX_PRICE_PAISE = 100_000_000;
const MAX_LIMIT = 1_000_000_000;
const REASON_MAX = 500;

/** `POST /platform/subscription-plans` (T-1520, D-803): a new plan of the catalogue. The platform admin only. */
export class CreatePlanDto {
  @ApiProperty({
    example: 'ENTERPRISE',
    description: 'Capital letters, digits and underscore. Never changes.',
  })
  @Transform(trim)
  @IsString()
  @Matches(/^[A-Z][A-Z0-9_]{1,29}$/, {
    message:
      'The code is 2 to 30 capital letters, digits or underscores, starting with a letter.',
  })
  code: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter the plan name.' })
  @MaxLength(60, { message: 'The name can be at most 60 characters.' })
  name: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter the plan description.' })
  @MaxLength(300, { message: 'The description can be at most 300 characters.' })
  description: string;

  @ApiProperty({ description: 'Price for one month, in paise.' })
  @IsInt({ message: 'The monthly price must be a whole number of paise.' })
  @Min(0, { message: 'The monthly price cannot be negative.' })
  @Max(MAX_PRICE_PAISE, { message: 'The monthly price is too large.' })
  monthlyPaise: number;

  @ApiProperty({ description: 'Price for one year, in paise.' })
  @IsInt({ message: 'The yearly price must be a whole number of paise.' })
  @Min(0, { message: 'The yearly price cannot be negative.' })
  @Max(MAX_PRICE_PAISE, { message: 'The yearly price is too large.' })
  yearlyPaise: number;

  @ApiPropertyOptional({
    description:
      'Ranks the plans (higher is bigger). Left out: after the last plan.',
  })
  @IsOptional()
  @IsInt({ message: 'The order must be a whole number.' })
  @Min(1, { message: 'The order starts at 1.' })
  @Max(1000, { message: 'The order is at most 1000.' })
  sortOrder?: number;

  @ApiPropertyOptional({ description: 'Offered to agencies. Default true.' })
  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'Null is no cap.',
  })
  @IsOptional()
  @IsInt()
  @Min(1, { message: 'The seat limit is at least 1.' })
  @Max(MAX_LIMIT)
  maxSeats?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1, { message: 'The branch limit is at least 1.' })
  @Max(MAX_LIMIT)
  maxBranches?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'Whole mebibytes.',
  })
  @IsOptional()
  @IsInt()
  @Min(1, { message: 'The storage limit is at least 1 MB.' })
  @Max(MAX_LIMIT)
  maxStorageMb?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'Per month.',
  })
  @IsOptional()
  @IsInt()
  @Min(0, { message: 'The AI call limit cannot be negative.' })
  @Max(MAX_LIMIT)
  maxAiCalls?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'Per month.',
  })
  @IsOptional()
  @IsInt()
  @Min(0, { message: 'The API call limit cannot be negative.' })
  @Max(MAX_LIMIT)
  maxApiCalls?: number | null;
}

/** `PUT /platform/subscription-plans/:id`: the code and the order never change. */
export class UpdatePlanDto extends PartialType(
  OmitType(CreatePlanDto, ['code', 'sortOrder'] as const),
  { skipNullProperties: false },
) {}

export class PlatformPlanResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  code: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  description: string;

  @ApiProperty()
  monthlyPaise: number;

  @ApiProperty()
  yearlyPaise: number;

  @ApiProperty()
  sortOrder: number;

  @ApiProperty()
  active: boolean;

  @ApiProperty({ type: Number, nullable: true })
  maxSeats: number | null;

  @ApiProperty({ type: Number, nullable: true })
  maxBranches: number | null;

  @ApiProperty({ type: Number, nullable: true })
  maxStorageMb: number | null;

  @ApiProperty({ type: Number, nullable: true })
  maxAiCalls: number | null;

  @ApiProperty({ type: Number, nullable: true })
  maxApiCalls: number | null;
}

export class PlatformPlanPage implements Page<PlatformPlanResponse> {
  @ApiProperty({ type: [PlatformPlanResponse] })
  items: PlatformPlanResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

export class PlanChangeActor {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

export class PlatformPlanChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  planId: string;

  @ApiProperty()
  planCode: string;

  @ApiProperty({ enum: ['CREATED', 'UPDATED'] })
  action: string;

  @ApiProperty({ type: 'object', additionalProperties: true, nullable: true })
  fromValue: Record<string, unknown> | null;

  @ApiProperty({ type: 'object', additionalProperties: true })
  toValue: Record<string, unknown>;

  @ApiProperty({ type: PlanChangeActor })
  changedBy: PlanChangeActor;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class PlatformPlanChangePage implements Page<PlatformPlanChangeResponse> {
  @ApiProperty({ type: [PlatformPlanChangeResponse] })
  items: PlatformPlanChangeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** `POST /platform/subscriptions/:agencyId/extend-trial`. */
export class ExtendTrialDto {
  @ApiProperty({
    description: `Days added to the trial, 1 to ${PLATFORM_TRIAL_EXTENSION_MAX_DAYS}.`,
  })
  @IsInt({ message: 'Enter a whole number of days.' })
  @Min(1, { message: 'Add at least 1 day.' })
  @Max(PLATFORM_TRIAL_EXTENSION_MAX_DAYS, {
    message: `Add at most ${PLATFORM_TRIAL_EXTENSION_MAX_DAYS} days at a time.`,
  })
  days: number;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(REASON_MAX, {
    message: `The note can be at most ${REASON_MAX} characters.`,
  })
  note?: string | null;
}

/** `POST /platform/subscriptions/:agencyId/grant-comp`: free days on an active subscription. */
export class GrantCompDto {
  @ApiProperty({
    description: `Free days added to the paid period, 1 to ${PLATFORM_COMP_MAX_DAYS}.`,
  })
  @IsInt({ message: 'Enter a whole number of days.' })
  @Min(1, { message: 'Grant at least 1 day.' })
  @Max(PLATFORM_COMP_MAX_DAYS, {
    message: `Grant at most ${PLATFORM_COMP_MAX_DAYS} days at a time.`,
  })
  days: number;

  @ApiProperty({ description: 'Why the period is free.' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Give the reason for the free period.' })
  @MaxLength(REASON_MAX, {
    message: `The reason can be at most ${REASON_MAX} characters.`,
  })
  reason: string;
}
