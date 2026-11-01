import { MATURITY_STATUSES, type MaturityStatus } from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** `q` matches the candidate, the job or the client. Soonest maturity first (T-802, D-137). */
export class ListBillingDueQuery extends PaginationQuery {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid client.' })
  clientId?: string;

  @ApiPropertyOptional({ enum: MATURITY_STATUSES })
  @IsOptional()
  @IsIn(MATURITY_STATUSES, { message: 'Choose due or upcoming.' })
  status?: MaturityStatus;
}
