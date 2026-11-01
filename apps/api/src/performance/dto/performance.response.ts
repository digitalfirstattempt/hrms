import {
  REWARD_STATUSES,
  ROLES,
  type Page,
  type RewardStatus,
  type Role,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { DailyCountValues } from '../../daily-counts/dto/daily-counts.response.js';

/** A person named in a performance response. */
export class PerformancePerson {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** One recruiter's month. Targets are 0 when none is set. */
export class LeaderboardRow {
  /** 1-based; people with the same joinings and submissions share a rank. */
  @ApiProperty({ minimum: 1 })
  rank: number;

  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ type: PerformancePerson, nullable: true })
  reportsTo: PerformancePerson | null;

  /** Submissions created in the month. */
  @ApiProperty()
  submissions: number;

  /** Submissions at Joined now whose joining date is in the month (D-095). */
  @ApiProperty()
  joinings: number;

  @ApiProperty()
  submissionsTarget: number;

  @ApiProperty()
  joiningsTarget: number;

  /** What the person typed in for the month (T-796): calls, lineups, interviews and selections, summed. */
  @ApiProperty({ type: DailyCountValues })
  activity: DailyCountValues;
}

export class LeaderboardPage implements Page<LeaderboardRow> {
  @ApiProperty({ type: [LeaderboardRow] })
  items: LeaderboardRow[];

  /** Recruiters that match `q`. */
  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  /** The month the numbers are for, `YYYY-MM`. */
  @ApiProperty({ type: String, example: '2026-10' })
  month: string;

  /** Whether team leads have targets, a rank and "my performance" now (the Owner's setting, T-431). */
  @ApiProperty()
  teamLeadsRanked: boolean;
}

/** A recruiter's own month and where they stand among the recruiters of their team lead. */
export class MyPerformanceResponse {
  @ApiProperty({ type: String, example: '2026-10' })
  month: string;

  @ApiProperty()
  submissions: number;

  @ApiProperty()
  joinings: number;

  @ApiProperty()
  submissionsTarget: number;

  @ApiProperty()
  joiningsTarget: number;

  @ApiProperty({ minimum: 1 })
  rank: number;

  /** How many recruiters are ranked together. Their names and numbers are not returned. */
  @ApiProperty({ minimum: 1 })
  outOf: number;
}

/** A target as saved. */
export class TargetResponse {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ type: String, example: '2026-10' })
  month: string;

  @ApiProperty()
  submissionsTarget: number;

  @ApiProperty()
  joiningsTarget: number;

  @ApiProperty({ type: PerformancePerson })
  setBy: PerformancePerson;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: string;
}

/** A person who got a reward. */
export class RewardRecipient extends PerformancePerson {
  @ApiProperty({ enum: ROLES })
  role: Role;
}

/** A reward or badge. */
export class RewardResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** The month it is for, `YYYY-MM`. */
  @ApiProperty({ type: String, example: '2026-10' })
  month: string;

  @ApiProperty()
  title: string;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  /** The gift to hand over, if the giver named one (T-815). */
  @ApiProperty({ type: String, nullable: true })
  gift: string | null;

  /** Given, then Claimed by the recipient, then Handed over by the giver. A reward with no gift stays Given. */
  @ApiProperty({ enum: REWARD_STATUSES })
  status: RewardStatus;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  claimedAt: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  handedOverAt: string | null;

  @ApiProperty({ type: RewardRecipient })
  recipient: RewardRecipient;

  @ApiProperty({ type: PerformancePerson })
  grantedBy: PerformancePerson;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class RewardPage implements Page<RewardResponse> {
  @ApiProperty({ type: [RewardResponse] })
  items: RewardResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

export class RecipientPage implements Page<RewardRecipient> {
  @ApiProperty({ type: [RewardRecipient] })
  items: RewardRecipient[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
