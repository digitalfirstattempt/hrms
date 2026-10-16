import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/**
 * `q` matches the candidate, the job or the client. Oldest first by joining date or selection day,
 * across both fee models (T-519, D-070), so what has waited longest is billed first.
 */
export class ListBillableJoiningsQuery extends PaginationQuery {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid client.' })
  clientId?: string;
}
