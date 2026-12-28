import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { attachmentDisposition } from '../common/content-disposition.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { SubmissionPrescreenResponse } from '../prescreening/dto/prescreen.response.js';
import { CreateSubmissionDto } from './dto/create-submission.dto.js';
import { DuplicateCheckQuery } from './dto/duplicate-check.query.js';
import { DuplicateCheckResponse } from './dto/duplicate-check.response.js';
import { ListSubmissionsQuery } from './dto/list-submissions.query.js';
import {
  ClientTrackerOptionsQuery,
  ClientTrackerQuery,
  ClientTrackerRequirementOptionsQuery,
  ExportClientTrackerQuery,
} from './dto/client-tracker.query.js';
import {
  ClientTrackerPage,
  ClientTrackerPersonPage,
  ClientTrackerRequirementOptionPage,
} from './dto/client-tracker.response.js';
import { ClientFormBasicsResponse } from './dto/client-form-basics.response.js';
import { UpdateClientAnswersDto } from './dto/update-client-answers.dto.js';
import { EditStageRemarkDto } from './dto/edit-stage-remark.dto.js';
import { MoveSubmissionDto } from './dto/move-submission.dto.js';
import { SetPostInterviewStatusDto } from './dto/set-post-interview-status.dto.js';
import { LineupsQuery } from './dto/lineups.query.js';
import { LineupPage } from './dto/lineups.response.js';
import { SetLineupRemarkDto } from './dto/set-lineup-remark.dto.js';
import { SetPartnerCallStatusDto } from './dto/set-partner-call-status.dto.js';
import {
  JoiningEmailPage,
  StageChangePage,
  EarlierAttemptPage,
  StageChangeResponse,
  StageRemarkEditPage,
  SubmissionCallChangePage,
  SubmissionPage,
  SubmissionResponse,
} from './dto/submission.response.js';
import { JoiningConfirmationService } from '../mail/joining-confirmation.service.js';
import { SelectedConfirmationService } from '../mail/selected-confirmation.service.js';
import { WebhookDeliveryService } from '../integrations/webhook-delivery.service.js';
import { ClientTrackerExportService } from './client-tracker-export.service.js';
import { ClientTrackerOptionsService } from './client-tracker-options.service.js';
import { SubmissionsService } from './submissions.service.js';

/**
 * The candidate pipeline (T-304, D-032), shown as the board inside Candidates. Open to the
 * `candidates` `NavItem` roles (Owner, Manager, TL, Recruiter); rows follow `submissionScope`
 * (out of scope = 404). Anyone who sees a submission may move it.
 */
@Controller('submissions')
@Roles('BOSS', 'MANAGER', 'TL', 'RECRUITER')
export class SubmissionsController {
  constructor(
    private readonly submissions: SubmissionsService,
    private readonly webhooks: WebhookDeliveryService,
    private readonly joiningMail: JoiningConfirmationService,
    private readonly selectedMail: SelectedConfirmationService,
    private readonly trackerOptions: ClientTrackerOptionsService,
    private readonly trackerExport: ClientTrackerExportService,
  ) {}

