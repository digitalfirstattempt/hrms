import { MONTH_PATTERN } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsOptional,
  IsUUID,
  Matches,
  Min,
  ValidateNested,
} from 'class-validator';

/** The count and net pay the approver saw and confirmed (D-22508b). */
export class ExpectedApproval {
  @ApiProperty()
  @IsInt({ message: 'Send the number of payslips as a whole number.' })
  @Min(0, { message: 'The number of payslips cannot be negative.' })
  count: number;

  @ApiProperty({ description: 'Integer paise.' })
  @IsInt({ message: 'Send the amount as whole paise.' })
  @Min(0, { message: 'The amount cannot be negative.' })
  netPaise: number;
}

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

  @ApiPropertyOptional({
    type: ExpectedApproval,
    description:
      'What the approver confirmed. 409 and nothing approved when the payslips waiting are no longer these.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => ExpectedApproval)
  expected?: ExpectedApproval;
}
