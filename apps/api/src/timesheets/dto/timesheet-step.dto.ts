import { TIMESHEET_NOTE_MAX } from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { trim, trimOrNull } from '../../common/text.js';

/** Verify: an optional note. */
export class VerifyTimesheetDto {
  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(TIMESHEET_NOTE_MAX)
  note?: string | null;
}

/** Reopen: the reason is required, and goes to the audit trail. */
export class ReopenTimesheetDto {
  @ApiPropertyOptional({ description: 'Why the timesheet is reopened.' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Say why you are reopening it.' })
  @MaxLength(TIMESHEET_NOTE_MAX)
  note: string;
}

/** Reverse an approval: the reason is required, and goes to the audit trail (T-981, D-1130). */
export class ReverseTimesheetApprovalDto {
  @ApiPropertyOptional({
    description: 'Why the client approval is being reversed.',
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Say why you are reversing the approval.' })
  @MaxLength(TIMESHEET_NOTE_MAX)
  note: string;
}
