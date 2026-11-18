import {
  CLIENT_PROSPECT_STAGES,
  CLIENT_SERVICE_TYPES,
  INQUIRY_SOURCES,
  PROSPECT_PROPOSAL_DIRECTIONS,
  type ClientProspectStage,
  type ClientServiceType,
  type InquirySource,
  type ProspectProposalDirection,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';

/** One client prospect, in the list and as the body of every write. */
export class ClientProspectResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  company: string;

  @ApiProperty({ type: String, nullable: true })
  contactName: string | null;

  @ApiProperty({ type: String, nullable: true })
  email: string | null;

  /** 10 digits (D-025). */
  @ApiProperty({ type: String, nullable: true })
  phone: string | null;

  @ApiProperty({ type: String, nullable: true })
  industry: string | null;

  @ApiProperty({ type: String, nullable: true })
  location: string | null;

  @ApiProperty({ enum: INQUIRY_SOURCES })
  source: InquirySource;

  @ApiProperty({ type: String, nullable: true })
  notes: string | null;

  /** Proposal fields (T-1693, D-2250). */
  @ApiProperty({ enum: CLIENT_SERVICE_TYPES, nullable: true })
  clientType: ClientServiceType | null;

  /** Percent of CTC in basis points (1200 = 12%). */
  @ApiProperty({ type: Number, nullable: true })
  proposedPayoutBp: number | null;

  @ApiProperty({ type: String, nullable: true })
  replacementRemarks: string | null;

  @ApiProperty({ enum: PROSPECT_PROPOSAL_DIRECTIONS, nullable: true })
  proposalDirection: ProspectProposalDirection | null;

  /** `YYYY-MM-DD`. */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  followUpDate: string | null;

  @ApiProperty({ enum: CLIENT_PROSPECT_STAGES })
  stage: ClientProspectStage;

  @ApiProperty({ type: String, nullable: true })
  lostReason: string | null;

  /** The Owner or Manager who works the prospect. */
  @ApiProperty({ type: PersonSummary })
  owner: PersonSummary;

  /** The inquiry that started it, when one did. */
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  inquiryId: string | null;

  /** The client it became, once converted. */
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  clientId: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  convertedAt: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  archivedAt: string | null;
}

export class ClientProspectPage implements Page<ClientProspectResponse> {
  @ApiProperty({ type: [ClientProspectResponse] })
  items: ClientProspectResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
