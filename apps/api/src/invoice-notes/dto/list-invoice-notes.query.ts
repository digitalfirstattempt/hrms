import {
  INVOICE_NOTE_KINDS,
  INVOICE_NOTE_REASONS,
  type InvoiceNoteKind,
  type InvoiceNoteReason,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** `q` matches the client name, the invoice number or the note number. Newest first (T-858). */
export class ListInvoiceNotesQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: INVOICE_NOTE_KINDS })
  @IsOptional()
  @IsIn(INVOICE_NOTE_KINDS, { message: 'Choose a valid kind.' })
  kind?: InvoiceNoteKind;

  @ApiPropertyOptional({ enum: INVOICE_NOTE_REASONS })
  @IsOptional()
  @IsIn(INVOICE_NOTE_REASONS, { message: 'Choose a valid reason.' })
  reason?: InvoiceNoteReason;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid invoice.' })
  invoiceId?: string;
}
