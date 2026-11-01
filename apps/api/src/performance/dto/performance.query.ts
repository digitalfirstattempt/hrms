import { MONTH_PATTERN } from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID, Matches } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

const MONTH_MESSAGE = 'Enter the month as YYYY-MM.';

/** `GET /performance/me`: which month. Defaults to this month in India. */
export class MyPerformanceQuery {
  @ApiPropertyOptional({ type: String, example: '2026-10' })
  @IsOptional()
  @Matches(MONTH_PATTERN, { message: MONTH_MESSAGE })
  month?: string;
}

/** Who a leaderboard ranks. Team leads need the `performance.teamLeadTargets` setting (T-431, D-074). */
export const RANKED_ROLES = ['RECRUITER', 'TL'] as const;

/** How a leaderboard is ranked: by joinings (D-055) or by the monthly score (T-813, D-141). */
export const LEADERBOARD_SORTS = ['joinings', 'score'] as const;

/** `GET /performance/leaderboard`: one month, paged. `q` matches the person's name; ranks stay the whole group's. */
export class LeaderboardQuery extends PaginationQuery {
  @ApiPropertyOptional({ type: String, example: '2026-10' })
  @IsOptional()
  @Matches(MONTH_PATTERN, { message: MONTH_MESSAGE })
  month?: string;

  @ApiPropertyOptional({
    enum: RANKED_ROLES,
    default: 'RECRUITER',
    description:
      'TL ranks team leads separately; 403 unless the Owner turned that on.',
  })
  @IsOptional()
  @IsIn(RANKED_ROLES, { message: 'Choose recruiters or team leads.' })
  role?: (typeof RANKED_ROLES)[number];

  @ApiPropertyOptional({
    enum: LEADERBOARD_SORTS,
    default: 'joinings',
    description:
      'Joinings ranks by joinings then submissions; score ranks by the monthly score, then joinings, then submissions.',
  })
  @IsOptional()
  @IsIn(LEADERBOARD_SORTS, { message: 'Sort by joinings or score.' })
  sort?: (typeof LEADERBOARD_SORTS)[number];
}

/** `GET /performance/teams`: one month, paged. `q` matches the Team Lead's name. */
export class TeamsQuery extends PaginationQuery {
  @ApiPropertyOptional({ type: String, example: '2026-11' })
  @IsOptional()
  @Matches(MONTH_PATTERN, { message: MONTH_MESSAGE })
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
  @Matches(MONTH_PATTERN, { message: MONTH_MESSAGE })
  month?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid person.' })
  recipientId?: string;
}
