import { LEAD_SOURCES, type LeadSource, type Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';

/** The candidate a lead became. Open it with `GET /candidates/:id` (if in your scope). */
export class LeadCandidateSummary {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Human code, shown as CAND-0001. */
  @ApiProperty()
  code: number;
}

/** A lead, in the list and as the body of every write. */
export class LeadResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  /** 10 digits (D-025). */
  @ApiProperty({ example: '9876543210' })
  phone: string;

  @ApiProperty({ type: String, nullable: true })
  email: string | null;

  @ApiProperty({ enum: LEAD_SOURCES })
  source: LeadSource;

  @ApiProperty({ type: String, nullable: true })
  skills: string | null;

  /** Total experience in whole months. */
  @ApiProperty({ type: 'integer', nullable: true })
  experienceMonths: number | null;

  @ApiProperty({ type: String, nullable: true })
  location: string | null;

  @ApiProperty({ type: String, nullable: true })
  notes: string | null;

  /** Who added it. */
  @ApiProperty({ type: PersonSummary })
  owner: PersonSummary;

  /** Set once it is converted; null while it is open. */
  @ApiProperty({ type: LeadCandidateSummary, nullable: true })
  candidate: LeadCandidateSummary | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  convertedAt: string | null;

  @ApiProperty({ type: PersonSummary, nullable: true })
  convertedBy: PersonSummary | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  archivedAt: string | null;
}

export class LeadPage implements Page<LeadResponse> {
  @ApiProperty({ type: [LeadResponse] })
  items: LeadResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
