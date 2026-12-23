import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import {
  JOB_APPLICATION_MANAGE_ROLES,
  JOB_APPLICATION_READ_ROLES,
} from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Public } from '../auth/public.decorator.js';
import { Roles } from '../auth/roles.decorator.js';
import {
  RESUME_MIME_TYPES,
  type UploadedResume,
} from '../candidates/resume-file.js';
import { ParseOnboardingTokenPipe } from '../client-onboarding/onboarding-token.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { storedFileDownload } from '../common/stored-file-download.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { ApplyResumeInterceptor } from './apply-resume.interceptor.js';
import { JobApplyThrottleGuard } from './job-apply-throttle.guard.js';
import {
  ApplicationSourceCountsQuery,
  ApplyDto,
  ConvertAndSubmitDto,
  ListJobApplicationsQuery,
  SetCallStatusDto,
  SetRemarkDto,
} from './dto/job-applications.dto.js';
import {
  ApplicationSourceCountsResponse,
  ApplyLinkResponse,
  ApplyReceiptResponse,
  JobApplicationCallChangePage,
  JobApplicationPage,
  JobApplicationResponse,
  PublicJobResponse,
} from './dto/job-applications.response.js';
import { JobApplicationsService } from './job-applications.service.js';

const TOO_MANY =
  'Too many requests from this address. `Retry-After` gives the wait in seconds.';

/**
 * The public job page and its form (T-1645, D-1190): no session, the token in the path is all there is. Every
 * request is counted per IP first, on counters wide enough for a shared office address (T-1712). A closed, archived
 * or unknown job is one 404.
 */
@Public()
@UseGuards(JobApplyThrottleGuard)
@Controller('public/jobs/:token')
export class PublicJobsController {
  constructor(private readonly applications: JobApplicationsService) {}

  @Get()
  @ApiOkResponse({ type: PublicJobResponse })
  @ApiNotFoundResponse({ description: 'The job is not open for applications.' })
  @ApiTooManyRequestsResponse({ description: TOO_MANY })
  job(
    @Param('token', ParseOnboardingTokenPipe) token: string,
  ): Promise<PublicJobResponse> {
    return this.applications.publicJob(token);
  }

  /** JSON, or multipart with the same fields and an optional `resume` file (PDF, DOC or DOCX, 2 MB; T-1712). */
  @Post('apply')
  @UseInterceptors(ApplyResumeInterceptor)
  @ApiConsumes('application/json', 'multipart/form-data')
  @ApiCreatedResponse({ type: ApplyReceiptResponse })
  @ApiBadRequestResponse({
    description:
      'A field is invalid, or the resume is not a PDF/DOC/DOCX of at most 2 MB.',
  })
  @ApiNotFoundResponse({ description: 'The job is not open for applications.' })
  @ApiTooManyRequestsResponse({ description: TOO_MANY })
  apply(
    @Param('token', ParseOnboardingTokenPipe) token: string,
    @Body() body: ApplyDto,
    @UploadedFile() resume: UploadedResume | undefined,
  ): Promise<ApplyReceiptResponse> {
    return this.applications.apply(token, body, resume);
  }
}

/** Staff side: the apply link of a requirement, and the Applications tab. */
@Controller()
@ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
export class JobApplicationsController {
  constructor(private readonly applications: JobApplicationsService) {}

