import type { Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** What the public job page shows: the job, never staff, and the client only when the job shows it (D-2151). */
export class PublicJobResponse {
  @ApiProperty()
  title: string;

  /** The client's name when staff chose to show it (T-2054, D-2151); null when hidden (the default). */
  @ApiProperty({ type: String, nullable: true })
  clientName: string | null;

  @ApiProperty({ type: String, nullable: true })
  location: string | null;

  @ApiProperty({ type: String, nullable: true })
  description: string | null;

  @ApiProperty({ type: Number, nullable: true })
  experienceMinYears: number | null;

  @ApiProperty({ type: Number, nullable: true })
  experienceMaxYears: number | null;

  @ApiProperty({ type: String, nullable: true })
  qualification: string | null;

  @ApiProperty({ type: String, nullable: true })
  industry: string | null;
}

export class ApplyReceiptResponse {
  @ApiProperty({ description: 'Shown to the applicant, e.g. APP-0001.' })
  reference: string;
}

/** The apply link of a requirement; `token` is null while there is none. */
export class ApplyLinkResponse {
  @ApiProperty({ type: String, nullable: true })
  token: string | null;

  @ApiProperty({ type: String, nullable: true, example: '/apply/abc' })
  path: string | null;

  @ApiProperty()
  applicationCount: number;
}

export class JobApplicationRequirement {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  code: number;

  @ApiProperty()
  title: string;
}

export class JobApplicationViewer {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

export class JobApplicationResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  code: number;

  @ApiProperty()
  name: string;

  @ApiProperty()
  phone: string;

  @ApiProperty({ type: String, nullable: true })
  email: string | null;

  @ApiProperty({ type: String, nullable: true })
  skills: string | null;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty()
  source: string;

  @ApiProperty({ type: String, nullable: true })
  utmMedium: string | null;

  @ApiProperty({ type: String, nullable: true })
  utmCampaign: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  viewedAt: string | null;

  @ApiProperty({ type: JobApplicationViewer, nullable: true })
  viewedBy: JobApplicationViewer | null;

  @ApiProperty({ type: Number, nullable: true })
  experienceYears: number | null;

  @ApiProperty({ type: String, nullable: true })
  remark: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  remarkedAt: string | null;

  @ApiProperty({ type: JobApplicationViewer, nullable: true })
  remarkedBy: JobApplicationViewer | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: JobApplicationRequirement })
  requirement: JobApplicationRequirement;
}

export class JobApplicationPage implements Page<JobApplicationResponse> {
  @ApiProperty({ type: [JobApplicationResponse] })
  items: JobApplicationResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

export class ApplicationSourceCount {
  @ApiProperty({ description: 'The stored source tag.' })
  source: string;

  @ApiProperty()
  count: number;
}

/** Applications per source in the caller's scope, most first; at most `SOURCE_COUNTS_MAX` sources (T-1738b). */
export class ApplicationSourceCountsResponse {
  @ApiProperty({ type: [ApplicationSourceCount] })
  items: ApplicationSourceCount[];

  @ApiProperty({ description: 'Every application matching, in all sources.' })
  total: number;
}
