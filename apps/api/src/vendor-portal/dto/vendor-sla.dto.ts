import {
  SLA_CLOCKS,
  SLA_STATES,
  type Page,
  type SlaClock,
  type SlaState,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

export class ListVendorSlaQuery extends PaginationQuery {
  @ApiProperty({ enum: SLA_CLOCKS })
  @IsIn(SLA_CLOCKS, { message: 'Choose a valid SLA clock.' })
  clock: SlaClock;

  @ApiPropertyOptional({ enum: SLA_STATES })
  @IsOptional()
  @IsIn(SLA_STATES, { message: 'Choose a valid SLA state.' })
  state?: SlaState;
}

export class VendorSlaCandidate {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/**
 * One running clock on the vendor's own candidate (T-1906, D-1931). It carries no staff name, client, job,
 * escalation level or hours past the target: only how long the agency has taken against its target.
 */
export class VendorSlaRow {
  @ApiProperty({ enum: SLA_CLOCKS })
  clock: SlaClock;

  @ApiProperty({ type: VendorSlaCandidate })
  candidate: VendorSlaCandidate;

  @ApiProperty({ type: String, format: 'date-time' })
  startedAt: string;

  /** The interview's `scheduledAt` for a FEEDBACK clock (T-2241); null for the other clocks. */
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  interviewAt: string | null;

  /** False for a FEEDBACK clock of a day-only interview (T-2157, T-2241): `interviewAt` is the start of its India day. True otherwise. */
  @ApiProperty()
  timeSet: boolean;

  @ApiProperty({ type: 'integer', minimum: 0 })
  elapsedHours: number;

  @ApiProperty({ enum: SLA_STATES })
  state: SlaState;
}

/** The vendor's own running and past-target clocks of one kind. */
export class VendorSlaCount {
  @ApiProperty({ enum: SLA_CLOCKS })
  clock: SlaClock;

  @ApiProperty({ type: 'integer', minimum: 0 })
  running: number;

  @ApiProperty({ type: 'integer', minimum: 0 })
  pastTarget: number;

  /** The agency's target in hours (joining: days times 24). */
  @ApiProperty({ type: 'integer', minimum: 1 })
  targetHours: number;
}

export class VendorSlaPage implements Page<VendorSlaRow> {
  @ApiProperty({ type: [VendorSlaRow] })
  items: VendorSlaRow[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  /** One entry per clock over the vendor's own submissions, ignoring the filters. */
  @ApiProperty({ type: [VendorSlaCount] })
  counts: VendorSlaCount[];
}
