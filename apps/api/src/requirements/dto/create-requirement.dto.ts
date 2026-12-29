import {
  CLIENT_COMMERCIAL_RULES_MAX,
  REQUIREMENT_FILLED_RULES,
  REQUIREMENT_PAYMENT_TERMS_MAX_DAYS,
  REQUIREMENT_GENDERS,
  REQUIREMENT_PRIORITIES,
  REQUIREMENT_SALARY_BASES,
  REQUIREMENT_STATUSES,
  type CustomFieldValue,
  type RequirementFilledRule,
  type RequirementGender,
  type RequirementPriority,
  type RequirementSalaryBasis,
  type RequirementStatus,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { RequirementTargetsDto } from './requirement-targets.dto.js';
import { FeeSlabDto } from '../../clients/dto/set-client-commercial.dto.js';
import { trim, trimOrNull } from '../../common/text.js';

/** Upper bound on openings for one requirement, to catch typos. */
export const MAX_OPENINGS = 1000;

/** Largest value of a Prisma `Int` column (₹2.14 crore in paise). */
const INT_MAX = 2_147_483_647;

/** Optional, but `null` fails: for required columns that have a default. */
const unlessUndefined = ValidateIf(
  (_: object, value: unknown) => value !== undefined,
);

export class CreateRequirementDto extends RequirementTargetsDto {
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

  /** JD: years of experience asked for (T-1643). */
  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 0 })
  @IsOptional()
  @IsInt({ message: 'Enter the minimum experience in whole years.' })
  @Min(0, { message: 'Experience cannot be negative.' })
  @Max(60, { message: 'Experience can be at most 60 years.' })
  experienceMinYears?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 0 })
  @IsOptional()
  @IsInt({ message: 'Enter the maximum experience in whole years.' })
  @Min(0, { message: 'Experience cannot be negative.' })
  @Max(60, { message: 'Experience can be at most 60 years.' })
  experienceMaxYears?: number | null;

  /** JD: salary offered, in paise, per `salaryBasis`. */
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 0,
    maximum: INT_MAX,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the minimum salary in whole paise.' })
  @Min(0, { message: 'The salary cannot be negative.' })
  @Max(INT_MAX, { message: 'The salary is too large.' })
  salaryMinPaise?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 0,
    maximum: INT_MAX,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the maximum salary in whole paise.' })
  @Min(0, { message: 'The salary cannot be negative.' })
  @Max(INT_MAX, { message: 'The salary is too large.' })
  salaryMaxPaise?: number | null;

  /** What the salary range means (T-2054): monthly CTC (default), annual CTC or monthly take-home. `null` is rejected. */
  @ApiPropertyOptional({ enum: REQUIREMENT_SALARY_BASES })
  @unlessUndefined
  @IsIn(REQUIREMENT_SALARY_BASES, {
    message: 'Choose monthly CTC, annual CTC or monthly take-home.',
  })
  salaryBasis?: RequirementSalaryBasis;

  /** Show the client's name to vendors and on the public job page (T-2054, D-2151). Defaults to no. */
  @ApiPropertyOptional({ type: Boolean, default: false })
  @unlessUndefined
  @IsBoolean({ message: 'Choose Yes or No for showing the client name.' })
  showClientName?: boolean;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'Graduate' })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(120)
  qualification?: string | null;

  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 0 })
  @IsOptional()
  @IsInt({ message: 'Enter the minimum age in whole years.' })
  @Min(14, { message: 'The minimum age must be 14 or more.' })
  @Max(100, { message: 'The age can be at most 100.' })
  ageMin?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 0 })
  @IsOptional()
  @IsInt({ message: 'Enter the maximum age in whole years.' })
  @Min(14, { message: 'The maximum age must be 14 or more.' })
  @Max(100, { message: 'The age can be at most 100.' })
  ageMax?: number | null;

  /** Defaults to any. `null` is rejected: the column is required. */
  @ApiPropertyOptional({ enum: REQUIREMENT_GENDERS })
  @unlessUndefined
  @IsIn(REQUIREMENT_GENDERS, { message: 'Choose any, male or female.' })
  gender?: RequirementGender;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'Telecom' })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(120)
  industry?: string | null;

  /** Commercials for this JD (T-1643): fee as a percent of CTC in basis points (1200 = 12%). Fee roles only. */
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 0,
    maximum: 10000,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the fee percent in basis points.' })
  @Min(0, { message: 'The fee percent cannot be negative.' })
  @Max(10000, { message: 'The fee percent cannot pass 100.' })
  feePercentBp?: number | null;

  /**
   * What this JD's percent and slabs are taken of (T-2151, D-2451, Excel FLOW-013): annual CTC, monthly CTC or monthly
   * take-home. `null` = the client's fee basis. Fee roles only; part of the fee override that needs approval.
   */
  @ApiPropertyOptional({ enum: REQUIREMENT_SALARY_BASES, nullable: true })
  @IsOptional()
  @IsIn(REQUIREMENT_SALARY_BASES, {
    message: 'Choose annual CTC, monthly CTC or monthly take-home for the fee.',
  })
  feeCtcBasis?: RequirementSalaryBasis | null;

  /**
   * This JD's salary slabs (T-2151, D-2451): bands of annual CTC, each a flat fee or a share of the CTC, checked like a
   * client's SLAB terms. `null` or an empty list = none. Fee roles only; part of the fee override.
   */
  @ApiPropertyOptional({ type: [FeeSlabDto], nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(CLIENT_COMMERCIAL_RULES_MAX)
  @ValidateNested({ each: true })
  @Type(() => FeeSlabDto)
  feeSlabs?: FeeSlabDto[] | null;

  /**
   * Days after the invoice date this JD's invoice is due (T-2151, D-2451), in place of the client's credit days. `null` =
   * the client's. Fee roles only; part of the fee override.
   */
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 0,
    maximum: REQUIREMENT_PAYMENT_TERMS_MAX_DAYS,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the payment terms as whole days.' })
  @Min(0, { message: 'Payment terms cannot be negative.' })
  @Max(REQUIREMENT_PAYMENT_TERMS_MAX_DAYS, {
    message: `Payment terms can be at most ${REQUIREMENT_PAYMENT_TERMS_MAX_DAYS} days.`,
  })
  paymentTermsDays?: number | null;

  /** Days a replacement is promised for. Fee roles only. */
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 0,
    maximum: 3650,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the replacement days as a whole number.' })
  @Min(0, { message: 'Replacement days cannot be negative.' })
  @Max(3650, { message: 'Replacement days can be at most 3650.' })
  replacementDays?: number | null;

  /**
   * Publish on website (T-1739, FLOW-018): Yes makes the public apply link (kept if there is one), No takes it down.
   * Owner and Manager only; a role that may not manage apply links gets 403 for this field.
   */
  @ApiPropertyOptional({ type: Boolean })
  @unlessUndefined
  @IsBoolean({ message: 'Choose Yes or No for publish on website.' })
  publishOnWebsite?: boolean;

  /**
   * Values of the agency's custom fields for jobs (T-2422, D-22407), field id to value, by the field's type. On an edit
   * only the fields sent change; `null` (or empty text) clears one. An id that is not a live field this role may see,
   * or a value of the wrong type, is a 400 naming `customFields.<id>`. When the property is
   * sent, even empty, every required field must end up filled (T-2425a).
   */
  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: {
      oneOf: [
        { type: 'string' },
        { type: 'number' },
        { type: 'boolean' },
        { type: 'array', items: { type: 'string' } },
      ],
      nullable: true,
    },
  })
  @IsOptional()
  @IsObject({ message: 'Custom fields must be an object.' })
  customFields?: Record<string, CustomFieldValue | null>;
}
