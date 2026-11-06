import { ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** `seatId` narrows the audit trail to one seat of the vendor. The trail has no search, so no `q`. */
export class ListVendorSeatEventsQuery extends OmitType(PaginationQuery, [
  'q',
] as const) {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'The seat id is not valid.' })
  seatId?: string;
}
