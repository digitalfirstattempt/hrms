import {
  DEPOSIT_KINDS,
  DEPOSIT_STATUSES,
  type DepositKind,
  type DepositStatus,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** `q` matches the client name or the title. Newest first (T-907, D-312). */
export class ListDepositsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: DEPOSIT_STATUSES })
  @IsOptional()
  @IsIn(DEPOSIT_STATUSES, { message: 'Choose a valid status.' })
  status?: DepositStatus;

  @ApiPropertyOptional({ enum: DEPOSIT_KINDS })
  @IsOptional()
  @IsIn(DEPOSIT_KINDS, { message: 'Choose a valid kind.' })
  kind?: DepositKind;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid client.' })
  clientId?: string;
}
