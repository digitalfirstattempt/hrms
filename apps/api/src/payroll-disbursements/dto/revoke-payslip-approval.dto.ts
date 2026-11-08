import { MAX_DISBURSEMENT_REASON } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsNotEmpty,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { trimOrNull } from '../../common/text.js';

/** `POST /payroll-disbursements/revoke-approval` (T-1022, D-1121): takes back approval for payment before any money moved. */
export class RevokePayslipApprovalDto {
  @ApiProperty({ type: [String], format: 'uuid' })
  @IsArray()
  @ArrayMinSize(1, { message: 'Choose at least one payslip.' })
  @ArrayMaxSize(200, { message: 'Choose at most 200 payslips at a time.' })
  @IsUUID('4', { each: true })
  payslipIds: string[];

  @ApiProperty({
    example: 'Wrong deductions; run it again.',
    maxLength: MAX_DISBURSEMENT_REASON,
  })
  @Transform(trimOrNull)
  @IsString({ message: 'Give a reason for revoking the approval.' })
  @IsNotEmpty({ message: 'Give a reason for revoking the approval.' })
  @MaxLength(MAX_DISBURSEMENT_REASON)
  reason: string;
}
