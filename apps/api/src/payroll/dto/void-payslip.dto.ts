import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { trimOrNull } from '../../common/text.js';

/** `POST /payslips/:id/void` (T-507, D-029). The audit row keeps why, so the reason is required. */
export class VoidPayslipDto {
  @ApiProperty({ example: 'Salary was raised before the run.', maxLength: 500 })
  @Transform(trimOrNull)
  @IsString({ message: 'Give a reason for voiding.' })
  @IsNotEmpty({ message: 'Give a reason for voiding.' })
  @MaxLength(500)
  reason: string;
}
