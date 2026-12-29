import { ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import { IsIn, IsISO8601, IsOptional, Matches } from 'class-validator';
import { NotAfter } from '../../common/not-after.js';
import { ListVendorsQuery, VENDOR_SORTS } from './list-vendors.query.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Allowed `sort` values of the performance page: the vendor list's, plus three of the numbers on
 * the page (T-707). A leading `-` sorts descending.
 */
export const VENDOR_PERFORMANCE_SORTS = [
  ...VENDOR_SORTS,
  'supplied',
  '-supplied',
  'placed',
  '-placed',
  'successPercent',
  '-successPercent',
] as const;
export type VendorPerformanceSort = (typeof VENDOR_PERFORMANCE_SORTS)[number];

/**
 * The vendor list's filters (`ListVendorsQuery`) with the performance sorts, and an optional
 * supply window (T-707, D-071): `from` and `to` are India business days, both inclusive, on the day
 * a candidate was supplied (`candidates.createdAt`). Either may be left out.
 */
export class VendorPerformanceQuery extends OmitType(ListVendorsQuery, [
  'sort',
  // The list's own filter (T-2427): the performance page has no custom fields, so it refuses them rather than ignore them.
  'customField',
  'customValue',
] as const) {
  @ApiPropertyOptional({ enum: VENDOR_PERFORMANCE_SORTS, default: 'name' })
  @IsOptional()
  @IsIn(VENDOR_PERFORMANCE_SORTS, { message: 'Choose a valid sort order.' })
  sort: VendorPerformanceSort = 'name';

  @ApiPropertyOptional({ type: String, format: 'date' })
  @IsOptional()
  @Matches(DATE, { message: 'Enter the from date as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real from date.' })
  @NotAfter('to', 'The from date must be on or before the to date.')
  from?: string;

  @ApiPropertyOptional({ type: String, format: 'date' })
  @IsOptional()
  @Matches(DATE, { message: 'Enter the to date as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real to date.' })
  to?: string;
}
