import { JOINING_EMPLOYEE_CODE_MAX } from '@fa/shared';
import { ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { trimOrNull } from '../../common/text.js';
import { CreateJoiningDto } from './create-joining.dto.js';

/** Longest final remark on a joining (T-2157); the DB CHECK `joinings_final_remark_check` says the same. */
export const FINAL_REMARK_MAX = 2000;

/** Longest EMP ID (T-2361), from `@fa/shared`; the DB CHECK `joinings_employee_code_check` says the same. */
export const EMPLOYEE_CODE_MAX = JOINING_EMPLOYEE_CODE_MAX;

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

  /**
   * The day a manager confirmed the joiner is working, `YYYY-MM-DD` (T-2061, D-2190): status Active. Only while the
   * candidate is at Joined; not before the joining date nor after today. Left out keeps it, `null` clears it.
   */
  @ApiPropertyOptional({ type: String, nullable: true, example: '2026-11-10' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Enter the active date as YYYY-MM-DD.',
  })
  @IsDateString({ strict: true }, { message: 'Enter a real active date.' })
  activeSince?: string | null;

  /** Corrects the day a dropped candidate dropped, `YYYY-MM-DD`, not after today (T-2061). Only while at Dropped. */
  @ApiPropertyOptional({ type: String, nullable: true, example: '2026-11-20' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Enter the drop date as YYYY-MM-DD.',
  })
  @IsDateString({ strict: true }, { message: 'Enter a real drop date.' })
  droppedOn?: string | null;

  /**
   * The onboarding person's final remark on the joining outcome (T-2157, Excel FLOW-036, D-22157b). Left out keeps it,
   * `null` or blank clears it. Who wrote it and when are kept with it.
   */
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: FINAL_REMARK_MAX,
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(FINAL_REMARK_MAX, {
    message: `Keep the final remark to ${FINAL_REMARK_MAX} characters.`,
  })
  finalRemark?: string | null;

  /**
   * The client's employee ID for the joined candidate, the EMP ID (T-2361). Left out keeps it, `null` or blank clears
   * it. Each change is kept in `joining_employee_code_changes` (Audit Center).
   */
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: EMPLOYEE_CODE_MAX,
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(EMPLOYEE_CODE_MAX, {
    message: `Keep the EMP ID to ${EMPLOYEE_CODE_MAX} characters.`,
  })
  employeeCode?: string | null;
}
