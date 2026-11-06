import { ApiProperty } from '@nestjs/swagger';

/** A payslip the bank file leaves out, and why. */
export class BankFileSkipped {
  @ApiProperty({ description: 'The payslip code number, shown as PAY-0001.' })
  code: number;

  @ApiProperty()
  employee: string;
}

/** `GET /payroll-disbursements/bank-file/preview` (T-1023, D-393): what the month's bank file would hold. Reveals nothing. */
export class BankFilePreviewResponse {
  @ApiProperty({ example: '2026-10' })
  month: string;

  @ApiProperty({ description: 'Payslips in the file.' })
  count: number;

  @ApiProperty({ description: 'Their balances owed, integer paise.' })
  totalPaise: number;

  @ApiProperty({
    description:
      'Approved payslips with a balance but no account number or IFSC on file.',
    type: [BankFileSkipped],
  })
  missingBankDetails: BankFileSkipped[];

  @ApiProperty({
    description:
      'Payslips with a balance that are not approved for payment yet.',
  })
  notApprovedCount: number;
}
