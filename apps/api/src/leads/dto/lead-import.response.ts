import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export const LEAD_IMPORT_REJECT_CODES = [
  'INVALID_PHONE',
  'PHONE_TAKEN',
] as const;
export type LeadImportRejectCode = (typeof LEAD_IMPORT_REJECT_CODES)[number];

/** A row of the file that was not imported, and why. */
export class LeadImportRejected {
  /** The line of the file where the row starts; the header is line 1. */
  @ApiProperty({ example: 4 })
  row: number;

  @ApiProperty({ example: 'Deepa' })
  name: string;

  /** The phone cell as it was written in the file. */
  @ApiProperty({ example: '98765 43210' })
  phone: string;

  /** One sentence that says what to fix. */
  @ApiProperty({ example: 'A lead with this phone number already exists.' })
  reason: string;

  @ApiPropertyOptional({ enum: LEAD_IMPORT_REJECT_CODES })
  code?: LeadImportRejectCode;
}

/** The outcome of a CSV import (T-308): the good rows are added, the rest are listed. */
export class LeadImportResponse {
  @ApiProperty({ example: 3 })
  imported: number;

  @ApiProperty({ type: [LeadImportRejected] })
  rejected: LeadImportRejected[];
}
