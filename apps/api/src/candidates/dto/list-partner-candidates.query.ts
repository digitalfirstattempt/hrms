import {
  APPLICATION_CALL_STATUS_FILTERS,
  type ApplicationCallStatusFilter,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** `GET /partner-candidates` (T-2543): vendor candidates on no job yet. */
export class ListPartnerCandidatesQuery extends PaginationQuery {
  @ApiPropertyOptional({
    enum: APPLICATION_CALL_STATUS_FILTERS,
    description:
      'Only candidates whose latest call status is this one; `none` keeps the ones nobody has called yet, without the ones marked do not contact.',
  })
  @IsOptional()
  @IsIn(APPLICATION_CALL_STATUS_FILTERS, {
    message: 'Choose a call status to filter by.',
  })
  callStatus?: ApplicationCallStatusFilter;
}
