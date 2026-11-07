import { BRANCH_MAX, RECORD_SCOPES, type RecordScope } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsString, MaxLength, ValidateIf } from 'class-validator';
import { trimOrNull } from '../../common/text.js';

/**
 * `PATCH /employees/:id/record-access` (T-865, F-132, D-591). Both fields are always sent: `recordScope: null`
 * returns to the role's default, `branch: null` clears the branch.
 */
export class SetRecordAccessDto {
  @ApiProperty({ enum: RECORD_SCOPES, nullable: true })
  @ValidateIf((dto: SetRecordAccessDto) => dto.recordScope !== null)
  @IsIn(RECORD_SCOPES, {
    message: 'Choose own records, team, branch or the whole agency.',
  })
  recordScope: RecordScope | null;

  @ApiProperty({ type: String, nullable: true, example: 'Pune' })
  @Transform(trimOrNull)
  @ValidateIf((dto: SetRecordAccessDto) => dto.branch !== null)
  @IsString({ message: 'Enter the branch as text.' })
  @MaxLength(BRANCH_MAX, {
    message: `The branch can be at most ${BRANCH_MAX} characters.`,
  })
  branch: string | null;
}
