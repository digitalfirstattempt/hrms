import {
  VENDOR_BROADCAST_DELIVERIES,
  VENDOR_BROADCAST_KINDS,
  type VendorBroadcastDelivery,
  type VendorBroadcastKind,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, IsUUID } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** `q` matches the job title as it was when sent. */
export class ListVendorBroadcastsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: VENDOR_BROADCAST_KINDS })
  @IsOptional()
  @IsIn(VENDOR_BROADCAST_KINDS, { message: 'Choose a valid kind.' })
  kind?: VendorBroadcastKind;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid job.' })
  requirementId?: string;
}

/** `delivery` narrows the recipients to those who have (`SEEN`) or have not (`SENT`) opened it. */
export class ListBroadcastRecipientsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: VENDOR_BROADCAST_DELIVERIES })
  @IsOptional()
  @IsIn(VENDOR_BROADCAST_DELIVERIES, { message: 'Choose sent or seen.' })
  delivery?: VendorBroadcastDelivery;
}

/** The vendor portal's list: `unread` keeps the ones not yet opened. */
export class ListPortalBroadcastsQuery extends PaginationQuery {
  @ApiPropertyOptional({ type: Boolean })
  @IsOptional()
  @Transform(({ value }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean({ message: 'Unread must be true or false.' })
  unread?: boolean;
}
