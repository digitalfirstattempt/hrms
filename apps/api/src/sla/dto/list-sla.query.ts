import {
  SLA_CLOCKS,
  SLA_STATES,
  type SlaClock,
  type SlaState,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** One clock per list, oldest start first for feedback and by last update for the others (D-200); `q` matches candidate, job or client (T-889, D-200). */
export class ListSlaQuery extends PaginationQuery {
  @ApiProperty({ enum: SLA_CLOCKS })
  @IsIn(SLA_CLOCKS, { message: 'Choose a valid SLA clock.' })
  clock: SlaClock;

  @ApiPropertyOptional({ enum: SLA_STATES })
  @IsOptional()
  @IsIn(SLA_STATES, { message: 'Choose a valid SLA state.' })
  state?: SlaState;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid client.' })
  clientId?: string;
}
