import { MONTH_PATTERN } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { IsUUID, Matches } from 'class-validator';

/** `GET /employer-contribution-components/preview` (T-900, D-357). */
export class PreviewEmployerCostQuery {
  @ApiProperty({ format: 'uuid', description: 'The person.' })
  @IsUUID('all', { message: 'Choose a valid person.' })
  userId: string;

  @ApiProperty({ example: '2026-10', description: 'YYYY-MM.' })
  @Matches(MONTH_PATTERN, { message: 'Enter the month as YYYY-MM.' })
  month: string;
}
