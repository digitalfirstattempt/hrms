import { MONTH_PATTERN } from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsOptional,
  IsUUID,
  Matches,
} from 'class-validator';

/**
 * `POST /payroll-disbursements/approve` (T-902, D-339; T-1022, D-1121): approves the payslips in force that are not approved yet
 * and that the caller may approve: every one of `month`, or only `payslipIds`. Name one of the two. The approver comes from the session.
 */
export class ApprovePayslipsDto {
  @ApiPropertyOptional({
    example: '2026-10',
    description: 'YYYY-MM. Used when no payslip ids are given.',
  })
  @IsOptional()
  @Matches(MONTH_PATTERN, { message: 'Choose the month as YYYY-MM.' })
  month?: string;

  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    description: 'Approve only these payslips.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1, { message: 'Choose at least one payslip.' })
  @ArrayMaxSize(200, { message: 'Choose at most 200 payslips at a time.' })
  @IsUUID('4', { each: true })
  payslipIds?: string[];
}
