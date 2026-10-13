import { VENDOR_STATUSES, type Page, type VendorStatus } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';

/** A vendor's portal login: who signs in, never the password. */
export class VendorLoginSummary {
  @ApiProperty()
  email: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

/** A vendor (partner agency), in the list and as the body of get, create, update, archive and login writes. */
export class VendorResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Human code; show it as `VEN-0001`. */
  @ApiProperty()
  code: number;

  @ApiProperty()
  name: string;

  @ApiProperty()
  city: string;

  @ApiProperty()
  contactName: string;

  /** 10 digits (D-025). */
  @ApiProperty({ example: '9876543210' })
  contactPhone: string;

  @ApiProperty({ type: String, nullable: true })
  contactEmail: string | null;

  @ApiProperty({ type: String, nullable: true })
  gstin: string | null;

  @ApiProperty({ type: String, nullable: true })
  payoutTerms: string | null;

  @ApiProperty({ enum: VENDOR_STATUSES })
  status: VendorStatus;

  /** The staff member who manages this vendor. */
  @ApiProperty({ type: PersonSummary })
  owner: PersonSummary;

  /** Candidates this vendor submitted that are not archived. */
  @ApiProperty({ type: 'integer' })
  candidatesCount: number;

  /** The portal login, or null when the vendor has none yet. */
  @ApiProperty({ type: VendorLoginSummary, nullable: true })
  login: VendorLoginSummary | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  archivedAt: string | null;
}

export class VendorPage implements Page<VendorResponse> {
  @ApiProperty({ type: [VendorResponse] })
  items: VendorResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
