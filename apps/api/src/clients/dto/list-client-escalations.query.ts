import {
  CLIENT_ESCALATION_STATUSES,
  type ClientEscalationStatus,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

export class ListClientEscalationsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: CLIENT_ESCALATION_STATUSES })
  @IsOptional()
  @IsIn(CLIENT_ESCALATION_STATUSES, {
    message: 'Status must be OPEN or RESOLVED.',
  })
  status?: ClientEscalationStatus;
}
