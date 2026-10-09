import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Put,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConsumes,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { CandidatesService } from './candidates.service.js';
import { CandidateResumeResponse } from './dto/candidate-resume.response.js';
import {
  attachmentDisposition,
  RESUME_MIME_TYPES,
  type UploadedResume,
} from './resume-file.js';
import { ResumeUploadInterceptor } from './resume-upload.interceptor.js';

/**
 * Candidates (T-301; list, create and edit are T-302). Open to the `candidates` `NavItem`
 * roles (Owner, Manager, TL, Recruiter); rows are limited by `candidateScope`
 * (out of scope or archived = 404).
 */
@Controller('candidates')
@Roles('BOSS', 'MANAGER', 'TL', 'RECRUITER')
export class CandidatesController {
  constructor(private readonly candidates: CandidatesService) {}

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
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  uploadResume(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedResume | undefined,
  ): Promise<CandidateResumeResponse> {
    return this.candidates.uploadResume(user, id, file);
  }

  @Get(':id/resume')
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
    return new StreamableFile(file.stream, {
      type: file.mimeType,
      length: file.sizeBytes,
      disposition: attachmentDisposition(file.fileName),
    });
  }
}