  /**
   * The caller's scope; `everyone=true` adds the agency's other applications as limited rows (T-2517, D-22517). Every other
   * route answers 404 for those.
   */
  @Get('job-applications')
  @Roles(...JOB_APPLICATION_READ_ROLES)
  @ApiOkResponse({ type: JobApplicationPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListJobApplicationsQuery,
  ): Promise<JobApplicationPage> {
    return this.applications.list(user, query);
  }

  /** Applications per source (FLOW-019). */
  @Get('job-applications/sources')
  @Roles(...JOB_APPLICATION_READ_ROLES)
  @ApiOkResponse({ type: ApplicationSourceCountsResponse })
  sources(
    @CurrentUser() user: SessionUser,
    @Query() query: ApplicationSourceCountsQuery,
  ): Promise<ApplicationSourceCountsResponse> {
    return this.applications.sourceCounts(user, query);
  }

  @Put('job-applications/:id/remark')
  @Roles(...JOB_APPLICATION_READ_ROLES)
  @ApiOkResponse({ type: JobApplicationResponse })
  remark(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SetRemarkDto,
  ): Promise<JobApplicationResponse> {
    return this.applications.setRemark(user, id, body);
  }

  /** Logs a call on the application (T-2472, D-22472); the first call also picks it for the caller (T-2473). */
  @Put('job-applications/:id/call-status')
  @Roles(...JOB_APPLICATION_READ_ROLES)
  @ApiOkResponse({ type: JobApplicationResponse })
  @ApiBadRequestResponse({
    description: 'Not one of the four call statuses, or the note is too long.',
  })
  callStatus(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SetCallStatusDto,
  ): Promise<JobApplicationResponse> {
    return this.applications.setCallStatus(user, id, body);
  }

  /** The calls logged on the application, newest first (T-2472). */
  @Get('job-applications/:id/call-log')
  @Roles(...JOB_APPLICATION_READ_ROLES)
  @ApiOkResponse({ type: JobApplicationCallChangePage })
  callLog(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<JobApplicationCallChangePage> {
    return this.applications.callLog(user, id, query);
  }

  /** Picks the application for the caller (T-2473): set once, 409 when somebody else picked it. */
  @Post('job-applications/:id/pick')
  @HttpCode(200)
  @Roles(...JOB_APPLICATION_READ_ROLES)
  @ApiOkResponse({ type: JobApplicationResponse })
  @ApiConflictResponse({ description: 'Somebody else already picked it.' })
  pick(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<JobApplicationResponse> {
    return this.applications.pick(user, id);
  }

  /** Turns the application into a candidate owned by the caller (T-1712). */
  @Post('job-applications/:id/convert')
  @HttpCode(200)
  @RequirePermission('candidates', 'create')
  @ApiOkResponse({ type: JobApplicationResponse })
  @ApiConflictResponse({
    description:
      'Already a candidate, or the phone or email belongs to a candidate.',
  })
  convert(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<JobApplicationResponse> {
    return this.applications.convert(user, id);
  }

  /**
   * Turns the application into a candidate owned by the caller, logs the Interested contact the caller confirms and
   * puts the candidate forward on the application's job, all or nothing (T-2095, D-2310).
   */
  @Post('job-applications/:id/convert-and-submit')
  @HttpCode(200)
  @RequirePermission('candidates', 'create')
  @ApiOkResponse({ type: JobApplicationResponse })
  @ApiBadRequestResponse({
    description:
      'Invalid input, the job is not open, a required pre-screening answer or required candidate field is missing, or a knockout is not met.',
  })
  @ApiConflictResponse({
    description:
      'Already a candidate, or the phone or email belongs to a candidate.',
  })
  convertAndSubmit(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ConvertAndSubmitDto,
  ): Promise<JobApplicationResponse> {
    return this.applications.convert(user, id, body);
  }

  @Get('job-applications/:id/resume')
  @Roles(...JOB_APPLICATION_READ_ROLES)
  @ApiProduces(...RESUME_MIME_TYPES)
  @ApiOkResponse({
    description: 'The resume sent with the form, as an attachment.',
    schema: { type: 'string', format: 'binary' },
  })
  async resume(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<StreamableFile> {
    return storedFileDownload(await this.applications.downloadResume(user, id));
  }

  @Post('job-applications/:id/view')
  @HttpCode(200)
  @Roles(...JOB_APPLICATION_READ_ROLES)
  @ApiOkResponse({ type: JobApplicationResponse })
  view(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<JobApplicationResponse> {
    return this.applications.markViewed(user, id);
  }

  @Get('requirements/:id/apply-link')
  @Roles(...JOB_APPLICATION_MANAGE_ROLES)
  @ApiOkResponse({ type: ApplyLinkResponse })
  link(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ApplyLinkResponse> {
    return this.applications.link(user, id);
  }

  @Post('requirements/:id/apply-link')
  @HttpCode(200)
  @Roles(...JOB_APPLICATION_MANAGE_ROLES)
  @ApiOkResponse({ type: ApplyLinkResponse })
  enable(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ApplyLinkResponse> {
    return this.applications.enable(user, id);
  }

  @Post('requirements/:id/apply-link/disable')
  @HttpCode(200)
  @Roles(...JOB_APPLICATION_MANAGE_ROLES)
  @ApiOkResponse({ type: ApplyLinkResponse })
  disable(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ApplyLinkResponse> {
    return this.applications.disable(user, id);
  }
}
