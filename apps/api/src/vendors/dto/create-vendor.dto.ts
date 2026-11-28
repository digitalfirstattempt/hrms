import {
  cleanCityList,
  MAX_PAYOUT_BASIS_POINTS,
  MAX_PAYOUT_DAYS,
  MAX_PAYOUT_PAISE,
  MAX_REPLACEMENT_DAYS,
  MAX_VENDOR_CITY_LENGTH,
  MAX_VENDOR_PREFERRED_CITIES,
  MAX_VENDOR_CAP,
  MAX_VENDOR_SOURCING_CAPACITY,
  VENDOR_PAYOUT_KINDS,
  type CustomFieldValue,
  VENDOR_EDIT_STATUSES,
  VENDOR_SPECIALTIES,
  VENDOR_TYPES,
  type VendorPayoutKind,
  type VendorEditStatus,
  type VendorSpecialty,
  type VendorType,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { toEmailOrNull } from '../../candidates/dto/create-candidate.dto.js';
import {
  canonicalStateName,
  INDIAN_STATE_NAMES,
  PHONE_MESSAGE,
  PHONE_PATTERN,
  PIN_MESSAGE,
  PIN_PATTERN,
  VENDOR_MAX_WORKING_LOCATIONS,
} from '@fa/shared';
import { Transform, Type } from 'class-transformer';
import { ValidateNested } from 'class-validator';

import { toPhone } from '../../candidates/phone.js';
import { GSTIN_PATTERN } from '@fa/shared';
import { trim, trimOrNull } from '../../common/text.js';

/** Optional, but `null` fails: for required columns that have a default or come from the session. */
const unlessUndefined = ValidateIf(
  (_: object, value: unknown) => value !== undefined,
);

/** A state typed in any case becomes the listed spelling; anything else is kept so `@IsIn` refuses it. */
export const toState = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string'
    ? (canonicalStateName(value) ?? value.trim())
    : value;

const toPhoneOrNull = ({ value }: { value: unknown }): unknown =>
  value === null || value === '' ? null : toPhone({ value });

/** One city and state the vendor works in (T-1905, D-1930). */
export class VendorWorkingLocationDto {
  @ApiProperty({ example: 'Pune' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter the city.' })
  @MaxLength(MAX_VENDOR_CITY_LENGTH)
  city: string;

  @ApiProperty({ example: 'Maharashtra', enum: INDIAN_STATE_NAMES })
  @Transform(toState)
  @IsIn(INDIAN_STATE_NAMES, { message: 'Choose a state from the list.' })
  state: string;
}

/** The pairs without repeats (city compared without case, per state). */
export function distinctLocations(value: unknown): unknown {
  if (!Array.isArray(value)) return value;
  const seen = new Set<string>();
  return value.filter((item: unknown) => {
    if (typeof item !== 'object' || item === null) return true;
    const { city, state } = item as { city?: unknown; state?: unknown };
    if (typeof city !== 'string' || typeof state !== 'string') return true;
    const key = `${city.toLowerCase()}|${state.toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** A partner agency (T-307, D-040). The managing staff member is the caller or, for the Owner, a Manager. */
export class CreateVendorDto {
  @ApiProperty({ example: 'Deepa Staffing Services' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter the agency name.' })
  @MaxLength(160)
  name: string;

  @ApiProperty({ example: 'Pune' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter the city.' })
  @MaxLength(80)
  city: string;

  @ApiProperty({ example: 'Deepa' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter the contact person.' })
  @MaxLength(120)
  contactName: string;

  /** An Indian mobile number; stored as its 10 digits (D-025). */
  @ApiProperty({ example: '+91 98765 43210' })
  @Transform(toPhone)
  @IsString()
  @Matches(PHONE_PATTERN, { message: PHONE_MESSAGE })
  contactPhone: string;

  /** Stored lower-case (D-009). */
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'contact@agency.example',
  })
  @Transform(toEmailOrNull)
  @IsOptional()
  @IsEmail({}, { message: 'Enter a valid email address.' })
  @MaxLength(254)
  contactEmail?: string | null;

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
  @Matches(GSTIN_PATTERN, {
    message: 'Enter a valid 15-character GSTIN, such as 27AAPFU0939F1ZV.',
  })
  gstin?: string | null;

  /** A free-text note about the payout (T-702, D-100). The terms that are computed are the four `payout*` fields below. */
  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(200)
  payoutTerms?: string | null;

  /**
   * How the vendor is paid per placement (T-702, D-100), all four together or none: a kind with its
   * own amount (`payoutBasisPoints` for a percent of CTC, `payoutFlatPaise` for a flat amount) and
   * `payoutDays` after the joining date. `null` clears. The cross-field rule is checked in the
   * service (`assertPayoutTerms`), against what the vendor already has on an update.
   */
  @ApiPropertyOptional({
    enum: VENDOR_PAYOUT_KINDS,
    nullable: true,
    example: 'PERCENT_OF_CTC',
  })
  @IsOptional()
  @IsIn(VENDOR_PAYOUT_KINDS, {
    message: 'Choose a percent of CTC or a flat amount.',
  })
  payoutKind?: VendorPayoutKind | null;

  /** The percentage of CTC in basis points: 833 = 8.33%. */
  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    minimum: 1,
    maximum: MAX_PAYOUT_BASIS_POINTS,
    example: 833,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the percentage with at most two decimals.' })
  @Min(1, { message: 'The percentage must be more than 0.' })
  @Max(MAX_PAYOUT_BASIS_POINTS, {
    message: 'The percentage can be at most 100.',
  })
  payoutBasisPoints?: number | null;

  /** The flat amount in integer paise. */
  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    minimum: 1,
    maximum: MAX_PAYOUT_PAISE,
    example: 500000,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the flat amount in whole paise.' })
  @Min(1, { message: 'The flat amount must be more than 0.' })
  @Max(MAX_PAYOUT_PAISE, { message: 'The flat amount is too large.' })
  payoutFlatPaise?: number | null;

  /** Days after the joining date that the payout falls due. */
  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    minimum: 0,
    maximum: MAX_PAYOUT_DAYS,
    example: 30,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the payout days as a whole number.' })
  @Min(0, { message: 'The payout days cannot be negative.' })
  @Max(MAX_PAYOUT_DAYS, {
    message: `The payout days can be at most ${MAX_PAYOUT_DAYS}.`,
  })
  payoutDays?: number | null;

  /** Replacement period (T-704): whole days after joining, 0 to 3650; `null` clears it. */
  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    minimum: 0,
    maximum: MAX_REPLACEMENT_DAYS,
    example: 90,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the replacement period in whole days.' })
  @Min(0, { message: 'The replacement period cannot be negative.' })
  @Max(MAX_REPLACEMENT_DAYS, {
    message: `The replacement period can be at most ${MAX_REPLACEMENT_DAYS} days.`,
  })
  replacementDays?: number | null;

  /** What the vendor sources best (T-876, D-213). Repeats are dropped; an empty list clears it. */
  @ApiPropertyOptional({
    enum: VENDOR_SPECIALTIES,
    isArray: true,
    example: ['BFSI', 'IT'],
  })
  @Transform(({ value }: { value: unknown }) =>
    Array.isArray(value) ? [...new Set(value as unknown[])] : value,
  )
  @unlessUndefined
  @IsArray({ message: 'Choose the specialties from the list.' })
  @IsIn(VENDOR_SPECIALTIES, {
    each: true,
    message: 'Choose BFSI, BPO, IT or Sales.',
  })
  specialties?: VendorSpecialty[];

  /**
   * Cities the vendor hires in (T-876, D-213), trimmed, without repeats (compared without case).
   * An empty list clears it.
   */
  @ApiPropertyOptional({
    type: [String],
    maxItems: MAX_VENDOR_PREFERRED_CITIES,
    example: ['Pune', 'Mumbai'],
  })
  @Transform(({ value }: { value: unknown }) =>
    Array.isArray(value) && value.every((v) => typeof v === 'string')
      ? cleanCityList(value as string[])
      : value,
  )
  @unlessUndefined
  @IsArray({ message: 'Enter the preferred cities as a list.' })
  @ArrayMaxSize(MAX_VENDOR_PREFERRED_CITIES, {
    message: `Add at most ${MAX_VENDOR_PREFERRED_CITIES} preferred cities.`,
  })
  @IsString({ each: true, message: 'Enter each city as text.' })
  @MaxLength(MAX_VENDOR_CITY_LENGTH, {
    each: true,
    message: `A city can be at most ${MAX_VENDOR_CITY_LENGTH} characters.`,
  })
  preferredCities?: string[];

  /** Candidates a month the vendor can source (T-876, D-213); `null` clears it. */
  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    minimum: 1,
    maximum: MAX_VENDOR_SOURCING_CAPACITY,
    example: 40,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the sourcing capacity as a whole number.' })
  @Min(1, { message: 'The sourcing capacity must be at least 1.' })
  @Max(MAX_VENDOR_SOURCING_CAPACITY, {
    message: `The sourcing capacity can be at most ${MAX_VENDOR_SOURCING_CAPACITY}.`,
  })
  sourcingCapacity?: number | null;

  /** Most jobs the vendor may have open submissions on at once (T-880, D-246); `null` = no limit. */
  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    minimum: 1,
    maximum: MAX_VENDOR_CAP,
    example: 5,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the active-job limit as a whole number.' })
  @Min(1, { message: 'The active-job limit must be at least 1.' })
  @Max(MAX_VENDOR_CAP, {
    message: `The active-job limit can be at most ${MAX_VENDOR_CAP}.`,
  })
  maxActiveJobs?: number | null;

  /** Most open submissions the vendor may hold on one job (T-880, D-246); `null` = no limit. */
  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    minimum: 1,
    maximum: MAX_VENDOR_CAP,
    example: 10,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the open-submission limit as a whole number.' })
  @Min(1, { message: 'The open-submission limit must be at least 1.' })
  @Max(MAX_VENDOR_CAP, {
    message: `The open-submission limit can be at most ${MAX_VENDOR_CAP}.`,
  })
  maxOpenPerJob?: number | null;

  @ApiPropertyOptional({ enum: VENDOR_EDIT_STATUSES })
  @unlessUndefined
  @IsIn(VENDOR_EDIT_STATUSES, {
    message: 'Choose active, on hold or inactive.',
  })
  status?: VendorEditStatus;

  /**
   * The staff member who manages the vendor: an active Manager or the Owner. The Owner may name
   * either, or leave it out to manage the vendor themselves; a Manager may leave it out (the
   * vendor is theirs) and may not name anyone else. Candidates the vendor submits belong to them.
   */
  @ApiPropertyOptional({ format: 'uuid' })
  @unlessUndefined
  @IsUUID('all', { message: 'Choose the manager for this vendor.' })
  ownerId?: string;

  /** Freelancer or staffing agency (T-846, D-294); default agency. Fixed after the vendor is added. */
  @ApiPropertyOptional({ enum: VENDOR_TYPES, default: 'AGENCY' })
  @unlessUndefined
  @IsIn(VENDOR_TYPES, { message: 'Choose freelancer or staffing agency.' })
  vendorType?: VendorType;

  /** A second mobile number, stored as 10 digits (T-1905); `null` clears it. */
  @ApiPropertyOptional({ type: String, nullable: true, example: '9876543211' })
  @Transform(toPhoneOrNull)
  @IsOptional()
  @IsString()
  @Matches(PHONE_PATTERN, { message: PHONE_MESSAGE })
  alternatePhone?: string | null;

  /** Registered address (T-1905); `null` clears it. */
  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(400, { message: 'The address must be 400 characters or fewer.' })
  registeredAddress?: string | null;

  /** Base state: the base city is `city` (T-1905). */
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    enum: INDIAN_STATE_NAMES,
  })
  @Transform(({ value }: { value: unknown }) =>
    value === '' ? null : toState({ value }),
  )
  @IsOptional()
  @IsIn(INDIAN_STATE_NAMES, { message: 'Choose a state from the list.' })
  baseState?: string | null;

  /** Base PIN code (T-1905), six digits. */
  @ApiPropertyOptional({ type: String, nullable: true, example: '411001' })
  @Transform(trimOrNull)
  @IsOptional()
  @Matches(PIN_PATTERN, { message: PIN_MESSAGE })
  basePin?: string | null;

  /** Cities and states the vendor works in (T-1905); replaces the list; an empty list clears it. */
  @ApiPropertyOptional({
    type: [VendorWorkingLocationDto],
    maxItems: VENDOR_MAX_WORKING_LOCATIONS,
  })
  @Transform(({ value }: { value: unknown }) => distinctLocations(value))
  @unlessUndefined
  @IsArray({ message: 'Enter the working locations as a list.' })
  @ArrayMaxSize(VENDOR_MAX_WORKING_LOCATIONS, {
    message: `Add at most ${VENDOR_MAX_WORKING_LOCATIONS} working locations.`,
  })
  @ValidateNested({ each: true })
  @Type(() => VendorWorkingLocationDto)
  workingLocations?: VendorWorkingLocationDto[];

  /**
   * Values of the agency's custom vendor fields (T-2423, D-22407), field id to value, checked against the live fields
   * with entity VENDOR. On an edit only the fields sent change; `null` (or empty text) clears one. An id that is not a
   * live field, or a value of the wrong type, is a 400 naming `customFields.<id>`.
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
