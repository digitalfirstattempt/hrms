import type { Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import {
  COMPANY_SETTINGS_TRAIL_FIELD_KEYS,
  type CompanySettingsTrailField,
} from '../company-settings-trail.js';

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

  /** The two-digit state code of the GSTIN (D-201). Null until the GSTIN is set. */
  @ApiProperty({ type: String, nullable: true, example: '27' })
  stateCode: string | null;

  /** Characters 3 to 12 of the GSTIN: the PAN every invoice prints. Null until the GSTIN is set. */
  @ApiProperty({ type: String, nullable: true, example: 'AAPFU0939F' })
  pan: string | null;

  /** The GST rate in percent a raise adds now: the Owner's setting `invoices.gstRatePercent` (D-201). */
  @ApiProperty({ example: 18 })
  gstRatePercent: number;

  /** The invoice number prefix: the Owner's setting `invoices.numberPrefix` (D-202). */
  @ApiProperty({ example: 'FA' })
  numberPrefix: string;

  /** The number the next invoice dated today (India) gets, from the financial year's counter. It is only shown: the raise takes the number under a lock (D-202). */
  @ApiProperty({ example: 'FA/26-27/0001' })
  nextInvoiceNumber: string;

  /** The staffing invoice prefix: the Owner's setting `invoices.staffingNumberPrefix` (T-2336, D-22336). */
  @ApiProperty({ example: 'SI' })
  staffingNumberPrefix: string;

  /** The number the next staffing invoice dated today gets, from the staffing series' own counter. Only shown. */
  @ApiProperty({ example: 'SI/26-27/0001' })
  nextStaffingInvoiceNumber: string;

  /** What is still missing before an invoice can be raised, in words (GSTIN, state, legal name, ...). Empty when ready. */
  @ApiProperty({ type: [String] })
  missing: string[];

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  updatedAt: string | null;
}

/** Who made a company settings change. */
export class CompanySettingsChangedBy {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** One field a company settings change touched, with its value before and after (T-2210, D-22210). */
export class CompanySettingsFieldChangeResponse {
  @ApiProperty({ enum: COMPANY_SETTINGS_TRAIL_FIELD_KEYS })
  field: CompanySettingsTrailField;

  @ApiProperty({ example: 'Bank account number' })
  label: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The value before; null when it was empty. The bank account number is masked to its last four digits.',
  })
  from: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The value after; null when it was cleared. The bank account number is masked to its last four digits.',
  })
  to: string | null;
}

/** One write of the company settings that changed something (T-2210, NEW-013, D-22210). */
export class CompanySettingsChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: [CompanySettingsFieldChangeResponse] })
  changes: CompanySettingsFieldChangeResponse[];

  @ApiProperty({ type: CompanySettingsChangedBy })
  changedBy: CompanySettingsChangedBy;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class CompanySettingsChangePage implements Page<CompanySettingsChangeResponse> {
  @ApiProperty({ type: [CompanySettingsChangeResponse] })
  items: CompanySettingsChangeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
