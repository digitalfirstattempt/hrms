import { MAX_PAGE_SIZE } from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsOptional, IsUUID } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** `GET /reports/workload`: a page of recruiters, or only the ones asked for (T-2508, the dashboard card). */
export class WorkloadQuery extends PaginationQuery {
  @ApiPropertyOptional({
    type: 'array',
    items: { type: 'string', format: 'uuid' },
    maxItems: MAX_PAGE_SIZE,
    description:
      'Only these recruiters; the totals then cover them alone. People outside your scope are left out. Repeat the key.',
  })
  @IsOptional()
  // A repeated query key arrives as an array, a single one as a string.
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? [value] : value,
  )
  @IsArray({ message: 'Choose valid recruiters.' })
  @ArrayMaxSize(MAX_PAGE_SIZE, {
    message: `Choose at most ${MAX_PAGE_SIZE} recruiters.`,
  })
  @IsUUID('all', { each: true, message: 'Choose valid recruiters.' })
  userIds?: string[];
}
