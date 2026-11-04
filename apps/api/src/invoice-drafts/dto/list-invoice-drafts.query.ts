import { INVOICE_DRAFT_STATUSES, type InvoiceDraftStatus } from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** `q` matches the client name or the draft code. Newest first (T-856, D-252). */
export class ListInvoiceDraftsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: INVOICE_DRAFT_STATUSES })
  @IsOptional()
  @IsIn(INVOICE_DRAFT_STATUSES, { message: 'Choose a valid status.' })
  status?: InvoiceDraftStatus;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid client.' })
  clientId?: string;
}
