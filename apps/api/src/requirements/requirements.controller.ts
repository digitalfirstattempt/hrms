import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConsumes,
  ApiProduces,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiForbiddenResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { storedFileDownload } from '../common/stored-file-download.js';
import {
  RESUME_MIME_TYPES,
  type UploadedResume,
} from '../candidates/resume-file.js';
import { RequirementCommercialChangePage } from './dto/requirement-commercial-change.response.js';
import { JdFileUploadInterceptor } from './jd-file-upload.interceptor.js';
import { RequirementJdFileService } from './requirement-jd-file.service.js';
import { AssignmentChangePage } from './dto/assignment-change.response.js';
import {
  CreateRequirementCoverDto,
  ListRequirementCoversQuery,
  RequirementCoverPage,
  RequirementCoverResponse,
} from './dto/requirement-cover.dto.js';
import { AssignRequirementDto } from './dto/assign-requirement.dto.js';
import {
  BulkAssignRequirementDto,
  BulkUnassignRequirementDto,
} from './dto/bulk-assign-requirement.dto.js';
import {
  BulkAssignRequirementResponse,
  BulkUnassignRequirementResponse,
} from './dto/bulk-assign-requirement.response.js';
import { PermissionsService } from '../permissions/permissions.service.js';
import { CreateRequirementDto } from './dto/create-requirement.dto.js';
import { ListRequirementsQuery } from './dto/list-requirements.query.js';
import { RequirementChangePage } from './dto/requirement-change.response.js';
import { RejectRequirementDto } from './dto/reject-requirement.dto.js';
import { RequirementPipelineQuery } from './dto/requirement-pipeline.query.js';
import { RequirementPipelinePage } from './dto/requirement-pipeline.response.js';
import {
  RequirementJdFileResponse,
  RequirementPage,
  RequirementResponse,
} from './dto/requirement.response.js';
import {
  ListRequirementVendorResponsesQuery,
  RequirementVendorResponsePage,
} from './dto/requirement-vendor-response.dto.js';
import { SetVendorPublicationDto } from './dto/set-vendor-publication.dto.js';

import { VacancyInventoryQuery } from './dto/vacancy-inventory.query.js';
import { VacancyInventoryPage } from './dto/vacancy-inventory.response.js';
import { UpdateRequirementDto } from './dto/update-requirement.dto.js';
import { RequirementPipelineService } from './requirement-pipeline.service.js';
import { RequirementVendorResponsesService } from './requirement-vendor-responses.service.js';
import {
  RequirementPayoutTermChangePage,
  RequirementPayoutTermPage,
  RequirementPayoutTermResponse,
  SamePayoutTermResult,
  SetPayoutTermDto,
  SetSamePayoutTermDto,
} from './dto/requirement-payout-term.dto.js';
import { RequirementPayoutTermsService } from './requirement-payout-terms.service.js';
import { RequirementCoversService } from './requirement-covers.service.js';
import { RequirementReminderEmailResponse } from './dto/requirement-reminder-email.response.js';
import { RequirementReminderMailService } from './requirement-reminder-mail.service.js';
import {
  CreateRequirementStatusRequestDto,
  RequirementStatusRequestPage,
  RequirementStatusRequestResponse,
} from './dto/requirement-status-request.dto.js';
import { RequirementStatusRequestsService } from './requirement-status-requests.service.js';
import {
  CreateReplacementDaysRequestDto,
  ReplacementDaysRequestPage,
  ReplacementDaysRequestResponse,
} from './dto/replacement-days-request.dto.js';
import { RequirementReplacementDaysService } from './requirement-replacement-days.service.js';
import { RequirementsService } from './requirements.service.js';
import { VacancyInventoryService } from './vacancy-inventory.service.js';
import { RequirementClientOptionsService } from './requirement-client-options.service.js';
import { RequirementClientOptionPage } from './dto/requirement-client-option.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';

