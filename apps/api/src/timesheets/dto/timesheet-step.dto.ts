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
