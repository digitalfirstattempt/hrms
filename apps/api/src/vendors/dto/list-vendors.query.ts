import {
  VENDOR_SPECIALTIES,
  VENDOR_STATUSES,
  VENDOR_VERIFICATION_STATUSES,
  type VendorSpecialty,
  type VendorStatus,
  type VendorVerificationStatus,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';
import { trimOrNull } from '../../common/text.js';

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

  /** Only vendors at this onboarding review stage (T-846, D-295); the performance page does not take it. */
  @ApiPropertyOptional({ enum: VENDOR_VERIFICATION_STATUSES })
  @IsOptional()
  @IsIn(VENDOR_VERIFICATION_STATUSES, {
    message: 'Choose a valid verification status.',
  })
  verification?: VendorVerificationStatus;

  /** Only vendors that list this specialty (T-876, D-213). */
  @ApiPropertyOptional({ enum: VENDOR_SPECIALTIES })
  @IsOptional()
  @IsIn(VENDOR_SPECIALTIES, { message: 'Choose a valid specialty.' })
  specialty?: VendorSpecialty;

  /** `true`: only vendors with a document due for re-verification or expired (T-885, D-249). */
  @ApiPropertyOptional({ type: Boolean })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean({ message: 'Review due must be true or false.' })
  reviewDue?: boolean;

  /** `true`: only vendors with a document request in Submitted, a file waiting for staff's review (T-1011, D-571). */
  @ApiPropertyOptional({ type: Boolean })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean({ message: 'Files waiting must be true or false.' })
  filesWaiting?: boolean;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid manager.' })
  ownerId?: string;

  /** Only vendors mapped to this recruiter (T-1917, D-2010); the performance page takes it too (T-2047, D-2112). */
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid recruiter.' })
  recruiterId?: string;

  /** `true`: only vendors mapped to no recruiter (T-2081, D-2271); the performance page takes it too. */
  @ApiPropertyOptional({ type: Boolean })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean({ message: 'Unmapped must be true or false.' })
  unmapped?: boolean;

  /** A live vendor custom field (`GET /custom-fields?entity=VENDOR`) to filter by; needs `customValue` (T-2427). */
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid field.' })
  customField?: string;

  /** The value that field must have: exact for choice, number, date and yes/no (`true` or `false`), contains for text. */
  @ApiPropertyOptional({ type: String, maxLength: 500 })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString({ message: 'Enter the value to filter by as text.' })
  @MaxLength(500, { message: 'Keep the value to 500 characters.' })
  customValue?: string | null;

  @ApiPropertyOptional({ enum: VENDOR_SORTS, default: 'name' })
  @IsOptional()
  @IsIn(VENDOR_SORTS, { message: 'Choose a valid sort order.' })
  sort: VendorSort = 'name';
}
