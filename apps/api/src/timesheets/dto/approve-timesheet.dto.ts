import { TIMESHEET_APPROVER_MAX, TIMESHEET_NOTE_MAX } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { trim, trimOrNull } from '../../common/text.js';

/** Records the client's approval. Evidence files are uploaded first; at least one is required. */
export class ApproveTimesheetDto {
  @ApiProperty({ example: 'Deepa', description: 'Who at the client approved.' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter who approved at the client.' })
  @MaxLength(TIMESHEET_APPROVER_MAX)
  approverName: string;

  /** `YYYY-MM-DD`: the day the client approved, not after today. */
  @ApiProperty({ type: String, format: 'date', example: '2026-12-02' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Enter the approval date as YYYY-MM-DD.',
  })
  @IsISO8601(
    { strict: true },
    { message: 'Enter a real approval date as YYYY-MM-DD.' },
  )
  approvedOn: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(TIMESHEET_NOTE_MAX)
  note?: string | null;
}
