import { INQUIRY_SOURCES, type InquirySource, type Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';

/** The client an inquiry or a routing rule names. */
export class InquiryClient {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** One client inquiry as received, with who it was routed to and the prospect it started. */
export class ClientInquiryResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: INQUIRY_SOURCES })
  source: InquirySource;

  @ApiProperty()
  name: string;

  @ApiProperty({ type: String, nullable: true })
  company: string | null;

  @ApiProperty({ type: String, nullable: true })
  email: string | null;

  /** 10 digits (D-025). */
  @ApiProperty({ type: String, nullable: true })
  phone: string | null;

  @ApiProperty()
  message: string;

  /** The existing client it is about, when one was named (T-1693). */
  @ApiProperty({ type: InquiryClient, nullable: true })
  client: InquiryClient | null;

  /** Who the routing rule (or the Owner fallback) chose. */
  @ApiProperty({ type: PersonSummary })
  assignee: PersonSummary;

  /** The prospect the inquiry started. */
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  prospectId: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class ClientInquiryPage implements Page<ClientInquiryResponse> {
  @ApiProperty({ type: [ClientInquiryResponse] })
  items: ClientInquiryResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
