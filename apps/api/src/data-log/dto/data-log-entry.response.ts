import {
  DATA_LOG_STATUSES,
  LEAD_SOURCES,
  type DataLogStatus,
  type LeadSource,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';

/** One row of a Team Lead's data log, in the list and as the body of every write. */
export class DataLogEntryResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  /** 10 digits (D-025). */
  @ApiProperty({ example: '9876543210' })
  phone: string;

  @ApiProperty({ enum: LEAD_SOURCES })
  source: LeadSource;

  @ApiProperty({ enum: DATA_LOG_STATUSES })
  status: DataLogStatus;

  /** `YYYY-MM-DD`, a business day. */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  nextFollowUpOn: string | null;

  @ApiProperty({ type: String, nullable: true })
  remark: string | null;

  /** The Team Lead whose row it is. */
  @ApiProperty({ type: PersonSummary })
  owner: PersonSummary;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  archivedAt: string | null;
}

export class DataLogEntryPage implements Page<DataLogEntryResponse> {
  @ApiProperty({ type: [DataLogEntryResponse] })
  items: DataLogEntryResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
