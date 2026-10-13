import { ApiProperty } from '@nestjs/swagger';

/** First Attempt's own GST details. Both are null until the Owner sets them; invoicing waits for them. */
export class CompanySettingsResponse {
  @ApiProperty({ type: String, nullable: true })
  gstin: string | null;

  @ApiProperty({ type: String, nullable: true })
  state: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  updatedAt: string | null;
}
