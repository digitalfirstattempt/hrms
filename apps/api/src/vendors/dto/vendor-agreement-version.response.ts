import { ApiProperty } from '@nestjs/swagger';
import {
  VENDOR_PAYOUT_KINDS,
  type Page,
  type VendorPayoutKind,
} from '@fa/shared';
import { PersonSummary } from '../../common/person-summary.response.js';

export const AGREEMENT_STATES = [
  'IN_FORCE',
  'UPCOMING',
  'SUPERSEDED',
  'VOIDED',
] as const;
export type AgreementState = (typeof AGREEMENT_STATES)[number];

/** The signed PDF a version carries (T-1006, D-961): name, size and upload time only. */
export class VendorAgreementFileResponse {
  @ApiProperty()
  fileName: string;

  @ApiProperty()
  sizeBytes: number;

  @ApiProperty({ type: String, format: 'date-time' })
  uploadedAt: string;
}

/**
 * One version of a vendor's commercial agreement (T-847, D-330). `state` is worked out on read from the day: the
 * version in force today, one that starts later, one a later version has replaced, or one that was withdrawn.
 */
export class VendorAgreementVersionResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  version: number;

  @ApiProperty({ example: '2026-12-01' })
  effectiveFrom: string;

  @ApiProperty({ enum: AGREEMENT_STATES })
  state: AgreementState;

  @ApiProperty({ enum: VENDOR_PAYOUT_KINDS })
  payoutKind: VendorPayoutKind;

  @ApiProperty({ type: 'integer', nullable: true })
  payoutBasisPoints: number | null;

  @ApiProperty({ type: 'integer', nullable: true })
  payoutFlatPaise: number | null;

  @ApiProperty()
  payoutDays: number;

  @ApiProperty({ type: 'integer', nullable: true })
  replacementDays: number | null;

  /** Payout condition: the client invoice must be paid before the payout is eligible (T-1004, D-970). */
  @ApiProperty()
  requireClientPaid: boolean;

  /** Payout condition: days in seat after joining before the payout is eligible; null = no minimum. */
  @ApiProperty({ type: 'integer', nullable: true })
  minSeatDays: number | null;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ type: PersonSummary })
  createdBy: PersonSummary;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  voidedAt: string | null;

  @ApiProperty({ type: PersonSummary, nullable: true })
  voidedBy: PersonSummary | null;

  @ApiProperty({ type: String, nullable: true })
  voidReason: string | null;

  /** The signed PDF of this version, null until one is attached (T-1006). */
  @ApiProperty({ type: VendorAgreementFileResponse, nullable: true })
  pdf: VendorAgreementFileResponse | null;

  /** Whether the version can be voided now: not started, not voided, and no payout raised under it. */
  @ApiProperty()
  canVoid: boolean;
}

export class VendorAgreementVersionPage implements Page<VendorAgreementVersionResponse> {
  @ApiProperty({ type: [VendorAgreementVersionResponse] })
  items: VendorAgreementVersionResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
