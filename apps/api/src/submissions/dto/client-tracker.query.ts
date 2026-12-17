import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/**
 * `GET /submissions/client-tracker` (T-2465, T-2492): the caller's live submissions with their client form answers.
 * No `clientId` means every client in the caller's scope (no answer columns: those are one client's fields); a
 * `clientId` keeps that client's rows and adds its fields. `requirementId` keeps one job (alone or with its client);
 * `q` matches the candidate's name, the job title or the client's name. Newest put forward first.
 */
export class ClientTrackerQuery extends PaginationQuery {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid client.' })
  clientId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid requirement.' })
  requirementId?: string;
}