  @Get()
  @ApiOkResponse({ type: SubmissionPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListSubmissionsQuery,
  ): Promise<SubmissionPage> {
    return this.submissions.list(user, query);
  }

  /** Before putting a candidate forward: standing, joined and other live applications (T-1646). */
  @Get('duplicate-check')
  @ApiOkResponse({ type: DuplicateCheckResponse })
  @ApiBadRequestResponse({
    description: 'The candidate is not one of yours.',
  })
  duplicateCheck(
    @CurrentUser() user: SessionUser,
    @Query() query: DuplicateCheckQuery,
  ): Promise<DuplicateCheckResponse> {
    return this.submissions.duplicateCheck(user, query);
  }

  /** Aligned candidates with their client form answers, of one client or of every client in scope (T-2465, T-2492). Same scope as the list; under the Requirements permission, as its page is (T-2512). */
  @Get('client-tracker')
  @RequirePermission('requirements', 'view')
  @ApiOkResponse({ type: ClientTrackerPage })
  @ApiBadRequestResponse({ description: 'An invalid filter.' })
  clientTracker(
    @CurrentUser() user: SessionUser,
    @Query() query: ClientTrackerQuery,
  ): Promise<ClientTrackerPage> {
    return this.submissions.clientTracker(user, query);
  }

  /** The clients with a row in the caller's tracker, any job status (T-2503). */
  @Get('client-tracker/clients')
  @RequirePermission('requirements', 'view')
  @ApiOkResponse({ type: ClientTrackerPersonPage })
  trackerClients(
    @CurrentUser() user: SessionUser,
    @Query() query: ClientTrackerOptionsQuery,
  ): Promise<ClientTrackerPersonPage> {
    return this.trackerOptions.clients(user, query);
  }

  /** The jobs with a row in the caller's tracker, any status, of one client when asked (T-2503). */
  @Get('client-tracker/requirements')
  @RequirePermission('requirements', 'view')
  @ApiOkResponse({ type: ClientTrackerRequirementOptionPage })
  trackerRequirements(
    @CurrentUser() user: SessionUser,
    @Query() query: ClientTrackerRequirementOptionsQuery,
  ): Promise<ClientTrackerRequirementOptionPage> {
    return this.trackerOptions.requirements(user, query);
  }

  /** The people who aligned a candidate in the caller's tracker (T-2503). */
  @Get('client-tracker/owners')
  @RequirePermission('requirements', 'view')
  @ApiOkResponse({ type: ClientTrackerPersonPage })
  trackerOwners(
    @CurrentUser() user: SessionUser,
    @Query() query: ClientTrackerOptionsQuery,
  ): Promise<ClientTrackerPersonPage> {
    return this.trackerOptions.owners(user, query);
  }

  /** The vendors with a candidate in the caller's tracker (T-2512). */
  @Get('client-tracker/vendors')
  @RequirePermission('requirements', 'view')
  @ApiOkResponse({ type: ClientTrackerPersonPage })
  trackerVendors(
    @CurrentUser() user: SessionUser,
    @Query() query: ClientTrackerOptionsQuery,
  ): Promise<ClientTrackerPersonPage> {
    return this.trackerOptions.vendors(user, query);
  }

  /** The tracker's matches as one CSV (T-2512, D-22512), for who may export record lists elsewhere. Recorded as a read. */
  @Get('client-tracker/export')
  @RequirePermission(
    'report_builder',
    'export',
    { module: 'report_builder', action: 'view' },
    { module: 'requirements', action: 'view' },
  )
  @ApiProduces('text/csv')
  @ApiOkResponse({
    description:
      'Every row the same filters list, in the same order and columns, as a CSV attachment. The export is recorded.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiBadRequestResponse({
    description: 'An invalid filter, or too many rows to export.',
  })
  @ApiForbiddenResponse({ description: 'You cannot export the tracker.' })
  async exportClientTracker(
    @CurrentUser() user: SessionUser,
    @Query() query: ExportClientTrackerQuery,
  ): Promise<StreamableFile> {
    const file = await this.trackerExport.export(user, query);
    const bytes = Buffer.from(file.csv, 'utf8');
    return new StreamableFile(bytes, {
      type: 'text/csv; charset=utf-8',
      length: bytes.length,
      disposition: attachmentDisposition(file.fileName),
    });
  }

  /** The rows after the interview, with DOJ, emp ID, LWD, both remarks and payout (T-2471). Same scope as the list. */
  @Get('lineups')
  @ApiOkResponse({ type: LineupPage })
  @ApiBadRequestResponse({ description: 'An invalid filter.' })
  lineups(
    @CurrentUser() user: SessionUser,
    @Query() query: LineupsQuery,
  ): Promise<LineupPage> {
    return this.submissions.lineups(user, query);
  }

  @Get(':id')
  @ApiOkResponse({ type: SubmissionResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  findOne(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<SubmissionResponse> {
    return this.submissions.findOne(user, id);
  }

  /** The calls logged on a partner application, newest first (T-2474). Partner applications tab scope. */
  @Get(':id/call-log')
  @ApiOkResponse({ type: SubmissionCallChangePage })
  @ApiNotFoundResponse({
    description: 'Not a partner application, or outside your scope.',
  })
  callLog(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<SubmissionCallChangePage> {
    return this.submissions.callLog(user, id, query);
  }

  /** Logs a call on a partner application (T-2474, D-22474); the same status again changes nothing. */
  @Put(':id/call-status')
  @ApiOkResponse({ type: SubmissionResponse })
  @ApiBadRequestResponse({ description: 'Not one of the call statuses.' })
  @ApiForbiddenResponse({
    description:
      'Not its recruiter, not on its job and not the Owner or a Manager.',
  })
  @ApiNotFoundResponse({
    description: 'Not a partner application, or outside your scope.',
  })
  setCallStatus(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SetPartnerCallStatusDto,
  ): Promise<SubmissionResponse> {
    return this.submissions.setCallStatus(user, id, body);
  }

  @Get(':id/stage-changes')
  @ApiOkResponse({ type: StageChangePage })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  stageChanges(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<StageChangePage> {
    return this.submissions.stageChanges(user, id, query);
  }

  /** Stage log and remarks of earlier dropped attempts on the same job, newest first (T-1754, FLOW-023). */
  @Get(':id/earlier-attempts')
  @ApiOkResponse({ type: EarlierAttemptPage })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  earlierAttempts(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<EarlierAttemptPage> {
    return this.submissions.earlierAttempts(user, id, query);
  }

  /** The joining confirmation send history, newest first (T-1728). Same scope as the submission. */
  @Get(':id/joining-emails')
  @ApiOkResponse({ type: JoiningEmailPage })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  joiningEmails(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<JoiningEmailPage> {
    return this.submissions.joiningEmails(user, id, query);
  }

  /** The edit history of one stage-log remark (T-1640). */
  @Get(':id/stage-changes/:changeId/edits')
  @ApiOkResponse({ type: StageRemarkEditPage })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  stageRemarkEdits(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('changeId', ParseUUIDPipe) changeId: string,
    @Query() query: PaginationQuery,
  ): Promise<StageRemarkEditPage> {
    return this.submissions.stageRemarkEdits(user, id, changeId, query);
  }

  /** Edits a stage-log remark; the old text, editor, time and reason are kept in its history (T-1640). */
  @Patch(':id/stage-changes/:changeId')
  @ApiOkResponse({ type: StageChangeResponse })
  @ApiBadRequestResponse({
    description: 'No reason given, or the remark is unchanged.',
  })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  editStageRemark(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('changeId', ParseUUIDPipe) changeId: string,
    @Body() body: EditStageRemarkDto,
  ): Promise<StageChangeResponse> {
    return this.submissions.editStageRemark(user, id, changeId, body);
  }

  /** The candidate's known details the client form is filled from, read only, for whoever may fill it (T-2564, D-22564). */
  @Get(':id/client-answers')
  @ApiOkResponse({ type: ClientFormBasicsResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  clientFormBasics(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ClientFormBasicsResponse> {
    return this.submissions.clientFormBasics(user, id);
  }

  /** Fills or corrects the client form after the candidate was put forward (T-2465); the change goes in the candidate's notes. */
  @Patch(':id/client-answers')
  @ApiOkResponse({ type: SubmissionResponse })
  @ApiBadRequestResponse({
    description:
      'Invalid input, the candidate was dropped, the client has no form fields, the answers are unchanged, or a client field answer is missing (`CLIENT_FIELDS_MISSING`) or does not fit (`CLIENT_FIELDS_INVALID`), with its `fieldIds`.',
  })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  updateClientAnswers(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateClientAnswersDto,
  ): Promise<SubmissionResponse> {
    return this.submissions.updateClientAnswers(user, id, body);
  }

  /** The pre-screening answers and score (T-888, D-161). */
  @Get(':id/prescreen')
  @ApiOkResponse({ type: SubmissionPrescreenResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  prescreen(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<SubmissionPrescreenResponse> {
    return this.submissions.prescreen(user, id);
  }

  @Post()
  @ApiCreatedResponse({ type: SubmissionResponse })
  @ApiBadRequestResponse({
    description:
      'Invalid input, the candidate or requirement is not one of yours or not open, a required pre-screening answer is missing, a knockout is not met, or a client field answer is missing (`CLIENT_FIELDS_MISSING`) or does not fit (`CLIENT_FIELDS_INVALID`), with its `fieldIds`.',
  })
  @ApiConflictResponse({
    description:
      'The candidate is already in the pipeline for this requirement, has already joined, or their latest contact is not Interested (a vendor’s candidate needs none); or, with interviewAt, CLIENT_FIELDS_REQUIRED_FOR_INTERVIEW (fieldIds, details) when the client form is not filled.',
  })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateSubmissionDto,
  ): Promise<SubmissionResponse> {
    return this.submissions.createScreened(user, body, {
      requireInterested: true,
      askClientFields: true,
    });
  }

  /** The Lineups remark by reference (T-2471): the submission's owner only. */
  @Patch(':id/reference-remark')
  @ApiOkResponse({ type: SubmissionResponse })
  @ApiBadRequestResponse({ description: 'The remark is too long.' })
  @ApiForbiddenResponse({ description: 'You do not own this candidate.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  setReferenceRemark(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SetLineupRemarkDto,
  ): Promise<SubmissionResponse> {
    return this.submissions.setReferenceRemark(user, id, body);
  }

  /** The Lineups remark by manager (T-2471): the Owner and Managers only. */
  @Patch(':id/manager-remark')
  @Roles('BOSS', 'MANAGER')
  @ApiOkResponse({ type: SubmissionResponse })
  @ApiBadRequestResponse({ description: 'The remark is too long.' })
  @ApiForbiddenResponse({ description: 'Not a Manager or the Owner.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  setManagerRemark(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SetLineupRemarkDto,
  ): Promise<SubmissionResponse> {
    return this.submissions.setManagerRemark(user, id, body);
  }

  /** Sets where the candidate stands after an attended round (T-2469, D-22469); never moves the stage. */
  @Post(':id/post-interview-status')
  @HttpCode(200)
  @ApiOkResponse({ type: SubmissionResponse })
  @ApiBadRequestResponse({
    description: 'Invalid status, or the candidate is already at it.',
  })
  @ApiForbiddenResponse({
    description:
      'POST_INTERVIEW_NEEDS_APPROVAL: Selected and Rejected by a role that needs stage approval (Recruiter).',
  })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({ description: 'Someone else changed it meanwhile.' })
  setPostInterviewStatus(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SetPostInterviewStatusDto,
  ): Promise<SubmissionResponse> {
    return this.submissions.setPostInterview(user, id, body);
  }

  @Post(':id/move')
  @HttpCode(200)
  @ApiOkResponse({ type: SubmissionResponse })
  @ApiBadRequestResponse({
    description:
      'Invalid stage, the same stage, or Joined before the joining date is set.',
  })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({
    description:
      'Someone else moved it meanwhile, or (Proceed for interview, or a move past the interview that skips the booking) CLIENT_FIELDS_REQUIRED_FOR_INTERVIEW with fieldIds and details when the client form is not filled.',
  })
  async move(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: MoveSubmissionDto,
  ): Promise<SubmissionResponse> {
    const moved = await this.submissions.move(user, id, body);
    await this.webhooks.emit(
      'submission.stage_changed',
      {
        submissionId: moved.id,
        stage: moved.stage,
      },
      user.agencyId,
    );
    if (moved.stage === 'JOINED') await this.joiningMail.send(moved.id);
    if (moved.stage === 'SELECTED') await this.selectedMail.send(moved.id);
    return moved;
  }
}
