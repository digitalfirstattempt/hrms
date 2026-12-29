import {
  INTERVIEW_OUTCOME_FILTERS,
  INTERVIEW_PHASES,
  INTERVIEW_RESULT_FILTERS,
  INTERVIEW_STATUSES,
  INTERVIEW_TAB_STATUSES,
  INTERVIEW_WHEN,
  POST_INTERVIEW_STATUSES,
  type InterviewOutcomeFilter,
  type InterviewPhase,
  type InterviewResultFilter,
  type InterviewStatus,
  type InterviewTabStatus,
  type InterviewWhen,
  type PostInterviewStatus,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional, PickType } from '@nestjs/swagger';
import { IsIn, IsISO8601, IsOptional, IsUUID, Matches } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** Line-up sheet kinds (T-1648): Fresh was never moved, Rescheduled was moved at least once. */
export const INTERVIEW_LINEUPS = ['FRESH', 'RESCHEDULED'] as const;
export type InterviewLineup = (typeof INTERVIEW_LINEUPS)[number];

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * `q` matches the candidate's name, the job title or the client's name. `from` and `to` are
 * India days (`YYYY-MM-DD`, both included). Without `when`, newest first.
 */
export class ListInterviewsQuery extends PaginationQuery {
  /** Today: the India day. Upcoming: from now, soonest first. Past: before now, latest first. */
  @ApiPropertyOptional({ enum: INTERVIEW_WHEN })
  @IsOptional()
  @IsIn(INTERVIEW_WHEN, { message: 'Choose today, upcoming or past.' })
  when?: InterviewWhen;

  @ApiPropertyOptional({ enum: INTERVIEW_STATUSES })
  @IsOptional()
  @IsIn(INTERVIEW_STATUSES, { message: 'Choose a valid status.' })
  status?: InterviewStatus;

  /**
   * The dashboard donut's segments (T-776, D-107): Scheduled and No show by status, Completed and
   * Selected split by the candidate's stage. Cancelled interviews match none.
   * ALL is every segment: each round that was not cancelled (T-2507).
   */
  @ApiPropertyOptional({ enum: INTERVIEW_OUTCOME_FILTERS })
  @IsOptional()
  @IsIn(INTERVIEW_OUTCOME_FILTERS, { message: 'Choose a valid outcome.' })
  outcome?: InterviewOutcomeFilter;

  /**
   * The interview tracker's result filter (T-2332, FLOW-033 and FLOW-034): Selected, Rejected, Not
   * interested or Hold (a Completed interview with that result), or Pending (Scheduled, past, no result).
   */
  @ApiPropertyOptional({ enum: INTERVIEW_RESULT_FILTERS })
  @IsOptional()
  @IsIn(INTERVIEW_RESULT_FILTERS, { message: 'Choose a valid result.' })
  result?: InterviewResultFilter;

  /**
   * Before attendance (Scheduled or No show: the Interviews tab, T-2470) or attended (Completed: the
   * post-interview rows). Cancelled rounds are in neither.
   */
  @ApiPropertyOptional({ enum: INTERVIEW_PHASES })
  @IsOptional()
  @IsIn(INTERVIEW_PHASES, { message: 'Choose before or after attendance.' })
  phase?: InterviewPhase;

  /**
   * The Interviews tab (T-2470): Scheduled (never moved), Rescheduled (Scheduled, moved at least
   * once) or Not attended (No show), and Cancelled (T-2560): the latest cancelled round of a candidate with no other
   * round, not on Lineups and not dropped. Send Cancelled without `phase`, which leaves it out.
   */
  @ApiPropertyOptional({ enum: INTERVIEW_TAB_STATUSES })
  @IsOptional()
  @IsIn(INTERVIEW_TAB_STATUSES, {
    message: 'Choose scheduled, rescheduled, not attended or cancelled.',
  })
  preAttendance?: InterviewTabStatus;

  /** The submission's post-interview outcome (T-2469, D-22469). */
  @ApiPropertyOptional({ enum: POST_INTERVIEW_STATUSES })
  @IsOptional()
  @IsIn(POST_INTERVIEW_STATUSES, {
    message: 'Choose a valid post-interview status.',
  })
  postInterviewStatus?: PostInterviewStatus;

  @ApiPropertyOptional({ enum: INTERVIEW_LINEUPS })
  @IsOptional()
  @IsIn(INTERVIEW_LINEUPS, { message: 'Choose fresh or rescheduled.' })
  lineup?: InterviewLineup;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a candidate from the pipeline.' })
  submissionId?: string;

  /** One candidate's interviews across their submissions (the candidate profile, T-809). */
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a candidate.' })
  candidateId?: string;

  @ApiPropertyOptional({ example: '2026-10-01' })
  @IsOptional()
  @Matches(DAY, { message: 'Enter the first day as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real first day.' })
  from?: string;

  @ApiPropertyOptional({ example: '2026-10-31' })
  @IsOptional()
  @Matches(DAY, { message: 'Enter the last day as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real last day.' })
  to?: string;
}

/** `GET /interviews/counts`: the filters of the open list that its status tab counts take (T-2377a). The KPI cards ignore them. */
export class InterviewCountsQuery extends PickType(ListInterviewsQuery, [
  'when',
  'q',
  'outcome',
  'from',
  'to',
] as const) {}

/**
 * What the line-up breakdown groups by (T-1752): recruiter, client or job; or, for the daily and weekly
 * report (T-2060), the India day or the week (from Monday) of the line-up.
 */
export const LINEUP_BREAKDOWN_BY = [
  'RECRUITER',
  'CLIENT',
  'JOB',
  'DAY',
  'WEEK',
] as const;
export type LineupBreakdownBy = (typeof LINEUP_BREAKDOWN_BY)[number];

/** `GET /interviews/lineup/breakdown`: the list filters plus the grouping. */
export class LineupBreakdownQuery extends ListInterviewsQuery {
  @ApiProperty({ enum: LINEUP_BREAKDOWN_BY })
  @IsIn(LINEUP_BREAKDOWN_BY, {
    message: 'Choose recruiter, client, job, day or week.',
  })
  by: LineupBreakdownBy;
}
