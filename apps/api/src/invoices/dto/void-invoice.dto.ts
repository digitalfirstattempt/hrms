import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { trimOrNull } from '../../common/text.js';

/** `POST /invoices/:id/void` (T-501, D-038). The audit row keeps why, so the reason is required. */
export class VoidInvoiceDto {
  @ApiProperty({ example: 'Billed at the wrong fee.', maxLength: 500 })
  @Transform(trimOrNull)
  @IsString({ message: 'Give a reason for voiding.' })
  @IsNotEmpty({ message: 'Give a reason for voiding.' })
  @MaxLength(500)
  reason: string;
}
