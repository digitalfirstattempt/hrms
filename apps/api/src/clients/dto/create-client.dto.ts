import {
  CLIENT_BILLING_CYCLES,
  CLIENT_DROP_PAYOUT_RULES,
  CLIENT_MAX_LOCATIONS,
  CLIENT_REPLACEMENT_CONDITIONS_MAX,
  CLIENT_FEE_CTC_BASES,
  CLIENT_FEE_MODELS,
  CLIENT_SOURCING_FEE_BASES,
  CLIENT_SERVICE_TYPES,
  CLIENT_STATUSES,
  type CustomFieldValue,
  type ClientBillingCycle,
  type ClientDropPayoutRule,
  type ClientFeeCtcBasis,
  type ClientFeeModel,
  type ClientServiceType,
  type ClientSourcingFeeBasis,
  type ClientStatus,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsObject,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { OptionalDay } from '../../common/optional-day.js';
import { IsGstin } from '../../common/contact-validators.js';
import { trim, trimOrNull } from '../../common/text.js';
import { SetClientCommercialDto } from './set-client-commercial.dto.js';

/** Largest value of a Prisma `Int` column (₹2.14 crore in paise). */
const INT_MAX = 2_147_483_647;

/** Optional, but `null` fails: for required columns that have a default or come from the session. */
const unlessUndefined = ValidateIf(
  (_: object, value: unknown) => value !== undefined,
);

/** One place the client hires for (T-2051, D-2130). */
export class ClientLocationDto {
  @ApiProperty({ example: 'Pune' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter the city of each location.' })
  @MaxLength(80, { message: 'Keep the city under 80 characters.' })
  city: string;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'Maharashtra' })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(80, { message: 'Keep the state under 80 characters.' })
  state?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'Keep the address under 500 characters.' })
  address?: string | null;
}

