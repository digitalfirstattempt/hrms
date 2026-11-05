import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** `GET /integrations`: live ones by default; `archived=true` lists the archived ones. `q` matches the name. */
export class ListIntegrationsQuery extends PaginationQuery {
  @ApiPropertyOptional({
    description: 'List archived integrations instead of live ones.',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  archived?: boolean;
}
