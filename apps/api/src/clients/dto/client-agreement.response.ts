import {
  AGREEMENT_FEE_MODELS,
  AGREEMENT_SERVICE_TYPES,
  STAFFING_FEE_BASES,
  type ClientCommercialModel,
  type ClientServiceType,
  type StaffingFeeBase,
  AGREEMENT_RENEWAL_STATUSES,
  CLIENT_AGREEMENT_EXPIRY_STATES,
  CLIENT_AGREEMENT_KINDS,
  CLIENT_AGREEMENT_STATUSES,
  type AgreementRenewalStatus,
  type ClientAgreementExpiryState,
  type ClientAgreementKind,
  type ClientAgreementStatus,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { ClientManager } from './client.response.js';

/** One uploaded file of an agreement. The storage key is never sent. */
export class ClientAgreementVersionResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ description: 'Numbered from 1. The highest is current.' })
  version: number;

  @ApiProperty()
  fileName: string;

  @ApiProperty()
  mimeType: string;

  @ApiProperty()
  sizeBytes: number;

  @ApiProperty({ type: String, format: 'date-time' })
  uploadedAt: string;

  @ApiProperty({ type: ClientManager })
  uploadedBy: ClientManager;
}

export class ClientAgreementVersionPage implements Page<ClientAgreementVersionResponse> {
  @ApiProperty({ type: [ClientAgreementVersionResponse] })
  items: ClientAgreementVersionResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

export class ClientAgreementExpiry {
  @ApiProperty({ enum: CLIENT_AGREEMENT_EXPIRY_STATES })
  state: ClientAgreementExpiryState;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Whole India days to expiry; negative once expired; null with none.',
  })
  daysLeft: number | null;
}

/** An agreement, and the body of create, update and archive. */
export class ClientAgreementResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  clientId: string;

  @ApiProperty({ enum: CLIENT_AGREEMENT_KINDS })
  kind: ClientAgreementKind;

  @ApiProperty()
  title: string;

  @ApiProperty({ enum: CLIENT_AGREEMENT_STATUSES })
  status: ClientAgreementStatus;

  @ApiProperty({ type: String, format: 'date' })
  effectiveOn: string;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  expiresOn: string | null;

  @ApiProperty({ type: ClientAgreementExpiry })
  expiry: ClientAgreementExpiry;

  @ApiProperty({
    enum: AGREEMENT_RENEWAL_STATUSES,
    nullable: true,
    description: 'Where the renewal stands (T-908, D-364); null = not decided.',
  })
  renewalStatus: AgreementRenewalStatus | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Agreed headcount (T-1093, D-1112); null = no commitment.',
  })
  committedHeadcount: number | null;

  @ApiProperty({
    enum: AGREEMENT_SERVICE_TYPES,
    nullable: true,
    description: 'The service this contract covers (T-1913); null = not set.',
  })
  serviceType: ClientServiceType | null;

  @ApiProperty({
    enum: AGREEMENT_FEE_MODELS,
    nullable: true,
    description:
      'Contract fee model (T-1913). The five fee fields are null for a role that may not see client rates.',
  })
  commercialModel: ClientCommercialModel | null;

  @ApiProperty({ type: Number, nullable: true })
  feePaise: number | null;

  @ApiProperty({ type: Number, nullable: true })
  feeBasisPoints: number | null;

  @ApiProperty({ type: Number, nullable: true })
  minFeePaise: number | null;

  @ApiProperty({ enum: STAFFING_FEE_BASES, nullable: true })
  feeBase: StaffingFeeBase | null;

  @ApiProperty({ description: 'ACTIVE deployments on this agreement now.' })
  deployedHeadcount: number;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'How many people under the commitment; null with none or while it is met.',
  })
  underCommitmentBy: number | null;

  @ApiProperty({ description: 'How many files were uploaded.' })
  versionCount: number;

  @ApiProperty({
    type: ClientAgreementVersionResponse,
    nullable: true,
    description: 'The current file. Null until one is uploaded.',
  })
  currentVersion: ClientAgreementVersionResponse | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  archivedAt: string | null;
}

export class ClientAgreementPage implements Page<ClientAgreementResponse> {
  @ApiProperty({ type: [ClientAgreementResponse] })
  items: ClientAgreementResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
