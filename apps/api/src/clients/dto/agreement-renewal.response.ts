import {
  AGREEMENT_RENEWAL_STATUSES,
  type AgreementRenewalStatus,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { ClientManager } from './client.response.js';
import { ClientAgreementResponse } from './client-agreement.response.js';

export class RenewalClient {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  code: number;

  @ApiProperty()
  name: string;
}

/** A row of the renewal worklist: an agreement, or the contract end date on the client itself (T-2507). */
export class AgreementRenewalItem {
  @ApiProperty({ type: RenewalClient })
  client: RenewalClient;

  /** Null when the row is the client's own contract end date and no agreement ends in the window. */
  @ApiProperty({ type: ClientAgreementResponse, nullable: true })
  agreement: ClientAgreementResponse | null;

  /** The day it ends, `YYYY-MM-DD`; null for a decided agreement with no expiry. */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  endsOn: string | null;

  /** Whole India days from today to `endsOn`; negative once past. */
  @ApiProperty({ type: Number, nullable: true })
  daysLeft: number | null;
}

export class AgreementRenewalPage implements Page<AgreementRenewalItem> {
  @ApiProperty({ type: [AgreementRenewalItem] })
  items: AgreementRenewalItem[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  @ApiProperty({
    description: 'The Owner setting `clients.contractAlertDays` the list used.',
  })
  withinDays: number;
}

/** One renewal step of an agreement (audit). */
export class AgreementRenewalChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: AGREEMENT_RENEWAL_STATUSES, nullable: true })
  fromStatus: AgreementRenewalStatus | null;

  @ApiProperty({ enum: AGREEMENT_RENEWAL_STATUSES })
  toStatus: AgreementRenewalStatus;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  previousExpiresOn: string | null;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  newExpiresOn: string | null;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  previousEffectiveOn: string | null;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  newEffectiveOn: string | null;

  @ApiProperty({ type: Number, nullable: true })
  versionNumber: number | null;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ type: ClientManager })
  changedBy: ClientManager;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class AgreementRenewalChangePage implements Page<AgreementRenewalChangeResponse> {
  @ApiProperty({ type: [AgreementRenewalChangeResponse] })
  items: AgreementRenewalChangeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
