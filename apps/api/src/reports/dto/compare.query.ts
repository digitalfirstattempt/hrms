import {
  MONTH_PATTERN,
  RECRUITER_COMPARE_MAX,
  RECRUITER_COMPARE_MIN,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsOptional,
  IsUUID,
  Matches,
} from 'class-validator';

/** A repeated query key arrives as an array, a single one as a string: both become a list. */
function toList({ value }: { value: unknown }): unknown {
  if (typeof value === 'string') return [value];
  return value;
}

/**
 * `GET /reports/compare` (T-772, D-046): which recruiters to put side by side and for which month.
 * The ids are only asked for: the service finds each one inside the caller's data scope (404 for
 * one it may not see), so a client cannot name its way past the scope.
 */
export class CompareRecruitersQuery {
  @ApiProperty({
    type: 'array',
    items: { type: 'string', format: 'uuid' },
    minItems: RECRUITER_COMPARE_MIN,
    maxItems: RECRUITER_COMPARE_MAX,
    description: 'The recruiters to compare, in column order. Repeat the key.',
  })
  @Transform(toList)
  @IsArray({ message: 'Choose the recruiters to compare.' })
  @ArrayMinSize(RECRUITER_COMPARE_MIN, {
    message: `Choose at least ${RECRUITER_COMPARE_MIN} recruiters to compare.`,
  })
  @ArrayMaxSize(RECRUITER_COMPARE_MAX, {
    message: `Choose at most ${RECRUITER_COMPARE_MAX} recruiters to compare.`,
  })
  @ArrayUnique({ message: 'Choose each recruiter only once.' })
  @IsUUID('all', { each: true, message: 'Choose valid recruiters.' })
  userIds: string[];

  @ApiPropertyOptional({
    type: String,
    example: '2026-10',
    description: 'The month to compare. Defaults to this month in India.',
  })
  @IsOptional()
  @Matches(MONTH_PATTERN, { message: 'Enter the month as YYYY-MM.' })
  month?: string;
}
