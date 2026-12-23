import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiForbiddenResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { VendorPortal, VendorSeatAllowed } from '../auth/audience.decorator.js';
import { CurrentVendor } from '../auth/current-vendor.decorator.js';
import type { VendorSession } from '../auth/vendor-session.js';
import { WebhookDeliveryService } from '../integrations/webhook-delivery.service.js';
import { CandidateResumeResponse } from '../candidates/dto/candidate-resume.response.js';
import type { UploadedResume } from '../candidates/resume-file.js';
import { ResumeUploadInterceptor } from '../candidates/resume-upload.interceptor.js';
import { VendorCapsResponse } from '../vendors/dto/vendor-caps.response.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { ListVendorLineupsQuery } from './dto/list-vendor-lineups.query.js';
import { ListVendorSubmissionsQuery } from './dto/list-vendor-submissions.query.js';
import { SetLineupRemarkDto } from '../submissions/dto/set-lineup-remark.dto.js';
import { VendorLineupPage } from './dto/vendor-lineups.response.js';
import { SubmitCandidateDto } from './dto/submit-candidate.dto.js';
import { SubmitToRequirementDto } from './dto/submit-to-requirement.dto.js';
import {
  VendorStatusHistoryPage,
  VendorSubmissionFormResponse,
  VendorSubmissionPage,
  VendorSubmissionResponse,
} from './dto/vendor-submission.response.js';
import { VendorPortalService } from './vendor-portal.service.js';

/**
 * The vendor portal's submissions (T-701, D-040). `@VendorPortal()` makes `SessionGuard` read the
 * vendor session instead of a staff one: a staff session gets 401 here, and a vendor session gets
 * 401 on every staff route. There are no roles; every query is limited to the signed-in vendor.
 */
@Controller('vendor-portal/submissions')
@VendorPortal()
@VendorSeatAllowed()
export class VendorPortalController {
  constructor(
    private readonly portal: VendorPortalService,
    private readonly webhooks: WebhookDeliveryService,
  ) {}

  /** The vendor's own submissions, newest first. */
  @Get()
  @ApiOkResponse({ type: VendorSubmissionPage })
  @ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
  list(
    @CurrentVendor() vendor: VendorSession,
    @Query() query: ListVendorSubmissionsQuery,
  ): Promise<VendorSubmissionPage> {
    return this.portal.list(vendor, query);
  }

  /** The vendor's own candidates after the interview, with its own payout (main login) (T-2471, D-22471). */
  @Get('lineups')
  @ApiOkResponse({ type: VendorLineupPage })
  @ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
  lineups(
    @CurrentVendor() vendor: VendorSession,
    @Query() query: ListVendorLineupsQuery,
  ): Promise<VendorLineupPage> {
    return this.portal.lineups(vendor, query);
  }

  /** The vendor's remark by reference on one of its own submissions (T-2471). */
  @Patch(':id/reference-remark')
  @HttpCode(204)
  @ApiNoContentResponse()
  @ApiBadRequestResponse({ description: 'The remark is too long.' })
  @ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
  @ApiNotFoundResponse({ description: 'Not found or not your submission.' })
  setReferenceRemark(
    @CurrentVendor() vendor: VendorSession,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SetLineupRemarkDto,
  ): Promise<void> {
    return this.portal.setReferenceRemark(vendor, id, body);
  }

  /** The vendor's own submission caps and what it holds against them (T-880, D-246). */
  @Get('limits')
  @ApiOkResponse({ type: VendorCapsResponse })
  @ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
  limits(@CurrentVendor() vendor: VendorSession): Promise<VendorCapsResponse> {
    return this.portal.limits(vendor);
  }

  /** The agency's own questions on the submit form (T-2511, D-22511). */
  @Get('form')
  @ApiOkResponse({ type: VendorSubmissionFormResponse })
  @ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
  form(
    @CurrentVendor() vendor: VendorSession,
  ): Promise<VendorSubmissionFormResponse> {
    return this.portal.form(vendor);
  }

  /** The status history of one of the vendor's candidates, newest first (T-1903, D-1736). Read-only. */
  @Get(':id/status-history')
  @ApiOkResponse({ type: VendorStatusHistoryPage })
  @ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
  @ApiNotFoundResponse({ description: 'Not found or not your submission.' })
  statusHistory(
    @CurrentVendor() vendor: VendorSession,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<VendorStatusHistoryPage> {
    return this.portal.statusHistory(vendor, id, query);
  }

  /**
   * Vendors cannot schedule interviews (T-1903, D-1736, Excel ORG-045): First Attempt does. The route exists so the
   * refusal is the API's, whoever asks (main login or seat); it reads nothing and writes nothing.
   */
  @Post(':id/interviews')
  @ApiForbiddenResponse({ description: 'A vendor cannot schedule interviews.' })
  @ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
  scheduleInterview(): never {
    throw new ForbiddenException(
      'Vendors cannot schedule interviews. The agency schedules them.',
    );
  }

  /** Adds a candidate. Upload the resume with `PUT /:id/resume`, then `POST /:id/submit`. */
  @Post()
  @ApiCreatedResponse({ type: VendorSubmissionResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
  @ApiConflictResponse({
    description:
      'We already have a candidate with this phone number or email, or submissions are not available right now.',
  })
  async submit(
    @CurrentVendor() vendor: VendorSession,
    @Body() body: SubmitCandidateDto,
  ): Promise<VendorSubmissionResponse> {
    const saved = await this.portal.submit(vendor, body);
    // The response id is the new candidate's (T-989): announced after the add committed, like `POST /candidates`.
    await this.webhooks.emit(
      'candidate.created',
      { candidateId: saved.id },
      vendor.agencyId,
    );
    return saved;
  }

  /**
   * Puts the candidate forward for an assigned requirement. 400 names the failed gate: missing
   * resume, experience, location, CTC or notice period, or a pre-screening answer (T-881, D-180).
   */
  @Post(':id/submit')
  @ApiCreatedResponse({ type: VendorSubmissionResponse })
  @ApiBadRequestResponse({
    description:
      'A quality gate failed, a pre-screening answer is missing or does not pass, a required answer to the client’s own questions is missing (`CLIENT_FIELDS_MISSING`) or does not fit (`CLIENT_FIELDS_INVALID`), or the requirement is not one of yours.',
  })
  @ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
  @ApiNotFoundResponse({ description: 'Not found or not your submission.' })
  @ApiConflictResponse({
    description:
      'Already in the pipeline for this requirement, a submission limit is reached, or submissions are not available right now.',
  })
  submitToRequirement(
    @CurrentVendor() vendor: VendorSession,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SubmitToRequirementDto,
  ): Promise<VendorSubmissionResponse> {
    return this.portal.submitToRequirement(vendor, id, body);
  }

  @Put(':id/resume')
  @UseInterceptors(ResumeUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    description: 'PDF, DOC or DOCX, at most 2 MB. Replaces the current resume.',
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiOkResponse({ type: CandidateResumeResponse })
  @ApiBadRequestResponse({
    description: 'No file, not a PDF/DOC/DOCX, or larger than 2 MB.',
  })
  @ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
  @ApiNotFoundResponse({ description: 'Not found or not your submission.' })
  uploadResume(
    @CurrentVendor() vendor: VendorSession,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedResume | undefined,
  ): Promise<CandidateResumeResponse> {
    return this.portal.uploadResume(vendor, id, file);
  }
}
