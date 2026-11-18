import { INQUIRY_SOURCES, type InquirySource, type Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsUUID } from 'class-validator';
import { PersonSummary } from '../../common/person-summary.response.js';
import { InquiryClient } from './client-inquiry.response.js';

/** Sets who inquiries from a source or about a client go to (T-1641, T-1693, D-2250, FLOW-010): any active employee of the agency. */
export class SetInquiryRouteDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose who handles these inquiries.' })
  assigneeId: string;
}

/** Path parameter of `PUT /client-inquiry-routes/:source`. */
export class InquirySourceParam {
  @ApiProperty({ enum: INQUIRY_SOURCES })
  @IsIn(INQUIRY_SOURCES, { message: 'Choose a valid source.' })
  source: InquirySource;
}

/** The rule of one source; `assignee` is null when none is set (the Owner gets those inquiries). */
export class InquiryRouteResponse {
  @ApiProperty({ enum: INQUIRY_SOURCES })
  source: InquirySource;

  @ApiProperty({ type: PersonSummary, nullable: true })
  assignee: PersonSummary | null;
}

/** One row per source, always `INQUIRY_SOURCES` long. */
export class InquiryRoutesResponse {
  @ApiProperty({ type: [InquiryRouteResponse] })
  items: InquiryRouteResponse[];
}

/** Path parameter of `PUT /client-inquiry-routes/clients/:clientId`. */
export class InquiryClientParam {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a valid client.' })
  clientId: string;
}

/** A responsible-client rule (T-1693, D-2250): inquiries about the client go to `assignee`. */
export class InquiryClientRouteResponse {
  @ApiProperty({ type: InquiryClient })
  client: InquiryClient;

  @ApiProperty({ type: PersonSummary })
  assignee: PersonSummary;
}

export class InquiryClientRoutePage implements Page<InquiryClientRouteResponse> {
  @ApiProperty({ type: [InquiryClientRouteResponse] })
  items: InquiryClientRouteResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
