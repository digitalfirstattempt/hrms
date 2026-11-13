import { ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import { IsDateString, IsOptional, Matches } from 'class-validator';
import { CreateJoiningDto } from './create-joining.dto.js';

/**
 * `PATCH /joinings/:id`: the new joining date (a re-done date) and an optional reason. Both
 * are kept in the change log. The candidate cannot change. `lastWorkingDay` (T-1649) is the
 * last day at the old employer: a left-out field keeps it, `null` clears it.
 */
export class UpdateJoiningDto extends OmitType(CreateJoiningDto, [
  'submissionId',
] as const) {
  /** `YYYY-MM-DD`, not after the joining date. */
  @ApiPropertyOptional({ type: String, nullable: true, example: '2026-10-31' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Enter the last working day as YYYY-MM-DD.',
  })
  @IsDateString({ strict: true }, { message: 'Enter a real last working day.' })
  lastWorkingDay?: string | null;
}
