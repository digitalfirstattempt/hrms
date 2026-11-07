import {
  AGENCY_BILLING_ADDRESS_MAX,
  AGENCY_BILLING_NAME_MAX,
  MAX_INVOICE_PAISE,
  PAYMENT_METHODS,
  PLATFORM_INVOICE_STATUSES,
  PLATFORM_NOTE_MAX,
  PLATFORM_PAYMENT_REFERENCE_MAX,
  isGstinChecksumValid,
  type PaymentMethod,
  type PlatformInvoiceStatus,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  Validate,
  ValidatorConstraint,
  type ValidatorConstraintInterface,
} from 'class-validator';
import { GSTIN_PATTERN } from '../../clients/dto/create-client.dto.js';
import { PaginationQuery } from '../../common/pagination.query.js';
import { trim, trimOrNull } from '../../common/text.js';

@ValidatorConstraint({ name: 'gstinChecksum' })
class GstinChecksum implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return typeof value !== 'string' || isGstinChecksumValid(value);
  }

  defaultMessage(): string {
    return 'This GSTIN does not pass the check: one of its characters is mistyped. Compare it with the GST certificate.';
  }
}

/** Invoices: the agency's own list, or the platform's (`agencyId`). `q` matches the number, or the agency name for the platform. */
export class ListPlatformInvoicesQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: PLATFORM_INVOICE_STATUSES })
  @IsOptional()
  @IsIn(PLATFORM_INVOICE_STATUSES, { message: 'Choose a valid status.' })
  status?: PlatformInvoiceStatus;
}

export class ListPlatformInvoicesForPlatformQuery extends ListPlatformInvoicesQuery {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid agency.' })
  agencyId?: string;
}

/** Payments and transactions of the platform, optionally of one agency. */
export class ListPlatformBillingByAgencyQuery extends PaginationQuery {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid agency.' })
  agencyId?: string;
}

/** `POST /platform/billing/invoices`: bill the agency's current subscription period. The period is the subscription's. */
export class IssuePlatformInvoiceDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose an agency.' })
  agencyId: string;
}

export class VoidPlatformInvoiceDto {
  @ApiProperty({ maxLength: PLATFORM_NOTE_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Give the reason for voiding this invoice.' })
  @MaxLength(PLATFORM_NOTE_MAX)
  reason: string;
}

/** `POST /platform/billing/invoices/:id/payments`: money the agency paid, recorded by the operator. */
export class RecordPlatformPaymentDto {
  @ApiProperty({ minimum: 1, maximum: MAX_INVOICE_PAISE, example: 1180000 })
  @IsInt({ message: 'Enter the amount in whole paise.' })
  @Min(1, { message: 'The amount must be more than zero.' })
  @Max(MAX_INVOICE_PAISE, { message: 'The amount is too large.' })
  amountPaise: number;

  @ApiProperty({ type: String, format: 'date', example: '2026-11-11' })
  @Transform(trim)
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Enter the date received as YYYY-MM-DD.',
  })
  @IsISO8601(
    { strict: true },
    { message: 'Enter a real date received as YYYY-MM-DD.' },
  )
  receivedOn: string;

  @ApiProperty({ enum: PAYMENT_METHODS })
  @IsIn(PAYMENT_METHODS, { message: 'Choose how it was paid.' })
  method: PaymentMethod;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: PLATFORM_PAYMENT_REFERENCE_MAX,
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(PLATFORM_PAYMENT_REFERENCE_MAX)
  reference?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: PLATFORM_NOTE_MAX,
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(PLATFORM_NOTE_MAX)
  notes?: string | null;
}

export class ReversePlatformPaymentDto {
  @ApiProperty({ maxLength: PLATFORM_NOTE_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Give the reason for reversing this payment.' })
  @MaxLength(PLATFORM_NOTE_MAX)
  reason: string;
}

/** `PUT /subscription-billing/details`: who the platform bills. A field left out stays; null or empty clears it. */
export class UpdateBillingDetailsDto {
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: AGENCY_BILLING_NAME_MAX,
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(AGENCY_BILLING_NAME_MAX)
  name?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '29AABCU9603R1ZX',
  })
  @Transform(({ value }: { value: unknown }) => {
    const text = trimOrNull({ value });
    return typeof text === 'string' ? text.toUpperCase() : text;
  })
  @IsOptional()
  @IsString()
  @Matches(GSTIN_PATTERN, {
    message: 'Enter a valid 15-character GSTIN, such as 27AAPFU0939F1ZV.',
  })
  @Validate(GstinChecksum)
  gstin?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: AGENCY_BILLING_ADDRESS_MAX,
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(AGENCY_BILLING_ADDRESS_MAX)
  address?: string | null;
}

/** `PUT /platform/billing/seller`: the platform's own seller details on subscription invoices (T-1584, D-816). Replaces the profile. */
export class UpdateSellerProfileDto {
  @ApiProperty({ maxLength: AGENCY_BILLING_NAME_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter the seller legal name.' })
  @MaxLength(AGENCY_BILLING_NAME_MAX)
  legalName: string;

  @ApiProperty({ example: '27AAPFU0939F1ZV' })
  @Transform(({ value }: { value: unknown }) => {
    const text = trim({ value });
    return typeof text === 'string' ? text.toUpperCase() : text;
  })
  @IsString()
  @Matches(GSTIN_PATTERN, {
    message: 'Enter a valid 15-character GSTIN, such as 27AAPFU0939F1ZV.',
  })
  @Validate(GstinChecksum)
  gstin: string;

  @ApiProperty({ maxLength: AGENCY_BILLING_ADDRESS_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter the seller address.' })
  @MaxLength(AGENCY_BILLING_ADDRESS_MAX)
  address: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 20 })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(20)
  sacCode?: string | null;
}
