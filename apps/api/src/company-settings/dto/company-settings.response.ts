import { ApiProperty } from '@nestjs/swagger';

/** First Attempt's own GST details and the statutory values printed on invoices. Null until the Owner sets them; invoicing waits for them. */
export class CompanySettingsResponse {
  @ApiProperty({ type: String, nullable: true })
  gstin: string | null;

  @ApiProperty({ type: String, nullable: true })
  state: string | null;

  /** Legal name as on the GST certificate. Null until the Owner sets it; a raise needs most of these (D-098). */
  @ApiProperty({ type: String, nullable: true })
  legalName: string | null;

  /** Registered address as on the GST certificate. Null until the Owner sets it; a raise needs most of these (D-098). */
  @ApiProperty({ type: String, nullable: true })
  address: string | null;

  /** Bank account holder. Null until the Owner sets it; a raise needs most of these (D-098). */
  @ApiProperty({ type: String, nullable: true })
  bankHolder: string | null;

  /** Bank name. Null until the Owner sets it; a raise needs most of these (D-098). */
  @ApiProperty({ type: String, nullable: true })
  bankName: string | null;

  /** Bank branch. Null until the Owner sets it; a raise needs most of these (D-098). */
  @ApiProperty({ type: String, nullable: true })
  bankBranch: string | null;

  /** Bank account number. Null until the Owner sets it; a raise needs most of these (D-098). */
  @ApiProperty({ type: String, nullable: true })
  bankAccountNumber: string | null;

  /** Bank IFSC. Null until the Owner sets it; a raise needs most of these (D-098). */
  @ApiProperty({ type: String, nullable: true })
  bankIfsc: string | null;

  /** HSN/SAC code of the service. Null until the Owner sets it; a raise needs most of these (D-098). */
  @ApiProperty({ type: String, nullable: true })
  sacCode: string | null;

  /** Declaration and terms for the invoice footer. Null until the Owner sets it; a raise needs most of these (D-098). */
  @ApiProperty({ type: String, nullable: true })
  terms: string | null;

  /** Authorised signatory. Null until the Owner sets it; a raise needs most of these (D-098). */
  @ApiProperty({ type: String, nullable: true })
  signatoryName: string | null;

  /** Authorised signatory's designation. Null until the Owner sets it; a raise needs most of these (D-098). */
  @ApiProperty({ type: String, nullable: true })
  signatoryTitle: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  updatedAt: string | null;
}
