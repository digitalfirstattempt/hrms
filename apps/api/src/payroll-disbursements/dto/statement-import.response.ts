import { ApiProperty } from '@nestjs/swagger';

export const STATEMENT_LINE_OUTCOMES = [
  'MATCHED',
  'RECORDED',
  'ALREADY_RECORDED',
  'ERROR',
] as const;
export type StatementLineOutcome = (typeof STATEMENT_LINE_OUTCOMES)[number];

/** One statement line and what became of it (T-1023, D-394). */
export class StatementLineResult {
  @ApiProperty({
    description: 'Line number in the file, the header being line 1.',
  })
  line: number;

  @ApiProperty()
  reference: string;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  paidOn: string | null;

  @ApiProperty({ type: Number, nullable: true, description: 'Integer paise.' })
  amountPaise: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'The payslip code number.',
  })
  payslipCode: number | null;

  @ApiProperty({ type: String, nullable: true })
  employee: string | null;

  @ApiProperty({
    enum: STATEMENT_LINE_OUTCOMES,
    description:
      'MATCHED (a dry run: would be recorded), RECORDED, ALREADY_RECORDED (this reference was recorded for the payslip before) or ERROR.',
  })
  outcome: StatementLineOutcome;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The sentence for an error or an already recorded line.',
  })
  message: string | null;
}

export class StatementImportResponse {
  @ApiProperty({ description: 'True when nothing was written.' })
  dryRun: boolean;

  @ApiProperty({ description: 'Lines that are (or would be) recorded.' })
  matchedCount: number;

  @ApiProperty({ description: 'Their total, integer paise.' })
  matchedPaise: number;

  @ApiProperty()
  alreadyRecordedCount: number;

  @ApiProperty()
  errorCount: number;

  @ApiProperty({ type: [StatementLineResult] })
  lines: StatementLineResult[];
}
