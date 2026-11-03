import { STAGES, type Stage } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** Interview outcomes of one group: those that were held or missed, and how many were missed. */
export class NoShowRound {
  @ApiProperty()
  round: number;

  /** Interviews of this round that were completed or a no-show. */
  @ApiProperty()
  decided: number;

  @ApiProperty()
  noShows: number;

  /** No-shows as a percentage of `decided`, one decimal; null when none was decided. */
  @ApiProperty({ type: Number, nullable: true })
  noShowPercent: number | null;
}

/** A dropped candidate count for one reason of the catalog, or for no reason. */
export class DropoutReason {
  /** The catalog reason; null for drops with no reason. */
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  reasonId: string | null;

  /** The reason's label; null for drops with no reason (the web words it). */
  @ApiProperty({ type: String, nullable: true })
  label: string | null;

  @ApiProperty()
  count: number;

  /** Share of all drops in the window, one decimal. */
  @ApiProperty({ type: Number })
  percent: number;
}

/** Where candidates left the pipeline: drops by the stage they dropped from. */
export class DropoutStage {
  @ApiProperty({ enum: STAGES })
  stage: Stage;

  @ApiProperty()
  count: number;

  /** Share of all drops in the window, one decimal. */
  @ApiProperty({ type: Number })
  percent: number;
}

/** No-shows of interviews in the window, and what rescheduling did to them. */
export class NoShowSummary {
  /** Interviews in the window that were completed or a no-show: the base of every no-show percent. */
  @ApiProperty()
  decided: number;

  @ApiProperty()
  noShows: number;

  @ApiProperty({ type: Number, nullable: true })
  noShowPercent: number | null;

  /** Interviews in the window cancelled, not counted as decided. */
  @ApiProperty()
  cancelled: number;

  /** Decided interviews never moved to a new time. */
  @ApiProperty()
  notRescheduledDecided: number;

  /** Decided interviews whose time was moved at least once. */
  @ApiProperty()
  rescheduledDecided: number;

  @ApiProperty()
  rescheduledNoShows: number;

  @ApiProperty({ type: Number, nullable: true })
  rescheduledNoShowPercent: number | null;

  /** No-show percent of decided interviews that were never moved; compare with the rescheduled one. */
  @ApiProperty({ type: Number, nullable: true })
  notRescheduledNoShowPercent: number | null;

  /** Time moves per decided interview that was moved, one decimal; null when none was. */
  @ApiProperty({ type: Number, nullable: true })
  movesPerRescheduled: number | null;

  @ApiProperty({ type: [NoShowRound] })
  rounds: NoShowRound[];
}

/** `GET /reports/dropouts`: no-shows, dropout reasons and where candidates leave, inside the caller's scope. */
export class DropoutsResponse {
  @ApiProperty({ type: String, format: 'date' })
  from: string;

  @ApiProperty({ type: String, format: 'date' })
  to: string;

  @ApiProperty({ type: String, format: 'date-time' })
  generatedAt: string;

  @ApiProperty({ type: NoShowSummary })
  noShows: NoShowSummary;

  /** Candidates dropped in the window and still dropped, each counted once. */
  @ApiProperty()
  dropped: number;

  /** Most common first. */
  @ApiProperty({ type: [DropoutReason] })
  reasons: DropoutReason[];

  /** In pipeline order; stages nobody dropped from are left out. */
  @ApiProperty({ type: [DropoutStage] })
  leakage: DropoutStage[];
}
