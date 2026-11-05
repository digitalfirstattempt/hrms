import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
} from '@nestjs/swagger';
import {
  CLIENT_ONBOARDING_ROLES,
  EMPLOYEE_DOCUMENT_MIME_TYPES,
} from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { storedFileDownload } from '../common/stored-file-download.js';
import {
  CreatedOnboardingInviteResponse,
  OnboardingInvitePage,
  OnboardingInviteResponse,
  OnboardingSubmissionPage,
  OnboardingSubmissionResponse,
} from './dto/onboarding.response.js';
import {
  ApproveOnboardingDto,
  CreateOnboardingInviteDto,
  ListOnboardingInvitesQuery,
  ListOnboardingSubmissionsQuery,
  RejectOnboardingDto,
} from './dto/staff.dto.js';
import { OnboardingInvitesService } from './onboarding-invites.service.js';
import { OnboardingSubmissionsService } from './onboarding-submissions.service.js';

/**
 * Staff side of client self-onboarding (T-830, F-097, D-315), Owner and Managers only. A Manager
 * reaches the links they issued and what came through them; the Owner everything (404 outside).
 */
@Controller('client-onboarding')
@Roles(...CLIENT_ONBOARDING_ROLES)
export class ClientOnboardingController {
  constructor(
    private readonly invites: OnboardingInvitesService,
    private readonly submissions: OnboardingSubmissionsService,
  ) {}

  @Post('invites')
  @ApiCreatedResponse({ type: CreatedOnboardingInviteResponse })
  createInvite(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateOnboardingInviteDto,
  ): Promise<CreatedOnboardingInviteResponse> {
    return this.invites.create(user, body);
  }

  @Get('invites')
  @ApiOkResponse({ type: OnboardingInvitePage })
  listInvites(
    @CurrentUser() user: SessionUser,
    @Query() query: ListOnboardingInvitesQuery,
  ): Promise<OnboardingInvitePage> {
    return this.invites.list(user, query);
  }

  @Post('invites/:id/revoke')
  @HttpCode(200)
  @ApiOkResponse({ type: OnboardingInviteResponse })
  @ApiNotFoundResponse({ description: 'Link not found or not yours.' })
  @ApiConflictResponse({ description: 'The link is already used or revoked.' })
  revokeInvite(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<OnboardingInviteResponse> {
    return this.invites.revoke(user, id);
  }

  @Get('submissions')
  @ApiOkResponse({ type: OnboardingSubmissionPage })
  listSubmissions(
    @CurrentUser() user: SessionUser,
    @Query() query: ListOnboardingSubmissionsQuery,
  ): Promise<OnboardingSubmissionPage> {
    return this.submissions.list(user, query);
  }

  @Get('submissions/:id')
  @ApiOkResponse({ type: OnboardingSubmissionResponse })
  @ApiNotFoundResponse({ description: 'Submission not found or not yours.' })
  findSubmission(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<OnboardingSubmissionResponse> {
    return this.submissions.findOne(user, id);
  }

  @Get('submissions/:id/documents/:documentId')
  @ApiProduces(...EMPLOYEE_DOCUMENT_MIME_TYPES)
  @ApiOkResponse({
    description: 'The document, as an attachment.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiNotFoundResponse({ description: 'Document not found or not yours.' })
  async download(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
  ): Promise<StreamableFile> {
    return storedFileDownload(
      await this.submissions.download(user, id, documentId),
    );
  }

  @Post('submissions/:id/approve')
  @HttpCode(200)
  @ApiOkResponse({ type: OnboardingSubmissionResponse })
  @ApiNotFoundResponse({ description: 'Submission not found or not yours.' })
  @ApiConflictResponse({ description: 'Already decided.' })
  approve(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ApproveOnboardingDto,
  ): Promise<OnboardingSubmissionResponse> {
    return this.submissions.approve(user, id, body);
  }

  @Post('submissions/:id/reject')
  @HttpCode(200)
  @ApiOkResponse({ type: OnboardingSubmissionResponse })
  @ApiNotFoundResponse({ description: 'Submission not found or not yours.' })
  @ApiConflictResponse({ description: 'Already decided.' })
  reject(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RejectOnboardingDto,
  ): Promise<OnboardingSubmissionResponse> {
    return this.submissions.reject(user, id, body);
  }
}
