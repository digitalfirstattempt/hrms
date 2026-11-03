import {
  CLIENT_APPROVAL_STATUSES,
  CLIENT_SERVICE_TYPES,
  CLIENT_STATUSES,
  type ClientApprovalStatus,
  type ClientServiceType,
  type ClientStatus,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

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

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid manager.' })
  managerId?: string;

  @ApiPropertyOptional({ enum: CLIENT_SORTS, default: 'name' })
  @IsOptional()
  @IsIn(CLIENT_SORTS, { message: 'Choose a valid sort order.' })
  sort: ClientSort = 'name';
}
