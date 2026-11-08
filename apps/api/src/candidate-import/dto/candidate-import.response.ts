import { type CandidateImportFieldKey } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export const IMPORT_FORMATS = ['CSV', 'XLSX'] as const;
export type ImportFormatName = (typeof IMPORT_FORMATS)[number];
export const IMPORT_REJECT_CODES = [
  'INVALID',
  'INVALID_PHONE',
  'PHONE_TAKEN',
  'EMAIL_TAKEN',
  'DUPLICATE_IN_FILE',
  'NOT_SUBMITTED',
  'FAILED',
] as const;

/** What the mapping step shows: the file's columns, a few rows and the mapping the API suggests. */
export class CandidateImportPreviewResponse {
  @ApiProperty({ enum: IMPORT_FORMATS })
  format: (typeof IMPORT_FORMATS)[number];

  /** The header row, one entry per column (an unnamed column is an empty string). */
  @ApiProperty({ type: [String] })
  headers: string[];

  /** The first rows, cell text per column, padded to the header length. */
  @ApiProperty({
    type: 'array',
    items: { type: 'array', items: { type: 'string' } },
  })
  sample: string[][];

  @ApiProperty({ example: 120 })
  rowCount: number;

  /** Candidate field key to header text. A field with no matching column is left out. */
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    example: { name: 'Full Name', phone: 'Mobile' },
  })
  suggestedMapping: Partial<Record<CandidateImportFieldKey, string>>;
}

/** A row of the file that was not imported, and why. */
export class CandidateImportRejected {
  /** The row of the file; the header is row 1. */
  @ApiProperty({ example: 4 })
  row: number;

  @ApiProperty({ example: 'Deepa' })
  name: string;

  /** The phone cell as it was written in the file. */
  @ApiProperty({ example: '98765 43210' })
  phone: string;

  /** One sentence that says what to fix. */
  @ApiProperty({
    example: 'A candidate with this phone number already exists.',
  })
  reason: string;

  @ApiProperty({ enum: IMPORT_REJECT_CODES })
  code: (typeof IMPORT_REJECT_CODES)[number];

  /** The row exactly as the file had it, one cell per header, so the error report can repeat it. */
  @ApiProperty({ type: [String] })
  cells: string[];
}

/** The outcome of an import (or a check, `validateOnly`): good rows are added, the rest are listed. */
export class CandidateImportResponse {
  @ApiProperty()
  validateOnly: boolean;

  @ApiProperty({
    format: 'uuid',
    description:
      'Names this run in the `import.completed` webhook event; a fresh value every call, not stored.',
  })
  runId: string;

  @ApiProperty({ example: 120 })
  total: number;

  /** Rows added as candidates you own. 0 for a check. */
  @ApiProperty({ example: 118 })
  imported: number;

  /** Rows that pass every check. For a check this is what an import would add. */
  @ApiProperty({ example: 118 })
  valid: number;

  /** Of the added rows, how many also got a consent record. */
  @ApiProperty({ example: 40 })
  consentRecorded: number;

  /** Of the added rows, how many were put forward for the chosen requirement (T-985). 0 when none was chosen. */
  @ApiProperty({ example: 118 })
  submitted: number;

  @ApiProperty({ type: [CandidateImportRejected] })
  rejected: CandidateImportRejected[];
}
