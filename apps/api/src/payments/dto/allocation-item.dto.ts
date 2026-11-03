import { MAX_INVOICE_PAISE } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

/**
 * One allocation of a receipt (T-859, D-243): cash from the receipt, and optionally TDS the client
 * withheld, both settling one invoice. Cash and TDS together may not pass what the invoice still owes.
 */
export class AllocationItemDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose an invoice.' })
  invoiceId: string;

  /** Cash taken from the receipt, integer paise. */
  @ApiProperty({ minimum: 1, maximum: MAX_INVOICE_PAISE, example: 4500000 })
  @IsInt({ message: 'Enter the amount in whole paise.' })
  @Min(1, { message: 'The amount must be more than zero.' })
  @Max(MAX_INVOICE_PAISE, { message: 'The amount is too large.' })
  amountPaise: number;

  /** TDS withheld on this invoice, integer paise. Leave out for none. */
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 0,
    maximum: MAX_INVOICE_PAISE,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the TDS in whole paise.' })
  @Min(0, { message: 'The TDS cannot be negative.' })
  @Max(MAX_INVOICE_PAISE, { message: 'The TDS is too large.' })
  tdsPaise?: number | null;
}
