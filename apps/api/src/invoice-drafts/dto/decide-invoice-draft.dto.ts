import { INVOICE_DRAFT_NOTE_MAX } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { trim, trimOrNull } from '../../common/text.js';

/** An approval; the note is optional. */
export class ApproveInvoiceDraftDto {
  @ApiPropertyOptional({
    type: String,
    maxLength: INVOICE_DRAFT_NOTE_MAX,
    nullable: true,
  })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(INVOICE_DRAFT_NOTE_MAX)
  note?: string | null;
}

/** A rejection; the reason is required. */
export class RejectInvoiceDraftDto {
  @ApiProperty({ maxLength: INVOICE_DRAFT_NOTE_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Say why this is rejected.' })
  @MaxLength(INVOICE_DRAFT_NOTE_MAX)
  note: string;
}
