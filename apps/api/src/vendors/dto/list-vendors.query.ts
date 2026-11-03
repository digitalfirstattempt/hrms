import {
  VENDOR_SPECIALTIES,
  VENDOR_STATUSES,
  type VendorSpecialty,
  type VendorStatus,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** Allowed `sort` values. A leading `-` sorts descending. */
export const VENDOR_SORTS = [
  'name',
  '-name',
  'code',
  '-code',
  'createdAt',
  '-createdAt',
] as const;
export type VendorSort = (typeof VENDOR_SORTS)[number];

/**
 * `q` matches the agency name, city, contact name, contact email, GSTIN or contact phone (by its
 * digits, at least 3), or the code (`VEN-0001`, `0001` or `1`). Archived vendors are left out.
 */
export class ListVendorsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: VENDOR_STATUSES })
  @IsOptional()
  @IsIn(VENDOR_STATUSES, { message: 'Choose a valid status.' })
  status?: VendorStatus;

  /** Only vendors that list this specialty (T-876, D-213). */
  @ApiPropertyOptional({ enum: VENDOR_SPECIALTIES })
  @IsOptional()
  @IsIn(VENDOR_SPECIALTIES, { message: 'Choose a valid specialty.' })
  specialty?: VendorSpecialty;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid manager.' })
  ownerId?: string;

  @ApiPropertyOptional({ enum: VENDOR_SORTS, default: 'name' })
  @IsOptional()
  @IsIn(VENDOR_SORTS, { message: 'Choose a valid sort order.' })
  sort: VendorSort = 'name';
}
