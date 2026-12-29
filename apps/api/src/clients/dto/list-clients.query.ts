import {
  CLIENT_APPROVAL_STATUSES,
  CLIENT_FEE_REVISION_FILTERS,
  CLIENT_SERVICE_TYPES,
  CLIENT_STATUSES,
  type ClientApprovalStatus,
  type ClientFeeRevisionFilter,
  type ClientServiceType,
  type ClientStatus,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';
import { trimOrNull } from '../../common/text.js';

/** Allowed `sort` values. A leading `-` sorts descending. */
export const CLIENT_SORTS = [
  'name',
  '-name',
  'code',
  '-code',
  'createdAt',
  '-createdAt',
] as const;
export type ClientSort = (typeof CLIENT_SORTS)[number];

/**
 * `q` matches name, industry, city or GSTIN, or the code (`CLI-0001`, `0001` or `1`).
 * Archived clients are left out.
 */
export class ListClientsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: CLIENT_STATUSES })
  @IsOptional()
  @IsIn(CLIENT_STATUSES, { message: 'Choose a valid status.' })
  status?: ClientStatus;

  @ApiPropertyOptional({ enum: CLIENT_APPROVAL_STATUSES })
  @IsOptional()
  @IsIn(CLIENT_APPROVAL_STATUSES, {
    message: 'Choose a valid approval status.',
  })
  approvalStatus?: ClientApprovalStatus;

  @ApiPropertyOptional({ enum: CLIENT_SERVICE_TYPES })
  @IsOptional()
  @IsIn(CLIENT_SERVICE_TYPES, { message: 'Choose a valid service type.' })
  serviceType?: ClientServiceType;

  @ApiPropertyOptional({
    enum: CLIENT_FEE_REVISION_FILTERS,
    description:
      "PENDING: clients with a pending fee revision waiting for a decision (excluding the caller's own request unless Owner).",
  })
  @IsOptional()
  @IsIn(CLIENT_FEE_REVISION_FILTERS, {
    message: 'Choose a valid fee revision filter.',
  })
  feeRevision?: ClientFeeRevisionFilter;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid manager.' })
  managerId?: string;

  /** A live client custom field (`GET /custom-fields?entity=CLIENT`) to filter by; needs `customValue` (T-2421a). */
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid field.' })
  customField?: string;

  /** The value that field must have: exact for choice, number, date and yes/no (`true` or `false`), contains for text. */
  @ApiPropertyOptional({ type: String, maxLength: 500 })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(500)
  customValue?: string | null;

  @ApiPropertyOptional({ enum: CLIENT_SORTS, default: 'name' })
  @IsOptional()
  @IsIn(CLIENT_SORTS, { message: 'Choose a valid sort order.' })
  sort: ClientSort = 'name';
}
