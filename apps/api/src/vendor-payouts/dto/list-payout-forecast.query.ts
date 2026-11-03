import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/**
 * Filters of `GET /vendor-payouts/forecast` (T-891, F-158, D-216). The inherited `q` matches the
 * candidate's or the agency's name. Earliest expected due day first.
 */
export class ListPayoutForecastQuery extends PaginationQuery {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid vendor.' })
  vendorId?: string;
}
