import {
  RATE_ESCALATION_ACTIONS,
  RATE_ESCALATION_DUE_STATES,
  RATE_ESCALATION_KINDS,
  RATE_ESCALATION_STATUSES,
  type Page,
  type RateEscalationAction,
  type RateEscalationDueState,
  type RateEscalationKind,
  type RateEscalationStatus,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { ClientManager } from './client.response.js';
import { FeeTermsBody } from './fee-revision.response.js';
import { RenewalClient } from './agreement-renewal.response.js';

/** The last revision a schedule proposed. */
export class RateEscalationProposal {
  @ApiProperty({ format: 'uuid' })
  revisionId: string;

  @ApiProperty({ type: String, format: 'date' })
  effectiveFrom: string;

  @ApiProperty({ type: String, format: 'date-time' })
  proposedAt: string;
}

/** One schedule of a client (T-908, D-363). */
export class RateEscalationResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  clientId: string;

  @ApiProperty({ enum: RATE_ESCALATION_KINDS })
  kind: RateEscalationKind;

  @ApiProperty({ type: Number, nullable: true })
  basisPoints: number | null;

  @ApiProperty({ type: FeeTermsBody, nullable: true })
  terms: FeeTermsBody | null;

  @ApiProperty({ type: String, format: 'date' })
  nextOn: string;

  @ApiProperty({ type: String, format: 'date' })
  proposeFrom: string;

  @ApiProperty({ type: Number, nullable: true })
  repeatMonths: number | null;

  @ApiProperty()
  leadDays: number;

  @ApiProperty({ enum: RATE_ESCALATION_STATUSES })
  status: RateEscalationStatus;

  @ApiProperty({
    enum: RATE_ESCALATION_DUE_STATES,
    nullable: true,
    description: 'Null once the schedule has ended.',
  })
  dueState: RateEscalationDueState | null;

  @ApiProperty()
  reason: string;

  @ApiProperty({ type: ClientManager })
  createdBy: ClientManager;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: RateEscalationProposal, nullable: true })
  lastProposal: RateEscalationProposal | null;
}

export class RateEscalationPage implements Page<RateEscalationResponse> {
  @ApiProperty({ type: [RateEscalationResponse] })
  items: RateEscalationResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** A row of the all-clients worklist. */
export class RateEscalationItem extends RateEscalationResponse {
  @ApiProperty({ type: RenewalClient })
  client: RenewalClient;
}

export class RateEscalationItemPage implements Page<RateEscalationItem> {
  @ApiProperty({ type: [RateEscalationItem] })
  items: RateEscalationItem[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

export class RateEscalationChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: RATE_ESCALATION_ACTIONS })
  action: RateEscalationAction;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  occurrenceOn: string | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  revisionId: string | null;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ type: ClientManager })
  changedBy: ClientManager;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class RateEscalationChangePage implements Page<RateEscalationChangeResponse> {
  @ApiProperty({ type: [RateEscalationChangeResponse] })
  items: RateEscalationChangeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
