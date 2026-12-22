import {
  ALERT_KINDS,
  INTERVIEW_OUTCOMES,
  STAGES,
  type AlertKind,
  type InterviewOutcome,
  type Stage,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ContractsEnding } from '../../clients/dto/contracts-ending.response.js';

export const TARGET_SCOPES = ['OWN', 'CHAIN'] as const;
export type TargetScope = (typeof TARGET_SCOPES)[number];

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

/** One thing an alert lists under its count, with the page that opens it (T-785b). */
export class DashboardAlertItem {
  /** Id of the thing listed (an escalation), unique within the alert. */
  @ApiProperty()
  id: string;

  /** What it is, e.g. a client's name. */
  @ApiProperty()
  label: string;

  /** A line about it, e.g. the escalation note. */
  @ApiProperty()
  detail: string;

  @ApiProperty()
  href: string;
}

/** One alert or to-do: how many things wait, and the page that lists them (T-779). */
export class DashboardAlert {
  @ApiProperty({ enum: ALERT_KINDS })
  kind: AlertKind;

  /** What the count counts, e.g. "Invoices to raise". */
  @ApiProperty()
  label: string;

  /** How many, inside the caller's data scope. Zero is sent so a role sees every alert it has. */
  @ApiProperty()
  count: number;

  /** The page, filtered to exactly these items. */
  @ApiProperty()
  href: string;

  /** The newest few of the things counted, for the kinds that list them; the others send none. */
  @ApiPropertyOptional({ type: [DashboardAlertItem] })
  items?: DashboardAlertItem[];
}

/**
 * This month's targets against what was achieved (T-808, F-007): the Performance page's numbers for the
 * caller's own month, or summed over the people they set targets for. A target of 0 means none is set.
 */
export class DashboardTargets {
  /** `YYYY-MM`, this India month. */
  @ApiProperty({ type: String })
  month: string;

  /** `OWN` is the caller's own numbers (Recruiter, Team Lead); `CHAIN` is the sum over their recruiters (Owner, Manager). */
  @ApiProperty({ enum: TARGET_SCOPES })
  scope: TargetScope;

  /** For `CHAIN`: team leads are in the sum too, not only recruiters (while team leads have targets). */
  @ApiProperty()
  includesTeamLeads: boolean;

  @ApiProperty()
  submissions: number;

  @ApiProperty()
  submissionsTarget: number;

  /** Joinings by the one definition (live, at Joined, joining date in the month). */
  @ApiProperty()
  joinings: number;

  @ApiProperty()
  joiningsTarget: number;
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

  /**
   * The alerts and to-dos for the caller's role (T-779, F-011), in `ALERT_KINDS` order. Only kinds
   * the role can act on and whose page it can open; empty for a role with none.
   */
  @ApiProperty({ type: [DashboardAlert] })
  alerts: DashboardAlert[];

  /** Client contracts ending within a week (T-773). Only for the Owner and Managers; the widget hides when `total` is 0. */
  @ApiPropertyOptional({ type: ContractsEnding })
  contractsEnding?: ContractsEnding;

  /** Target against achievement for the month (T-808). Absent for Accounts and for a Team Lead while team leads have no targets. */
  @ApiPropertyOptional({ type: DashboardTargets })
  targets?: DashboardTargets;
}