/** The locations without repeats: the same city and state (compared without case) is kept once, the first one. */
export function distinctClientLocations(value: unknown): unknown {
  if (!Array.isArray(value)) return value;
  const seen = new Set<string>();
  return value.filter((item: unknown) => {
    if (typeof item !== 'object' || item === null) return true;
    const { city, state } = item as { city?: unknown; state?: unknown };
    if (typeof city !== 'string') return true;
    const key = `${city.trim().toLowerCase()}|${typeof state === 'string' ? state.trim().toLowerCase() : ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export class CreateClientDto {
  @ApiProperty({ example: 'Deepa Textiles Pvt Ltd' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter the client name.' })
  @MaxLength(160)
  name: string;

  /**
   * Who runs the client: an active Manager or the Owner (D-016). The Owner may name either, or
   * leave it out to run the client themselves; a Manager may leave it out (the client is
   * theirs) and may not name anyone else.
   */
  @ApiPropertyOptional({ format: 'uuid' })
  @unlessUndefined
  @IsUUID('all', { message: 'Choose the manager who runs this client.' })
  managerId?: string;

  /**
   * The onboarding owner told on Selected and Joined (T-1715, D-2191): the Owner, the client's Manager or a Team Lead
   * under that Manager. `null` clears it (the agency's default, else the Manager, is told).
   */
  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  @ValidateIf((_o, value) => value !== null && value !== undefined)
  @IsUUID('all', { message: 'Choose a person as the onboarding owner.' })
  onboardingOwnerId?: string | null;

  /** A new client starts On hold and turns Active on its first approval; Active here is a 409 (T-2052, D-2171). */
  @ApiPropertyOptional({ enum: CLIENT_STATUSES, default: 'ON_HOLD' })
  @unlessUndefined
  @IsIn(CLIENT_STATUSES, { message: 'Choose active, on hold or closed.' })
  status?: ClientStatus;

  @ApiPropertyOptional({ enum: CLIENT_SERVICE_TYPES, default: 'RECRUITMENT' })
  @unlessUndefined
  @IsIn(CLIENT_SERVICE_TYPES, {
    message: 'Choose recruitment, payroll staffing or both.',
  })
  serviceType?: ClientServiceType;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'BFSI' })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(80)
  industry?: string | null;

  /** 15-character GST number. Stored upper-case. */
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '27AAPFU0939F1ZV',
  })
  @Transform(({ value }: { value: unknown }) => {
    const text = trimOrNull({ value });
    return typeof text === 'string' ? text.toUpperCase() : text;
  })
  @IsOptional()
  @IsGstin()
  gstin?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(500)
  address?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'Pune' })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(80)
  city?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'Maharashtra' })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(80)
  state?: string | null;

  /** The places the client hires for (T-2051); replaces the list on an edit; an empty list clears it. */
  @ApiPropertyOptional({
    type: [ClientLocationDto],
    maxItems: CLIENT_MAX_LOCATIONS,
  })
  @Transform(({ value }: { value: unknown }) => distinctClientLocations(value))
  @unlessUndefined
  @IsArray({ message: 'Enter the locations as a list.' })
  @ArrayMaxSize(CLIENT_MAX_LOCATIONS, {
    message: `Add at most ${CLIENT_MAX_LOCATIONS} locations.`,
  })
  @ValidateNested({ each: true })
  @Type(() => ClientLocationDto)
  locations?: ClientLocationDto[];

  /** Lock-in: days after a joining before the placement is billable (D-012). */
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 0,
    maximum: 3650,
  })
  @IsOptional()
  @IsInt({ message: 'Billing days must be a whole number.' })
  @Min(0, { message: 'Billing days cannot be negative.' })
  @Max(3650, { message: 'Billing days can be at most 3650.' })
  billingDays?: number | null;

  /** Days after the invoice date an invoice to this client falls due; null = the Owner's default (T-833, D-192). */
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 0,
    maximum: 180,
  })
  @IsOptional()
  @IsInt({ message: 'Credit days must be a whole number.' })
  @Min(0, { message: 'Credit days cannot be negative.' })
  @Max(180, { message: 'Credit days can be at most 180.' })
  creditDays?: number | null;

  /** Days after a placed candidate drops within which a replacement is due; null = none set (T-1650, D-1181). */
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 1,
    maximum: 365,
  })
  @IsOptional()
  @IsInt({ message: 'Replacement deadline days must be a whole number.' })
  @Min(1, { message: 'Replacement deadline days must be at least 1.' })
  @Max(365, { message: 'Replacement deadline days can be at most 365.' })
  replacementDeadlineDays?: number | null;

  /** Replacement conditions in the client's words (T-2344, D-22344). Recruitment only: a Payroll Staffing client refuses it. */
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: CLIENT_REPLACEMENT_CONDITIONS_MAX,
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(CLIENT_REPLACEMENT_CONDITIONS_MAX, {
    message: `Keep the replacement conditions under ${CLIENT_REPLACEMENT_CONDITIONS_MAX} characters.`,
  })
  replacementConditions?: string | null;

  /** How often the client is billed (T-2344, D-22344); null = none agreed. Common to every service type. */
  @ApiPropertyOptional({ enum: CLIENT_BILLING_CYCLES, nullable: true })
  @IsOptional()
  @IsIn(CLIENT_BILLING_CYCLES, {
    message: 'Choose monthly, on joining, on milestones or quarterly.',
  })
  billingCycle?: ClientBillingCycle | null;

  /**
   * What a drop after joining inside the replacement period does to the vendor payout and the incentive (T-2367,
   * D-22367); left out = the stored value (Pro rata on a new client). A required column, so null is refused.
   */
  @ApiPropertyOptional({ enum: CLIENT_DROP_PAYOUT_RULES })
  @unlessUndefined
  @IsIn(CLIENT_DROP_PAYOUT_RULES, { message: 'Choose zero, pro rata or full.' })
  dropPayoutRule?: ClientDropPayoutRule;

  /**
   * How the recruitment fee is earned; left out = the stored value (per joining on a new client). No `default` in the
   * document, so the web client may leave it out: a Payroll Staffing client has none to send back (T-2344c).
   */
  @ApiPropertyOptional({ enum: CLIENT_FEE_MODELS })
  @unlessUndefined
  @IsIn(CLIENT_FEE_MODELS, { message: 'Choose per joining or per selection.' })
  feeModel?: ClientFeeModel;

  /** Agreed fee per joining or selection, in paise (₹1 = 100). */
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

  /**
   * What a percent fee is taken of: monthly CTC or take-home pay; null = annual CTC (T-1642). The one basis serves the
   * percent sourcing fee and the percent recurring fee (T-2306, D-22306).
   */
  @ApiPropertyOptional({
    enum: CLIENT_FEE_CTC_BASES,
    nullable: true,
  })
  @IsOptional()
  @IsIn(CLIENT_FEE_CTC_BASES, {
    message: 'Choose monthly CTC or take-home pay.',
  })
  feeCtcBasis?: ClientFeeCtcBasis | null;

  /** One-time sourcing fee in paise, apart from the recurring fee (T-1642). */
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 0,
    maximum: INT_MAX,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the sourcing fee in whole paise.' })
  @Min(0, { message: 'The sourcing fee cannot be negative.' })
  @Max(INT_MAX, { message: 'The sourcing fee is too large.' })
  sourcingFeePaise?: number | null;

  /**
   * The sourcing fee as a share of the client's sourcing basis (`sourcingFeeCtcBasis`, else `feeCtcBasis`), in basis
   * points (T-2053, D-2132, T-2306, T-2312). A client has a flat
   * (`sourcingFeePaise`) or a percent sourcing fee, never both.
   */
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 1,
    maximum: 10000,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the sourcing fee percentage in basis points.' })
  @Min(1, { message: 'The sourcing fee percentage must be above zero.' })
  @Max(10000, { message: 'The sourcing fee percentage cannot pass 100%.' })
  sourcingFeeBasisPoints?: number | null;

  /**
   * What the percent sourcing fee is a share of, apart from the recurring fee's `feeCtcBasis` (T-2312, D-22312). Null or
   * left out = follow the fee basis. Refused without a percent sourcing fee.
   */
  @ApiPropertyOptional({
    enum: CLIENT_SOURCING_FEE_BASES,
    nullable: true,
  })
  @IsOptional()
  @IsIn(CLIENT_SOURCING_FEE_BASES, {
    message: 'Choose annual CTC, monthly CTC or take-home pay.',
  })
  sourcingFeeCtcBasis?: ClientSourcingFeeBasis | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 0,
    maximum: 100000,
  })
  @IsOptional()
  @IsInt({ message: 'Target joinings must be a whole number.' })
  @Min(0, { message: 'Target joinings cannot be negative.' })
  @Max(100000, { message: 'Target joinings can be at most 100000.' })
  targetJoinings?: number | null;

  /** Optional end of the agreement, `YYYY-MM-DD`. */
  @ApiPropertyOptional({
    type: String,
    format: 'date',
    nullable: true,
    example: '2027-03-31',
  })
  @Transform(trimOrNull)
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Enter the closing date as YYYY-MM-DD.',
  })
  @IsISO8601(
    { strict: true },
    { message: 'Enter a real closing date as YYYY-MM-DD.' },
  )
  closingDate?: string | null;

  /** When the contract starts, `YYYY-MM-DD` (T-773). */
  @OptionalDay('contract start date', '2026-04-01')
  contractStartsOn?: string | null;

  /**
   * When the contract ends, `YYYY-MM-DD`, never before `contractStartsOn` (T-773). The clients list
   * and the dashboard warn when it is a week away.
   */
  @OptionalDay('contract end date', '2027-03-31')
  contractEndsOn?: string | null;

  /**
   * The starting commercial terms (T-2344, D-22344), the shape of `PUT /clients/:id/commercial-terms`. The model must fit the
   * service type (`clientFieldsForServiceType`). Left out = a flat fee from `feePaise`. Create only: later changes go through
   * the commercial terms route or a fee revision. The client still starts pending approval. Owner only, like that route
   * (403 for anyone else).
   */
  @ApiPropertyOptional({ type: SetClientCommercialDto })
  @unlessUndefined
  @ValidateNested()
  @Type(() => SetClientCommercialDto)
  commercial?: SetClientCommercialDto;

  /**
   * Values of the agency's custom client fields (T-2421, D-22407), field id to value. On an edit only the fields sent
   * change; `null` (or empty text) clears one. An id that is not a live field, or a value of the wrong type, is a 400
   * naming `customFields.<id>`. When the property is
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
