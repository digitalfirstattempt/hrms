import { WRITE_OFF_STATUSES, type WriteOffStatus } from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** `q` matches the client name or the invoice number. Newest first (T-862, D-206). */
export class ListWriteOffsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: WRITE_OFF_STATUSES })
  @IsOptional()
  @IsIn(WRITE_OFF_STATUSES, { message: 'Choose a valid status.' })
  status?: WriteOffStatus;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid invoice.' })
  invoiceId?: string;
}
