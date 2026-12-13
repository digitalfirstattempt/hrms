import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/**
 * `GET /submissions/client-tracker` (T-2465): one client's live submissions with their client form answers. `clientId`
 * is required (the columns are that client's fields); `requirementId` keeps one of its jobs; `q` matches the candidate's
 * name, the job title or the client's name. Newest put forward first.
 */
export class ClientTrackerQuery extends PaginationQuery {
  @ApiProperty({ format: 'uuid' })
  // One sentence for missing and malformed alike (T-2400).
  @IsUUID('all', { message: 'Choose a client.' })
  clientId: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid requirement.' })
  requirementId?: string;
}
