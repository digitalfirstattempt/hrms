import {
  MAX_INVOICE_PAISE,
  MAX_RECEIPT_ALLOCATIONS,
  PAYMENT_METHODS,
  type PaymentMethod,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { trim, trimOrNull } from '../../common/text.js';
import { AllocationItemDto } from './allocation-item.dto.js';

/**
 * `POST /receipts`: money a client paid (T-859, F-126, D-243). It can be allocated to invoices of the
 * same client now (`allocations`) or later (`POST /receipts/:id/allocate`). The recorder is the
 * session user, never the body.
 */
export class CreateReceiptDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a client.' })
  clientId: string;

  /** Cash received, integer paise: ₹450.50 is 45050. */
  @ApiProperty({ minimum: 1, maximum: MAX_INVOICE_PAISE, example: 4500000 })
  @IsInt({ message: 'Enter the amount in whole paise.' })
  @Min(1, { message: 'The amount must be more than zero.' })
  @Max(MAX_INVOICE_PAISE, { message: 'The amount is too large.' })
  amountPaise: number;

  /** Business date the money arrived, `YYYY-MM-DD`; not in the future. */
  @ApiProperty({ type: String, format: 'date', example: '2026-10-13' })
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

  /** Cheque number, UTR or another reference. */
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 100 })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  reference?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 1000 })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string | null;

  /** Allocate part or all of it now; leave out to allocate later. */
  @ApiPropertyOptional({
    type: [AllocationItemDto],
    maxItems: MAX_RECEIPT_ALLOCATIONS,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_RECEIPT_ALLOCATIONS, {
    message: `Allocate to at most ${MAX_RECEIPT_ALLOCATIONS} invoices at a time.`,
  })
  @ValidateNested({ each: true })
  @Type(() => AllocationItemDto)
  allocations?: AllocationItemDto[];
}