/**
 * Requirements (job openings) and who works on them (T-204, D-015). Reads follow the
 * `requirements` `NavItem` (Owner, Manager, TL, Recruiter). Owner and Manager add and edit;
 * Owner, Manager and TL assign. Rows are limited by `requirementScope` (out of scope = 404).
 * `feePaise` is in responses for the Owner, Managers and TLs only (T-206, D-022).
 */
@Controller('requirements')
export class RequirementsController {
  constructor(
    private readonly requirements: RequirementsService,
    private readonly covers: RequirementCoversService,
    private readonly reminderMail: RequirementReminderMailService,
    private readonly payoutTerms: RequirementPayoutTermsService,
    private readonly pipeline: RequirementPipelineService,
    private readonly inventory: VacancyInventoryService,
    private readonly vendorResponses: RequirementVendorResponsesService,
    private readonly statusRequestsService: RequirementStatusRequestsService,
    private readonly replacementDays: RequirementReplacementDaysService,
    private readonly jdFiles: RequirementJdFileService,
    private readonly permissions: PermissionsService,
    private readonly clientOptions: RequirementClientOptionsService,
  ) {}

  /** Adds or replaces the JD file (T-2151, FLOW-012). */
  @Put(':id/jd-file')
  @RequirePermission('requirements', 'edit')
  @UseInterceptors(JdFileUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    description:
      'PDF, DOC or DOCX, at most 2 MB. Replaces the current JD file.',
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiOkResponse({ type: RequirementJdFileResponse })
  @ApiBadRequestResponse({
    description: 'No file, not a PDF/DOC/DOCX, or larger than 2 MB.',
  })
  @ApiNotFoundResponse({
    description: 'Not found, archived or outside your scope.',
  })
  uploadJdFile(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedResume | undefined,
  ): Promise<RequirementJdFileResponse> {
    return this.jdFiles.upload(user, id, file);
  }

  @Get(':id/jd-file')
  @RequirePermission('requirements', 'view')
  @ApiProduces(...RESUME_MIME_TYPES)
  @ApiOkResponse({
    description: 'The JD file, as an attachment.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiNotFoundResponse({
    description: 'Not found, outside your scope, or no JD file.',
  })
  async downloadJdFile(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<StreamableFile> {
    return storedFileDownload(await this.jdFiles.download(user, id));
  }

  /** Removes the JD file without a replacement, with a change row (T-2151b, D-22151b). */
  @Delete(':id/jd-file')
  @HttpCode(204)
  @RequirePermission('requirements', 'edit')
  @ApiNoContentResponse()
  @ApiNotFoundResponse({
    description: 'Not found, archived, outside your scope, or no JD file.',
  })
  removeJdFile(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.jdFiles.remove(user, id);
  }

  /** The fee override's proposals and decisions (T-2151, D-2456); fee roles only, checked in the service. */
  @Get(':id/commercial-changes')
  @RequirePermission('requirements', 'view')
  @ApiOkResponse({ type: RequirementCommercialChangePage })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiForbiddenResponse({ description: 'Your role does not see the fee.' })
  commercialChanges(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<RequirementCommercialChangePage> {
    return this.requirements.commercialChanges(user, id, query);
  }

  /** Approve the JD's fee override: the Owner or the client's Manager, not the person who set it (D-2451). */
  @Post(':id/commercial/approve')
  @RequirePermission('requirements', 'approve')
  @HttpCode(200)
  @ApiOkResponse({ type: RequirementResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiForbiddenResponse({ description: 'You set these fee terms.' })
  @ApiConflictResponse({ description: 'Not waiting for approval.' })
  approveCommercial(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<RequirementResponse> {
    return this.requirements.decideCommercial(user, id, 'APPROVED', null);
  }

  /** Reject the JD's fee override with a reason; the client's terms keep applying (D-2451). */
  @Post(':id/commercial/reject')
  @RequirePermission('requirements', 'approve')
  @HttpCode(200)
  @ApiOkResponse({ type: RequirementResponse })
  @ApiBadRequestResponse({ description: 'A reason is required.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiForbiddenResponse({ description: 'You set these fee terms.' })
  @ApiConflictResponse({ description: 'Not waiting for approval.' })
  rejectCommercial(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RejectRequirementDto,
  ): Promise<RequirementResponse> {
    return this.requirements.decideCommercial(
      user,
      id,
      'REJECTED',
      body.reason,
    );
  }

  @Get()
  @RequirePermission('requirements', 'view')
  @ApiOkResponse({ type: RequirementPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListRequirementsQuery,
  ): Promise<RequirementPage> {
    return this.requirements.list(user, query);
  }

  /**
   * Vacancies (openings) by state, in total and per client (T-838, F-105, D-195). Rows follow
   * `requirementScope`. Declared before `:id` so `inventory` is not read as an id.
   */
  @Get('inventory')
  @RequirePermission('requirements', 'view')
  @ApiOkResponse({ type: VacancyInventoryPage })
  vacancyInventory(
    @CurrentUser() user: SessionUser,
    @Query() query: VacancyInventoryQuery,
  ): Promise<VacancyInventoryPage> {
    return this.inventory.inventory(user, query);
  }

  /**
   * The clients of Add to pipeline's client step (T-2459, D-22459): id and name of the clients with an open, approved
   * requirement in the caller's `requirementScope`, so a caller without `clients.view` still picks a client first.
   * Declared before `:id` so `client-options` is not read as an id.
   */
  @Get('client-options')
  @RequirePermission('requirements', 'view')
  @ApiOkResponse({ type: RequirementClientOptionPage })
  clientOptionsOf(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<RequirementClientOptionPage> {
    return this.clientOptions.options(user, query);
  }

  @Get(':id')
  @RequirePermission('requirements', 'view')
  @ApiOkResponse({ type: RequirementResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  findOne(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<RequirementResponse> {
    return this.requirements.findOne(user, id);
  }

  /**
   * The requirement's candidates by pipeline stage, with interviews, selection, joining and
   * (Owner, Manager) billing (T-794). Rows follow `submissionScope`; an archived requirement
   * still answers. Read-only.
   */
  @Get(':id/pipeline')
  @RequirePermission('requirements', 'view')
  @ApiOkResponse({ type: RequirementPipelinePage })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  pipelineOf(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: RequirementPipelineQuery,
  ): Promise<RequirementPipelinePage> {
    return this.pipeline.pipeline(user, id, query);
  }

  /** Who was put on and taken off the requirement, and by whom (T-208, D-062). */
  @Get(':id/assignment-changes')
  @RequirePermission('requirement_history', 'view', {
    module: 'requirements',
    action: 'view',
  })
  @ApiOkResponse({ type: AssignmentChangePage })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  assignmentChanges(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<AssignmentChangePage> {
    return this.requirements.assignmentChanges(user, id, query);
  }

  /**
   * Edits that changed the status, openings, priority or fee, and by whom (T-460, D-067). The
   * roles are the ones that see the fee and can open the requirement (`canSeeRequirementHistory`, checked in
   * the service: `@Roles` is ignored under `@RequirePermission`; T-1730).
   */
  @Get(':id/changes')
  @RequirePermission('requirement_history', 'view', {
    module: 'requirements',
    action: 'view',
  })
  @ApiOkResponse({ type: RequirementChangePage })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  changes(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<RequirementChangePage> {
    return this.requirements.changes(user, id, query);
  }

  @Post()
  @RequirePermission('requirements', 'create')
  @ApiCreatedResponse({ type: RequirementResponse })
  @ApiBadRequestResponse({
    description:
      'Invalid input or client, or a person or vendor you cannot send it to.',
  })
  @ApiForbiddenResponse({
    description:
      'People without the requirements assign permission, or vendors without the vendors assign permission.',
  })
  async create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateRequirementDto,
  ): Promise<RequirementResponse> {
    // Sending it on while adding it needs the same permissions as sending it later (T-2454, D-22454).
    if (
      (body.userIds?.length ?? 0) > 0 &&
      !(await this.permissions.can(user, 'requirements', 'assign'))
    ) {
      throw new ForbiddenException('You do not have permission to do this.');
    }
    const canShareVendors =
      (body.vendorIds?.length ?? 0) > 0 &&
      (await this.permissions.can(user, 'vendors', 'assign'));
    return this.requirements.create(user, body, undefined, canShareVendors);
  }

  @Patch(':id')
  @RequirePermission('requirements', 'edit')
  @ApiOkResponse({ type: RequirementResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  update(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateRequirementDto,
  ): Promise<RequirementResponse> {
    return this.requirements.update(user, id, body);
  }

  @Post(':id/archive')
  @RequirePermission('requirements', 'delete')
  @HttpCode(200)
  @ApiOkResponse({ type: RequirementResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<RequirementResponse> {
    return this.requirements.archive(user, id);
  }

  /** What vendors answered on this job: accepted, interested, declined (T-879, D-259). Rows follow `requirementScope`. */
  @Get(':id/vendor-responses')
  @RequirePermission('requirements', 'view')
  @ApiOkResponse({ type: RequirementVendorResponsePage })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  vendorResponsesOf(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListRequirementVendorResponsesQuery,
  ): Promise<RequirementVendorResponsePage> {
    return this.vendorResponses.list(user, id, query);
  }

  /** Publish to every active vendor, or withdraw (T-848, D-210). Owner and Manager, like editing. */
  @Post(':id/vendor-publication')
  @RequirePermission('requirements', 'edit')
  @HttpCode(200)
  @ApiOkResponse({ type: RequirementResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({ description: 'Already in that state.' })
  setVendorPublication(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SetVendorPublicationDto,
  ): Promise<RequirementResponse> {
    return this.requirements.setVendorPublication(user, id, body);
  }

  /** Ask for approval before release (T-837, D-234). Owner and Manager, like editing. */
  @Post(':id/submit-for-approval')
  @RequirePermission('requirements', 'edit')
  @HttpCode(200)
  @ApiOkResponse({ type: RequirementResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({ description: 'Not in a state that can be submitted.' })
  submitForApproval(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<RequirementResponse> {
    return this.requirements.submitForApproval(user, id);
  }

  /** Approve a requirement waiting for it: the Owner or the client's Manager, not the submitter (D-235). */
  @Post(':id/approve')
  @RequirePermission('requirements', 'approve')
  @HttpCode(200)
  @ApiOkResponse({ type: RequirementResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({ description: 'Not waiting for approval.' })
  approve(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<RequirementResponse> {
    return this.requirements.approve(user, id);
  }

  /** Reject it with a reason (D-235). */
  @Post(':id/reject')
  @RequirePermission('requirements', 'approve')
  @HttpCode(200)
  @ApiOkResponse({ type: RequirementResponse })
  @ApiBadRequestResponse({ description: 'A reason is required.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({ description: 'Not waiting for approval.' })
  reject(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RejectRequirementDto,
  ): Promise<RequirementResponse> {
    return this.requirements.reject(user, id, body);
  }

  /** Hold and close requests of one requirement with their decisions (T-1734, D-1734). */
  @Get(':id/status-requests')
  @RequirePermission('requirements', 'view')
  @ApiOkResponse({ type: RequirementStatusRequestPage })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  statusRequests(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<RequirementStatusRequestPage> {
    return this.statusRequestsService.list(user, id, query);
  }

  /** Ask the Owner to put the requirement On hold or Close it, with a reason (T-1734). Not for the Owner. */
  @Post(':id/status-requests')
  @RequirePermission('requirements', 'edit')
  @ApiCreatedResponse({ type: RequirementStatusRequestResponse })
  @ApiBadRequestResponse({
    description: 'Invalid input or the caller is the Owner.',
  })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({
    description: 'Already that status, or a request is already waiting.',
  })
  askStatus(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CreateRequirementStatusRequestDto,
  ): Promise<RequirementStatusRequestResponse> {
    return this.statusRequestsService.create(user, id, body);
  }

  /** The Owner approves: the status moves now (T-1734). */
  @Post(':id/status-requests/:requestId/approve')
  @RequirePermission('requirements', 'approve')
  @HttpCode(200)
  @ApiOkResponse({ type: RequirementStatusRequestResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({ description: 'Not waiting for the Owner.' })
  approveStatus(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('requestId', ParseUUIDPipe) requestId: string,
  ): Promise<RequirementStatusRequestResponse> {
    return this.statusRequestsService.approve(user, id, requestId);
  }

  /** The Owner rejects with a reason; the status stays (T-1734). */
  @Post(':id/status-requests/:requestId/reject')
  @RequirePermission('requirements', 'approve')
  @HttpCode(200)
  @ApiOkResponse({ type: RequirementStatusRequestResponse })
  @ApiBadRequestResponse({ description: 'A reason is required.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({ description: 'Not waiting for the Owner.' })
  rejectStatus(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Body() body: RejectRequirementDto,
  ): Promise<RequirementStatusRequestResponse> {
    return this.statusRequestsService.reject(user, id, requestId, body);
  }

  /** The person who asked withdraws a waiting request (T-1734). */
  @Post(':id/status-requests/:requestId/cancel')
  @RequirePermission('requirements', 'edit')
  @HttpCode(200)
  @ApiOkResponse({ type: RequirementStatusRequestResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({ description: 'Not waiting for the Owner.' })
  cancelStatus(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('requestId', ParseUUIDPipe) requestId: string,
  ): Promise<RequirementStatusRequestResponse> {
    return this.statusRequestsService.cancel(user, id, requestId);
  }

  /** A Team Lead's replacement days requests of one requirement with their decisions (T-1746, D-2360). */
  @Get(':id/replacement-days-requests')
  @RequirePermission('requirements', 'view')
  @ApiOkResponse({ type: ReplacementDaysRequestPage })
  @ApiForbiddenResponse({ description: 'A role that does not see the days.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  replacementDaysRequests(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<ReplacementDaysRequestPage> {
    return this.replacementDays.list(user, id, query);
  }

  /** A Team Lead asks the client's Manager or the Owner to change the replacement days, with a reason (T-1746). */
  @Post(':id/replacement-days-requests')
  @RequirePermission('requirements', 'view')
  @ApiCreatedResponse({ type: ReplacementDaysRequestResponse })
  @ApiBadRequestResponse({
    description: 'Invalid input, or the caller sets the days directly.',
  })
  @ApiForbiddenResponse({ description: 'Not a Team Lead.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({
    description: 'Already those days, or a request is already waiting.',
  })
  askReplacementDays(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CreateReplacementDaysRequestDto,
  ): Promise<ReplacementDaysRequestResponse> {
    return this.replacementDays.create(user, id, body);
  }

  /** The client's Manager or the Owner approves: the days change now (T-1746). */
  @Post(':id/replacement-days-requests/:requestId/approve')
  @RequirePermission('requirements', 'approve')
  @HttpCode(200)
  @ApiOkResponse({ type: ReplacementDaysRequestResponse })
  @ApiForbiddenResponse({ description: 'Not the Owner or a Manager.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({ description: 'Not waiting for a decision.' })
  approveReplacementDays(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('requestId', ParseUUIDPipe) requestId: string,
  ): Promise<ReplacementDaysRequestResponse> {
    return this.replacementDays.approve(user, id, requestId);
  }

  /** The client's Manager or the Owner rejects with a reason; the days stay (T-1746). */
  @Post(':id/replacement-days-requests/:requestId/reject')
  @RequirePermission('requirements', 'approve')
  @HttpCode(200)
  @ApiOkResponse({ type: ReplacementDaysRequestResponse })
  @ApiBadRequestResponse({ description: 'A reason is required.' })
  @ApiForbiddenResponse({ description: 'Not the Owner or a Manager.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({ description: 'Not waiting for a decision.' })
  rejectReplacementDays(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Body() body: RejectRequirementDto,
  ): Promise<ReplacementDaysRequestResponse> {
    return this.replacementDays.reject(user, id, requestId, body);
  }

  /** The Team Lead who asked withdraws a waiting request (T-1746). */
  @Post(':id/replacement-days-requests/:requestId/cancel')
  @RequirePermission('requirements', 'view')
  @HttpCode(200)
  @ApiOkResponse({ type: ReplacementDaysRequestResponse })
  @ApiForbiddenResponse({ description: 'Not the person who asked.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({ description: 'Not waiting for a decision.' })
  cancelReplacementDays(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('requestId', ParseUUIDPipe) requestId: string,
  ): Promise<ReplacementDaysRequestResponse> {
    return this.replacementDays.cancel(user, id, requestId);
  }

  @Post(':id/assignments')
  @RequirePermission('requirements', 'assign')
  @ApiCreatedResponse({ type: RequirementResponse })
  @ApiBadRequestResponse({ description: 'Not someone you can assign.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({ description: 'Already assigned.' })
  assign(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: AssignRequirementDto,
  ): Promise<RequirementResponse> {
    return this.requirements.assign(user, id, body);
  }

  /**
   * Sends the requirement to many team leads, recruiters and vendors at once (T-2445, D-22445). Vendors also need the
   * vendors assign permission (403 without it); one bad target refuses the whole request.
   */
  @Post(':id/assignments/bulk')
  @RequirePermission('requirements', 'assign')
  @HttpCode(200)
  @ApiOkResponse({ type: BulkAssignRequirementResponse })
  @ApiBadRequestResponse({
    description: 'Nothing chosen, or a target you cannot assign (code, ids).',
  })
  @ApiForbiddenResponse({
    description: 'Vendors without the vendors assign permission.',
  })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({ description: 'Changed at the same time; try again.' })
  async assignMany(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: BulkAssignRequirementDto,
  ): Promise<BulkAssignRequirementResponse> {
    const canShareVendors =
      (body.vendorIds?.length ?? 0) > 0 &&
      (await this.permissions.can(user, 'vendors', 'assign'));
    return this.requirements.assignMany(user, id, body, canShareVendors);
  }

  /** Takes many team leads, recruiters and vendors off the requirement at once (T-2454, D-22454). */
  @Post(':id/assignments/bulk-remove')
  @RequirePermission('requirements', 'assign')
  @HttpCode(200)
  @ApiOkResponse({ type: BulkUnassignRequirementResponse })
  @ApiBadRequestResponse({
    description: 'Nothing chosen, or a target you cannot remove (code, ids).',
  })
  @ApiForbiddenResponse({
    description: 'Vendors without the vendors assign permission.',
  })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  async unassignMany(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: BulkUnassignRequirementDto,
  ): Promise<BulkUnassignRequirementResponse> {
    const canShareVendors =
      (body.vendorIds?.length ?? 0) > 0 &&
      (await this.permissions.can(user, 'vendors', 'assign'));
    return this.requirements.unassignMany(user, id, body, canShareVendors);
  }

  @Delete(':id/assignments/:userId')
  @RequirePermission('requirements', 'assign')
  @ApiOkResponse({ type: RequirementResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  unassign(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
  ): Promise<RequirementResponse> {
    return this.requirements.unassign(user, id, userId);
  }

  @Get(':id/covers')
  @RequirePermission('requirements', 'assign')
  @ApiOkResponse({ type: RequirementCoverPage })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  listCovers(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListRequirementCoversQuery,
  ): Promise<RequirementCoverPage> {
    return this.covers.list(user, id, query);
  }

  @Post(':id/covers')
  @RequirePermission('requirements', 'assign')
  @ApiCreatedResponse({ type: RequirementCoverResponse })
  @ApiBadRequestResponse({ description: 'Dates or people not allowed.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({ description: 'Already assigned or already covered.' })
  createCover(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CreateRequirementCoverDto,
  ): Promise<RequirementCoverResponse> {
    return this.covers.create(user, id, body);
  }

  @Post(':id/covers/:coverId/cancel')
  @HttpCode(200)
  @RequirePermission('requirements', 'assign')
  @ApiOkResponse({ type: RequirementCoverResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({ description: 'Already finished.' })
  cancelCover(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('coverId', ParseUUIDPipe) coverId: string,
  ): Promise<RequirementCoverResponse> {
    return this.covers.cancel(user, id, coverId);
  }

  @Post(':id/email-reminder')
  @HttpCode(200)
  @RequirePermission('requirements', 'view')
  @ApiOkResponse({ type: RequirementReminderEmailResponse })
  @ApiForbiddenResponse({
    description: 'You are not assigned to this requirement now.',
  })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({
    description: 'Email is not set up, or nobody else is assigned.',
  })
  emailReminder(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<RequirementReminderEmailResponse> {
    return this.reminderMail.send(user, id);
  }

  @Get(':id/payout-terms')
  @RequirePermission('requirements', 'view')
  @ApiOkResponse({ type: RequirementPayoutTermPage })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  listPayoutTerms(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<RequirementPayoutTermPage> {
    return this.payoutTerms.list(user, id, query);
  }

  /** Who set, changed or cleared a payout term, newest first; Owner and Manager all, a Recruiter their own. */
  @Get(':id/payout-term-changes')
  @RequirePermission('requirements', 'view')
  @ApiOkResponse({ type: RequirementPayoutTermChangePage })
  @ApiForbiddenResponse({ description: 'Owner, Manager and Recruiter only.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  payoutTermChanges(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<RequirementPayoutTermChangePage> {
    return this.payoutTerms.changes(user, id, query);
  }

  @Put(':id/payout-terms/same')
  @RequirePermission('requirements', 'assign')
  @ApiOkResponse({ type: SamePayoutTermResult })
  @ApiBadRequestResponse({ description: 'Not a valid term, or nobody to set.' })
  @ApiForbiddenResponse({ description: 'Owner and Manager only.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  setSamePayoutTerm(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SetSamePayoutTermDto,
  ): Promise<SamePayoutTermResult> {
    return this.payoutTerms.setForAll(user, id, body);
  }

  @Put(':id/assignments/:userId/payout-term')
  @RequirePermission('requirements', 'assign')
  @ApiOkResponse({ type: RequirementPayoutTermResponse })
  @ApiBadRequestResponse({ description: 'Not a valid term, or not assigned.' })
  @ApiForbiddenResponse({ description: 'Owner and Manager only.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  setUserPayoutTerm(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() body: SetPayoutTermDto,
  ): Promise<RequirementPayoutTermResponse> {
    return this.payoutTerms.setForUser(user, id, userId, body);
  }

  @Delete(':id/assignments/:userId/payout-term')
  @HttpCode(204)
  @RequirePermission('requirements', 'assign')
  @ApiNoContentResponse()
  @ApiForbiddenResponse({ description: 'Owner and Manager only.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  clearUserPayoutTerm(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
  ): Promise<void> {
    return this.payoutTerms.clearForUser(user, id, userId);
  }

  @Put(':id/vendors/:vendorId/payout-term')
  @RequirePermission('requirements', 'assign')
  @ApiOkResponse({ type: RequirementPayoutTermResponse })
  @ApiBadRequestResponse({ description: 'Not a valid term, or not shared.' })
  @ApiForbiddenResponse({ description: 'Owner and Manager only.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  setVendorPayoutTerm(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('vendorId', ParseUUIDPipe) vendorId: string,
    @Body() body: SetPayoutTermDto,
  ): Promise<RequirementPayoutTermResponse> {
    return this.payoutTerms.setForVendor(user, id, vendorId, body);
  }

  @Delete(':id/vendors/:vendorId/payout-term')
  @HttpCode(204)
  @RequirePermission('requirements', 'assign')
  @ApiNoContentResponse()
  @ApiForbiddenResponse({ description: 'Owner and Manager only.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  clearVendorPayoutTerm(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('vendorId', ParseUUIDPipe) vendorId: string,
  ): Promise<void> {
    return this.payoutTerms.clearForVendor(user, id, vendorId);
  }
}
