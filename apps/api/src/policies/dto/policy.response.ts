import type { Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';

/** A policy in the list, and the body of publish, revise, acknowledge and archive. */
export class PolicyResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  title: string;

  @ApiProperty()
  body: string;

  @ApiProperty({
    minimum: 1,
    description: 'The current version; a revision adds 1.',
  })
  version: number;

  @ApiProperty({ type: PersonSummary })
  createdBy: PersonSummary;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'When the current version was published.',
  })
  updatedAt: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  archivedAt: string | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description:
      'When the caller acknowledged the current version; `null` until they do.',
  })
  acknowledgedAt: string | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'People in the caller’s scope who have not acknowledged the current version. Only the Owner and Managers see it; `null` for everyone else.',
  })
  pendingCount: number | null;
}

export class PolicyPage implements Page<PolicyResponse> {
  @ApiProperty({ type: [PolicyResponse] })
  items: PolicyResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** A person who has not acknowledged the current version. */
export class PolicyPendingPage implements Page<PersonSummary> {
  @ApiProperty({ type: [PersonSummary] })
  items: PersonSummary[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** One row of a policy's version log, with the text of the version it created. */
export class PolicyChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: '`null` on the first row, when the policy is published.',
  })
  fromVersion: number | null;

  @ApiProperty()
  toVersion: number;

  @ApiProperty()
  title: string;

  @ApiProperty()
  body: string;

  @ApiProperty({ type: PersonSummary })
  changedBy: PersonSummary;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class PolicyChangePage implements Page<PolicyChangeResponse> {
  @ApiProperty({ type: [PolicyChangeResponse] })
  items: PolicyChangeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
