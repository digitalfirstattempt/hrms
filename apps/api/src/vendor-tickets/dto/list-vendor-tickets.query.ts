import {
  VENDOR_TICKET_KINDS,
  VENDOR_TICKET_STATUSES,
  type VendorTicketKind,
  type VendorTicketStatus,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** The vendor portal's own list: its tickets, by status. `q` matches the subject (T-884, D-219). */
export class ListPortalVendorTicketsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: VENDOR_TICKET_STATUSES })
  @IsOptional()
  @IsIn(VENDOR_TICKET_STATUSES, { message: 'Choose a valid status.' })
  status?: VendorTicketStatus;
}

/** The staff list: also by kind and vendor. `q` matches the subject, the vendor's or the candidate's name. */
export class ListVendorTicketsQuery extends ListPortalVendorTicketsQuery {
  @ApiPropertyOptional({ enum: VENDOR_TICKET_KINDS })
  @IsOptional()
  @IsIn(VENDOR_TICKET_KINDS, { message: 'Choose submission or payout.' })
  kind?: VendorTicketKind;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid vendor.' })
  vendorId?: string;
}
