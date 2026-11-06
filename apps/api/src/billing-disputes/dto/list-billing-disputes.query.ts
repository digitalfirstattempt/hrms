import {
  BILLING_DISPUTE_KINDS,
  BILLING_DISPUTE_STATUSES,
  type BillingDisputeKind,
  type BillingDisputeStatus,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** `q` matches the client name, the invoice number or the description. Newest first (T-909). */
export class ListBillingDisputesQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: BILLING_DISPUTE_STATUSES })
  @IsOptional()
  @IsIn(BILLING_DISPUTE_STATUSES, { message: 'Choose a valid status.' })
  status?: BillingDisputeStatus;

  @ApiPropertyOptional({ enum: BILLING_DISPUTE_KINDS })
  @IsOptional()
  @IsIn(BILLING_DISPUTE_KINDS, { message: 'Choose a valid kind.' })
  kind?: BillingDisputeKind;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid invoice.' })
  invoiceId?: string;
}
