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
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { WebhookDeliveryService } from '../integrations/webhook-delivery.service.js';
import { CandidatesService } from './candidates.service.js';
import {
  CandidateDuplicatesResponse,
  CandidatePage,
  CandidateResponse,
} from './dto/candidate.response.js';
import { CandidateResumeResponse } from './dto/candidate-resume.response.js';
import { ParsedResumeResponse } from './dto/parsed-resume.response.js';
import { storedFileDownload } from '../common/stored-file-download.js';
import { CheckDuplicatesQuery } from './dto/check-duplicates.query.js';
import { CreateCandidateDto } from './dto/create-candidate.dto.js';
import { ListCandidatesQuery } from './dto/list-candidates.query.js';
import { UpdateCandidateDto } from './dto/update-candidate.dto.js';
import { RESUME_MIME_TYPES, type UploadedResume } from './resume-file.js';
import { ResumeUploadInterceptor } from './resume-upload.interceptor.js';

/**
 * Candidates (T-301 resume, T-302 database, D-025). Open to the `candidates` `NavItem` roles
 * (Owner, Manager, TL, Recruiter) by default, through `@RequirePermission` (T-864e); rows are limited by `candidateScope` (out of scope = 404,
 * archived = 404 on writes). A new candidate is owned by the caller.
 */
@Controller('candidates')
export class CandidatesController {
  constructor(
    private readonly candidates: CandidatesService,
    private readonly webhooks: WebhookDeliveryService,
  ) {}

  @Get()
  @RequirePermission('candidates', 'view')
  @ApiOkResponse({ type: CandidatePage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListCandidatesQuery,
  ): Promise<CandidatePage> {
    return this.candidates.list(user, query);
  }

  @Get('duplicates')
  @RequirePermission('candidates', 'view')
  @ApiOkResponse({ type: CandidateDuplicatesResponse })
  @ApiBadRequestResponse({ description: 'No or invalid phone and email.' })
  checkDuplicates(
    @CurrentUser() user: SessionUser,
    @Query() query: CheckDuplicatesQuery,
  ): Promise<CandidateDuplicatesResponse> {
    return this.candidates.checkDuplicates(user, query);
  }

  @Get(':id')
  @RequirePermission('candidates', 'view')
  @ApiOkResponse({ type: CandidateResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  findOne(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CandidateResponse> {
    return this.candidates.findOne(user, id);
  }

  @Post()
  @RequirePermission('candidates', 'create')
  @ApiCreatedResponse({ type: CandidateResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiConflictResponse({
    description: 'Another candidate has this phone number or email.',
  })
  async create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateCandidateDto,
  ): Promise<CandidateResponse> {
    const created = await this.candidates.create(user, body);
    await this.webhooks.emit(
      'candidate.created',
      { candidateId: created.id },
      user.agencyId,
    );
    return created;
  }

  @Patch(':id')
  @RequirePermission('candidates', 'edit')
  @ApiOkResponse({ type: CandidateResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({
    description: 'Another candidate has this phone number or email.',
  })
  update(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateCandidateDto,
  ): Promise<CandidateResponse> {
    return this.candidates.update(user, id, body);
  }

  @Post(':id/archive')
  @RequirePermission('candidates', 'delete')
  @HttpCode(200)
  @ApiOkResponse({ type: CandidateResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CandidateResponse> {
    return this.candidates.archive(user, id);
  }

  @Post('resume-parse')
  @RequirePermission('candidates', 'create')
  @HttpCode(200)
  @UseInterceptors(ResumeUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    description:
      'PDF, DOC or DOCX, at most 2 MB. Read for name, phone, email, date of birth and gender; nothing is stored.',
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiOkResponse({ type: ParsedResumeResponse })
  @ApiBadRequestResponse({
    description: 'No file, not a PDF/DOC/DOCX, or larger than 2 MB.',
  })
  parseResume(
    @UploadedFile() file: UploadedResume | undefined,
  ): Promise<ParsedResumeResponse> {
    return this.candidates.parseResume(file);
  }

  @Put(':id/resume')
  @RequirePermission('candidates', 'edit')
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
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  uploadResume(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedResume | undefined,
  ): Promise<CandidateResumeResponse> {
    return this.candidates.uploadResume(user, id, file);
  }

  @Get(':id/resume')
  @RequirePermission('candidates', 'view')
  @ApiProduces(...RESUME_MIME_TYPES)
  @ApiOkResponse({
    description: 'The resume file, as an attachment.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiNotFoundResponse({
    description: 'Not found, outside your scope, or no resume.',
  })
  async downloadResume(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<StreamableFile> {
    const file = await this.candidates.downloadResume(user, id);
    return storedFileDownload(file);
  }
}
