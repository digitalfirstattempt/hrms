import {
  STAFFING_EXTRA_ACTIONS,
  STAFFING_EXTRA_KINDS,
  STAFFING_EXTRA_STATUSES,
  STAFFING_EXTRA_TREATMENTS,
  type Page,
  type StaffingExtraAction,
  type StaffingExtraKind,
  type StaffingExtraStatus,
  type StaffingExtraTreatment,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { ClientManager } from '../../clients/dto/client.response.js';

export class StaffingExtraInvoice {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  number: string;
}

export class StaffingExtraResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** `YYYY-MM-01`. */
  @ApiProperty({ type: String, format: 'date' })
  month: string;

  @ApiProperty({ enum: STAFFING_EXTRA_KINDS })
  kind: StaffingExtraKind;

  @ApiProperty()
  description: string;

  @ApiProperty({ type: ClientManager, nullable: true })
  employee: ClientManager | null;

  /** Integer paise, before markup and GST. */
  @ApiProperty()
  costPaise: number;

  @ApiProperty({ enum: STAFFING_EXTRA_TREATMENTS })
  treatment: StaffingExtraTreatment;

  @ApiProperty({ type: Number, nullable: true })
  markupBasisPoints: number | null;

  /** Billed at cost as a pure agent, outside GST value (T-1200, D-1135). */
  @ApiProperty()
  pureAgent: boolean;

  /** The markup on the cost, 0 at cost. */
  @ApiProperty()
  markupPaise: number;

  /** What the invoice line bills: cost plus markup, before GST. */
  @ApiProperty()
  billedPaise: number;

  @ApiProperty({ enum: STAFFING_EXTRA_STATUSES })
  status: StaffingExtraStatus;

  @ApiProperty({ type: String, nullable: true })
  approverName: string | null;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  approvedOn: string | null;

  @ApiProperty({ type: String, nullable: true })
  approvalNote: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  cancelledAt: string | null;

  @ApiProperty({ type: String, nullable: true })
  cancelReason: string | null;

  /** The live staffing invoice that bills it; null while unbilled (and again after that invoice is voided). */
  @ApiProperty({ type: StaffingExtraInvoice, nullable: true })
  invoice: StaffingExtraInvoice | null;

  @ApiProperty({ type: ClientManager })
  createdBy: ClientManager;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class StaffingExtraPage implements Page<StaffingExtraResponse> {
  @ApiProperty({ type: [StaffingExtraResponse] })
  items: StaffingExtraResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

export class StaffingExtraChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  extraId: string;

  @ApiProperty({ enum: STAFFING_EXTRA_ACTIONS })
  action: StaffingExtraAction;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ type: ClientManager })
  changedBy: ClientManager;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class StaffingExtraChangePage implements Page<StaffingExtraChangeResponse> {
  @ApiProperty({ type: [StaffingExtraChangeResponse] })
  items: StaffingExtraChangeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** A client's standing treatment for one kind (T-1201, D-964). */
export class ExtraDefaultResponse {
  @ApiProperty({ enum: STAFFING_EXTRA_KINDS })
  kind: StaffingExtraKind;

  @ApiProperty({ enum: STAFFING_EXTRA_TREATMENTS })
  treatment: StaffingExtraTreatment;

  @ApiProperty({ type: Number, nullable: true })
  markupBasisPoints: number | null;
}

/** At most one per kind, so never more than `STAFFING_EXTRA_KINDS.length`. */
export class ExtraDefaultList {
  @ApiProperty({ type: [ExtraDefaultResponse] })
  items: ExtraDefaultResponse[];
}
