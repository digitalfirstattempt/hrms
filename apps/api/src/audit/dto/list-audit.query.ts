import { AUDIT_AREAS, type AuditArea } from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID, Matches } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * `GET /audit-events` (T-873, D-189, D-190). `from` and `to` are India days, both inclusive; the
 * service defaults them and refuses a window over `AUDIT_MAX_DAYS`. `q` searches the action, subject and detail text.
 */
export class ListAuditQuery extends PaginationQuery {
  @ApiPropertyOptional({
    enum: AUDIT_AREAS,
    description: 'One area. Left out: every area except ACCESS (sign-ins).',
  })
  @IsOptional()
  @IsIn(AUDIT_AREAS, { message: 'Choose a valid area.' })
  area?: AuditArea;

  @ApiPropertyOptional({ format: 'uuid', description: 'Who did it.' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid person.' })
  actorId?: string;

  @ApiPropertyOptional({ type: String, format: 'date' })
  @IsOptional()
  @Matches(DAY, { message: 'Enter the from date as YYYY-MM-DD.' })
  from?: string;

  @ApiPropertyOptional({ type: String, format: 'date' })
  @IsOptional()
  @Matches(DAY, { message: 'Enter the to date as YYYY-MM-DD.' })
  to?: string;
}
