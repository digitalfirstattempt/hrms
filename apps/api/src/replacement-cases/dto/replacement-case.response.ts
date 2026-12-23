import {
  REPLACEMENT_CASE_STATUSES,
  type Page,
  type ReplacementCaseStatus,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

export class ReplacementCandidate {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  code: number;

  @ApiProperty()
  name: string;
}

export class ReplacementClient {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  code: number;

  @ApiProperty()
  name: string;
}

export class ReplacementJoining {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: '2026-11-03' })
  joiningDate: string;

  @ApiProperty({ type: ReplacementCandidate })
  candidate: ReplacementCandidate;
}

export class ReplacementPerson {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

export class ReplacementVendor {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  code: number;

  @ApiProperty()
  name: string;
}

/** The dropped placement with whose candidate it was: they owe the replacement (T-2506). */
export class ReplacementOriginalJoining extends ReplacementJoining {
  /** The recruiter who owned the placement. */
  @ApiProperty({ type: ReplacementPerson })
  recruiter: ReplacementPerson;

  /** The vendor who sourced the candidate; null for own sourcing. */
  @ApiProperty({ type: ReplacementVendor, nullable: true })
  vendor: ReplacementVendor | null;
}

/** The last manual reminder email the relay accepted for a case (T-1719 round 2, D-1743). */
export class ReplacementReminderSent {
  @ApiProperty({ type: String, format: 'date-time' })
  at: string;

  @ApiProperty({ type: ReplacementPerson })
  by: ReplacementPerson;

  /** Addresses it went to, comma separated. */
  @ApiProperty()
  to: string;
}

/** A replacement owed to a client after a placed candidate dropped (T-1650, D-1181). */
export class ReplacementCaseResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: REPLACEMENT_CASE_STATUSES })
  status: ReplacementCaseStatus;

  @ApiProperty({ type: ReplacementClient })
  client: ReplacementClient;

  @ApiProperty({ type: ReplacementOriginalJoining })
  originalJoining: ReplacementOriginalJoining;

  /** Set when `status` is FULFILLED; null too when it is a vendor's candidate the caller may not see (T-2486a). */
  @ApiProperty({ type: ReplacementJoining, nullable: true })
  replacementJoining: ReplacementJoining | null;

  /** The last day to give the client a replacement (India day). */
  @ApiProperty({ example: '2026-11-20' })
  deadlineOn: string;

  /** Days from today to the deadline while OPEN (negative when past), else null. */
  @ApiProperty({ type: Number, nullable: true })
  daysLeft: number | null;

  /** OPEN and past its deadline. */
  @ApiProperty()
  overdue: boolean;

  /**
   * End of the replacement period that starts again from the replacement's joining date, kept to the original period's
   * length; null until replaced or when the original had no replacement period.
   */
  @ApiProperty({ type: String, nullable: true, example: '2027-02-01' })
  replacementEndsOn: string | null;

  /** Why it was cancelled; set when `status` is CANCELLED. */
  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  /** Null when nobody has emailed a reminder for this case yet. */
  @ApiProperty({ type: ReplacementReminderSent, nullable: true })
  lastReminder: ReplacementReminderSent | null;

  @ApiProperty({ type: ReplacementPerson })
  openedBy: ReplacementPerson;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  closedAt: string | null;
}

export class ReplacementCasePage implements Page<ReplacementCaseResponse> {
  @ApiProperty({ type: [ReplacementCaseResponse] })
  items: ReplacementCaseResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
