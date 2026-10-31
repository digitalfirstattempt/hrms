import {
  ACTIVITY_KINDS,
  STAGES,
  type ActivityKind,
  type Stage,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** One thing that happened, read from an existing log (T-792). */
export class ActivityEvent {
  /** Unique and stable: the kind and the source row's id, so a refetch can keep the list in place. */
  @ApiProperty()
  id: string;

  @ApiProperty({ enum: ACTIVITY_KINDS })
  kind: ActivityKind;

  /** When the source row was written. */
  @ApiProperty({ type: String, format: 'date-time' })
  at: string;

  /** Who did it: the person who made the change; for a new candidate, the recruiter in charge. */
  @ApiProperty()
  actorName: string;

  /** The candidate the event is about; every event opens their record. */
  @ApiProperty({ format: 'uuid' })
  candidateId: string;

  @ApiProperty()
  candidateName: string;

  /** The requirement the event is for; `null` for a candidate added with no submission. */
  @ApiProperty({ type: String, nullable: true })
  requirementTitle: string | null;

  /** The stage the candidate left; only on a stage move. */
  @ApiProperty({ enum: STAGES, nullable: true })
  fromStage: Stage | null;

  /** The stage the candidate entered; only on a stage move or a first submission. */
  @ApiProperty({ enum: STAGES, nullable: true })
  toStage: Stage | null;
}

/** `GET /dashboard/activity`: the newest events in the caller's data scope, newest first (T-792, F-016). */
export class ActivityFeedResponse {
  @ApiProperty({ type: ActivityEvent, isArray: true })
  items: ActivityEvent[];
}
