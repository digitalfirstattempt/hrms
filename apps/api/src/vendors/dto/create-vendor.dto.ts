import { VENDOR_STATUSES, type VendorStatus } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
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
  PHONE_MESSAGE,
  PHONE_PATTERN,
  toPhone,
} from '../../candidates/phone.js';
import { GSTIN_PATTERN } from '../../clients/dto/create-client.dto.js';
import { trim, trimOrNull } from '../../common/text.js';

/** Longest replacement period, in days (ten years); the database CHECK holds the same bound. */
export const MAX_REPLACEMENT_DAYS = 3650;

/** Optional, but `null` fails: for required columns that have a default or come from the session. */
const unlessUndefined = ValidateIf(
  (_: object, value: unknown) => value !== undefined,
);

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

  /** Free text, e.g. "8.33% of CTC, 30 days after joining". Payouts are not tracked yet. */
  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(200)
  payoutTerms?: string | null;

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

  @ApiPropertyOptional({ enum: VENDOR_STATUSES, default: 'ACTIVE' })
  @unlessUndefined
  @IsIn(VENDOR_STATUSES, { message: 'Choose active, on hold or inactive.' })
  status?: VendorStatus;

  /**
   * The staff member who manages the vendor: an active Manager or the Owner. The Owner may name
   * either, or leave it out to manage the vendor themselves; a Manager may leave it out (the
   * vendor is theirs) and may not name anyone else. Candidates the vendor submits belong to them.
   */
  @ApiPropertyOptional({ format: 'uuid' })
  @unlessUndefined
  @IsUUID('all', { message: 'Choose the manager for this vendor.' })
  ownerId?: string;
}
