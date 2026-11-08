import { ApiProperty } from '@nestjs/swagger';
import { STATEMENT_KINDS, type StatementKind } from '../bank-file.js';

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
    enum: STATEMENT_KINDS,
    description:
      'PAID is a payment; FAILED the bank refused it (a FAILED row with its reason); RETURNED the bank took a paid one back (it is reversed with the bank reason).',
  })
  kind: StatementKind;

  @ApiProperty({
    type: String,
    nullable: true,
    description: "The bank's reason for a FAILED or RETURNED line.",
  })
  reason: string | null;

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

  @ApiProperty({ description: 'The total of the PAID ones, integer paise.' })
  matchedPaise: number;

  @ApiProperty({ description: 'How many matched lines are FAILED rows.' })
  failedCount: number;

  @ApiProperty({
    description: 'How many matched lines reverse a paid payment.',
  })
  returnedCount: number;

  @ApiProperty()
  alreadyRecordedCount: number;

  @ApiProperty()
  errorCount: number;

  @ApiProperty({ type: [StatementLineResult] })
  lines: StatementLineResult[];
}
