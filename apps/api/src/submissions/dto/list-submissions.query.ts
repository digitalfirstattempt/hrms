import {
  APPLICATION_CALL_STATUS_FILTERS,
  type ApplicationCallStatusFilter,
  CUSTOM_STAGE_BASE,
  POSITION_OUTCOMES,
  POST_INTERVIEW_STATUSES,
  STAGES,
  SUBMISSION_ORIGINS,
  SUBMISSION_STATUSES,
  type PositionOutcome,
  type PostInterviewStatus,
  type Stage,
  type SubmissionOrigin,
  type SubmissionStatus,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsUUID,
  ValidateIf,
} from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

const toBoolean = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;

/**
 * `q` matches the candidate's name, the requirement's title or the client's name (any case).
 * `stage` gives one board column (`customStageId` one of its columns, `none` the base one, T-2456); `status` keeps one status within a stage (T-1904). `candidateId` gives one candidate's submissions (T-038), `clientId` one client's and `requirementId` one job's (T-2465).
 * `origin` keeps vendor-sent (`VENDOR`: the candidate has a vendor) or staff (`STAFF`) submissions (T-2339, D-22339).
 * With `origin=VENDOR` the list is the Partner applications page (its own, wider scope, D-22486); `pipeline=true` keeps the
 * caller's pipeline scope instead, so the board's source filter only narrows the board (T-2508, D-22508d).
 * `callStatus` keeps partner applications with that latest call status, `none` the ones nobody has called (T-2474),
 * without the finished ones (Joined, Dropped) unless `stage` asks for them (T-2530: the sidebar badge is this total); it
 * applies only with `origin=VENDOR`.
 * `outcome` keeps one position-count bucket (`aligned`, `selected`, `rejected`, `joined`) by the same rule as the
 * requirement's counts (T-2493, D-22493); with `requirementId` the total equals that count.
 * `needsJoining=true` gives the selected candidates with no joining date the caller may schedule one for (T-2486ab).
 * Most recently changed first.
 */
export class ListSubmissionsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: STAGES })
  @IsOptional()
  @IsIn(STAGES, { message: 'Choose a valid stage.' })
  stage?: Stage;

  @ApiPropertyOptional({ enum: SUBMISSION_STATUSES })
  @IsOptional()
  @IsIn(SUBMISSION_STATUSES, { message: 'Choose a valid status.' })
  status?: SubmissionStatus;

  /** The post-interview outcome (T-2469, D-22469), apart from the stage. */
  @ApiPropertyOptional({ enum: POST_INTERVIEW_STATUSES })
  @IsOptional()
  @IsIn(POST_INTERVIEW_STATUSES, {
    message: 'Choose a valid post-interview status.',
  })
  postInterviewStatus?: PostInterviewStatus;

  /** One board column inside `stage` (T-2456, D-22456): a custom stage's id, or `none` for the base column. */
  @ApiPropertyOptional({
    type: String,
    description: 'A custom stage id, or `none` for the base column.',
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== CUSTOM_STAGE_BASE)
  @IsUUID('all', { message: 'Choose a valid custom stage.' })
  customStageId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid candidate.' })
  candidateId?: string;

  /** One client's submissions, through the requirement (T-2465). */
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid client.' })
  clientId?: string;

  /** One requirement's submissions (T-2465). */
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid requirement.' })
  requirementId?: string;

  /** One position-count bucket (T-2493, D-22493): the rule of the requirement's Aligned / Selected / Rejected / Joined counts. */
  @ApiPropertyOptional({ enum: POSITION_OUTCOMES })
  @IsOptional()
  @IsIn(POSITION_OUTCOMES, { message: 'Choose a valid outcome.' })
  outcome?: PositionOutcome;

  @ApiPropertyOptional({ enum: SUBMISSION_ORIGINS })
  @IsOptional()
  @IsIn(SUBMISSION_ORIGINS, { message: 'Choose a valid source.' })
  origin?: SubmissionOrigin;

  /** `true` keeps the caller's pipeline scope with `origin=VENDOR` too (T-2508): a filter on the board never adds rows. */
  @ApiPropertyOptional({ type: Boolean })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean({ message: 'pipeline must be true or false.' })
  pipeline?: boolean;

  /**
   * `true` gives only candidates at Selected with no joining date yet, in the scope that may add one (`joiningWorkScope`):
   * a Team Lead who owns the client's onboarding gets a vendor's candidate here too (T-2486ab, D-22486a line 4).
   */
  @ApiPropertyOptional({ type: Boolean })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean({ message: 'needsJoining must be true or false.' })
  needsJoining?: boolean;

  /** The latest call status of a partner application (T-2474, D-22474); only read with `origin=VENDOR`. */
  @ApiPropertyOptional({
    enum: APPLICATION_CALL_STATUS_FILTERS,
    description:
      'Only partner applications whose latest call status is this one; `none` keeps the ones nobody has called yet (T-2474), without Joined and Dropped rows unless `stage` asks for one (T-2530). Ignored without `origin=VENDOR`.',
  })
  @IsOptional()
  @IsIn(APPLICATION_CALL_STATUS_FILTERS, {
    message: 'Choose a call status to filter by.',
  })
  callStatus?: ApplicationCallStatusFilter;
}
