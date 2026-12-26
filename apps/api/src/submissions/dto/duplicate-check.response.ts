import { ApiProperty } from '@nestjs/swagger';
import {
  CONTACT_OUTCOMES,
  STAGES,
  type ContactOutcome,
  type Stage,
} from '@fa/shared';

/** Most other live applications listed in the warning. */
export const DUPLICATE_OTHERS_SHOWN = 5;

export class DuplicateOtherRequirement {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  code: number;

  @ApiProperty()
  title: string;
}

export class DuplicateOtherJob {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: STAGES })
  stage: Stage;

  @ApiProperty({ type: DuplicateOtherRequirement })
  requirement: DuplicateOtherRequirement;
}

/** What `GET /submissions/duplicate-check` found (T-1646). */
export class DuplicateCheckResponse {
  /** The candidate already has an application for this job: a second one is refused (409). */
  @ApiProperty()
  alreadyOnThisJob: boolean;

  /** The candidate has joined somewhere: they cannot be put forward again (409). */
  @ApiProperty()
  joined: boolean;

  /** Their other applications that are still running, newest change first. A warning only. */
  @ApiProperty({ type: [DuplicateOtherJob] })
  activeElsewhere: DuplicateOtherJob[];

  /** Live applications on jobs the caller's scope hides: a count only, no client or job detail (T-1725). */
  @ApiProperty()
  activeElsewhereHidden: number;

  /** The candidate's latest contact outcome; adding to a job needs Interested (T-2057). Null = none logged. */
  @ApiProperty({ enum: CONTACT_OUTCOMES, nullable: true })
  lastContactOutcome: ContactOutcome | null;

  /** False for a vendor's candidate: the vendor spoke to them, so no Interested contact is needed (T-2538, D-22533). */
  @ApiProperty()
  needsInterested: boolean;
}
