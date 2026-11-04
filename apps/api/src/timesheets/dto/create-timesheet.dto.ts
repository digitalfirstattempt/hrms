import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsUUID, Matches } from 'class-validator';
import { trim } from '../../common/text.js';

export const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
export const MONTH_MESSAGE = 'Enter the month as YYYY-MM.';

export class CreateTimesheetDto {
  @ApiProperty({ format: 'uuid', description: 'The deployment to record.' })
  @IsUUID('all', { message: 'Choose a deployment.' })
  deploymentId: string;

  @ApiProperty({ example: '2026-11', description: 'Calendar month, YYYY-MM.' })
  @Transform(trim)
  @Matches(MONTH_PATTERN, { message: MONTH_MESSAGE })
  month: string;
}
