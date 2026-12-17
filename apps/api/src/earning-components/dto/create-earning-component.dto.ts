import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, Matches } from 'class-validator';
import { CreatePayComponentDto } from '../../common/pay-component/create-pay-component.dto.js';

/** `POST /earning-components` (T-750, D-083). Owner only. Rules across fields are checked by the service. */
export class CreateEarningComponentDto extends CreatePayComponentDto {
  /**
   * First day (YYYY-MM-DD) this version is in force. On create, left out = from the start (every payroll month).
   * On an edit, left out = the first day of next month; never before today, so a generated cycle keeps its rule.
   */
  @ApiPropertyOptional({ type: String, format: 'date', example: '2026-12-01' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Enter the effective date as YYYY-MM-DD.',
  })
  effectiveFrom?: string;
}
