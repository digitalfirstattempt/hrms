import { MONTH_PATTERN } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';

/**
 * `POST /payroll-disbursements/approve` (T-902, D-339): approves every payslip in force for the month that is not approved yet
 * and that the caller may approve. The approver comes from the session.
 */
export class ApprovePayslipsDto {
  @ApiProperty({ example: '2026-10', description: 'YYYY-MM.' })
  @Matches(MONTH_PATTERN, { message: 'Choose the month as YYYY-MM.' })
  month: string;
}
