import {
  INTERVIEW_OUTCOMES,
  STAGES,
  type InterviewOutcome,
  type Stage,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ContractsEnding } from '../../clients/dto/contracts-ending.response.js';

export const TILE_UNITS = ['COUNT', 'PAISE'] as const;
export type TileUnit = (typeof TILE_UNITS)[number];

/** The India calendar windows the numbers cover. */
export class DashboardPeriods {
  /** Today's business day in India, `YYYY-MM-DD`. */
  @ApiProperty({ type: String, format: 'date' })
  today: string;

  /** Monday of this week, `YYYY-MM-DD`. */
  @ApiProperty({ type: String, format: 'date' })
  weekStart: string;

  /** First day of this month, `YYYY-MM-DD`. */
  @ApiProperty({ type: String, format: 'date' })
  monthStart: string;
}

/** One number on the dashboard, already computed for the caller's role and data scope. */
export class DashboardTile {
  /** Stable id of the KPI, e.g. `openRequirements`. */
  @ApiProperty()
  key: string;

  @ApiProperty()
  label: string;

  /** A count, or integer paise when `unit` is `PAISE`. */
  @ApiProperty()
  value: number;

  @ApiProperty({ enum: TILE_UNITS })
  unit: TileUnit;

  /** When set, `value` is a part of this total ("7 of 12 checked in"). */
  @ApiPropertyOptional()
  of?: number;

  /** An app page that lists what the tile counts, only when its filter exists. */
  @ApiPropertyOptional()
  href?: string;
}

export class PipelineStageCount {
  @ApiProperty({ enum: STAGES })
  stage: Stage;

  @ApiProperty()
  count: number;
}

export class InterviewOutcomeCount {
  @ApiProperty({ enum: INTERVIEW_OUTCOMES })
  outcome: InterviewOutcome;

  @ApiProperty()
  count: number;
}

/** `GET /dashboard`: the KPIs for the signed-in role. */
export class DashboardResponse {
  @ApiProperty({ type: String, format: 'date-time' })
  generatedAt: string;

  @ApiProperty({ type: DashboardPeriods })
  periods: DashboardPeriods;

  @ApiProperty({ type: [DashboardTile] })
  tiles: DashboardTile[];

  /** Live submissions in scope per stage, every stage in `STAGES` order. Absent for roles without pipeline access. */
  @ApiPropertyOptional({ type: [PipelineStageCount] })
  pipeline?: PipelineStageCount[];

  /**
   * Today's (India day) interviews by outcome for the donut (T-776, D-107): every outcome in
   * `INTERVIEW_OUTCOMES` order, cancelled interviews left out. Only for Owner and Manager.
   */
  @ApiPropertyOptional({ type: [InterviewOutcomeCount] })
  interviewOutcomes?: InterviewOutcomeCount[];

  /** Client contracts ending within a week (T-773). Only for the Owner and Managers; the widget hides when `total` is 0. */
  @ApiPropertyOptional({ type: ContractsEnding })
  contractsEnding?: ContractsEnding;
}
