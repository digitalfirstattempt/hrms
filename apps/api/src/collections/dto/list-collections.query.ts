import { COLLECTION_FOCUSES, type CollectionFocus } from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** `q` matches the client name or the invoice number. Longest overdue first (T-861, D-179). */
export class ListCollectionsQuery extends PaginationQuery {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid client.' })
  clientId?: string;

  @ApiPropertyOptional({ enum: COLLECTION_FOCUSES })
  @IsOptional()
  @IsIn(COLLECTION_FOCUSES, { message: 'Choose a valid follow-up filter.' })
  focus?: CollectionFocus;
}
