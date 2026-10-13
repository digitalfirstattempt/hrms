import { type Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

export class BillableClient {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  /** Days after joining before a placement is billable; null = at once. */
  @ApiProperty({ type: Number, nullable: true })
  billingDays: number | null;
}

export class BillableCandidate {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

export class BillableRequirement {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  title: string;
}

/** A joined candidate whose billing period is over and who is on no live invoice. */
export class BillableJoiningResponse {
  /** Send this in `CreateInvoiceDto.joiningIds`. */
  @ApiProperty({ format: 'uuid' })
  joiningId: string;

  /** Business date, `YYYY-MM-DD`. */
  @ApiProperty({ type: String, format: 'date' })
  joiningDate: string;

  /** The day it became billable: the joining date plus the client's billing days. */
  @ApiProperty({ type: String, format: 'date' })
  billableFrom: string;

  @ApiProperty({ type: BillableCandidate })
  candidate: BillableCandidate;

  @ApiProperty({ type: BillableRequirement })
  requirement: BillableRequirement;

  @ApiProperty({ type: BillableClient })
  client: BillableClient;

  /** The fee an invoice would bill: the requirement's own, else the client's. Null when none is agreed. */
  @ApiProperty({ type: Number, nullable: true })
  feePaise: number | null;

  /** Why it cannot be invoiced yet (no fee agreed, client has no GSTIN), or null. */
  @ApiProperty({ type: String, nullable: true })
  blockedReason: string | null;
}

export class BillableJoiningPage implements Page<BillableJoiningResponse> {
  @ApiProperty({ type: [BillableJoiningResponse] })
  items: BillableJoiningResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
