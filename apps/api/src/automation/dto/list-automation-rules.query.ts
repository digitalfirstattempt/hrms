import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** `GET /automation-rules`: live ones by default; `archived=true` lists the archived ones. */
export class ListAutomationRulesQuery extends PaginationQuery {
  @ApiPropertyOptional({
    description: 'List archived rules instead of live ones.',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  archived?: boolean;
}
