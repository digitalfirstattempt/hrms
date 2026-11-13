import { INQUIRY_SOURCES, type InquirySource } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsUUID } from 'class-validator';
import { PersonSummary } from '../../common/person-summary.response.js';

/** Sets who inquiries from a source go to (T-1641, D-1641, FLOW-010): an active Owner or Manager of the agency. */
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
