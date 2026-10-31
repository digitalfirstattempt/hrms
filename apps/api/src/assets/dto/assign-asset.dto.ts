import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsISO8601, IsOptional, IsUUID, Matches } from 'class-validator';
import { trim } from '../../common/text.js';

export class AssignAssetDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose an asset.' })
  assetId: string;

  /** Business date, `YYYY-MM-DD`. Left out means today (India). Not in the future. */
  @ApiPropertyOptional({ type: String, format: 'date', example: '2026-10-31' })
  @Transform(trim)
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Enter the date as YYYY-MM-DD.',
  })
  @IsISO8601({ strict: true }, { message: 'Enter a real date as YYYY-MM-DD.' })
  fromDate?: string;
}
