import { PERFORMANCE_MONTH_PATTERN } from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID, Matches } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

const MONTH_MESSAGE = 'Enter the month as YYYY-MM.';

/** `GET /performance/me`: which month. Defaults to this month in India. */
export class MyPerformanceQuery {
  @ApiPropertyOptional({ type: String, example: '2026-10' })
  @IsOptional()
  @Matches(PERFORMANCE_MONTH_PATTERN, { message: MONTH_MESSAGE })
  month?: string;
}

/** `GET /performance/leaderboard`: one month, paged. `q` matches the recruiter's name; ranks stay the whole group's. */
export class LeaderboardQuery extends PaginationQuery {
  @ApiPropertyOptional({ type: String, example: '2026-10' })
  @IsOptional()
  @Matches(PERFORMANCE_MONTH_PATTERN, { message: MONTH_MESSAGE })
  month?: string;
}

/** `GET /performance/rewards`: `q` matches the title or the recipient's name. */
export class ListRewardsQuery extends PaginationQuery {
  @ApiPropertyOptional({
    type: String,
    example: '2026-10',
    description: 'Only rewards for this month.',
  })
  @IsOptional()
  @Matches(PERFORMANCE_MONTH_PATTERN, { message: MONTH_MESSAGE })
  month?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid person.' })
  recipientId?: string;
}
