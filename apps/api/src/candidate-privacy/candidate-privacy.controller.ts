import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CANDIDATE_PRIVACY_LOG_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { ConsentService } from './consent.service.js';
import {
  ConsentEventPage,
  ConsentEventResponse,
  ConsentSummaryResponse,
} from './dto/consent.response.js';
import { CreateConsentDto } from './dto/create-consent.dto.js';
import { CreatePrivacyRequestDto } from './dto/privacy-request.dto.js';
import {
  PrivacyRequestPage,
  PrivacyRequestResponse,
} from './dto/privacy-request.response.js';
import { PrivacyRequestsService } from './privacy-requests.service.js';

/**
 * A candidate's consent and privacy requests, for everyone who sees the candidate (T-839, F-106, D-261, D-262). Out of
 * scope is 404, Accounts is 403.
 */
@Controller('candidates/:candidateId')
@Roles(...CANDIDATE_PRIVACY_LOG_ROLES)
export class CandidatePrivacyController {
  constructor(
    private readonly consent: ConsentService,
    private readonly requests: PrivacyRequestsService,
  ) {}

  @Get('consent')
  @ApiOkResponse({ type: ConsentSummaryResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  summary(
    @CurrentUser() user: SessionUser,
    @Param('candidateId', ParseUUIDPipe) candidateId: string,
  ): Promise<ConsentSummaryResponse> {
    return this.consent.summary(user, candidateId);
  }

  @Get('consent/events')
  @ApiOkResponse({ type: ConsentEventPage })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  events(
    @CurrentUser() user: SessionUser,
    @Param('candidateId', ParseUUIDPipe) candidateId: string,
    @Query() query: PaginationQuery,
  ): Promise<ConsentEventPage> {
    return this.consent.events(user, candidateId, query);
  }

  @Post('consent')
  @ApiCreatedResponse({ type: ConsentEventResponse })
  @ApiBadRequestResponse({ description: 'A value is missing or not allowed.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({
    description: 'Already recorded that way, or the candidate was erased.',
  })
  record(
    @CurrentUser() user: SessionUser,
    @Param('candidateId', ParseUUIDPipe) candidateId: string,
    @Body() body: CreateConsentDto,
  ): Promise<ConsentEventResponse> {
    return this.consent.record(user, candidateId, body);
  }

  @Get('privacy-requests')
  @ApiOkResponse({ type: PrivacyRequestPage })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  listRequests(
    @CurrentUser() user: SessionUser,
    @Param('candidateId', ParseUUIDPipe) candidateId: string,
    @Query() query: PaginationQuery,
  ): Promise<PrivacyRequestPage> {
    return this.requests.listForCandidate(user, candidateId, query);
  }

  @Post('privacy-requests')
  @ApiCreatedResponse({ type: PrivacyRequestResponse })
  @ApiBadRequestResponse({ description: 'A value is missing or not allowed.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({
    description:
      'An open request of that kind exists, or the candidate was erased.',
  })
  createRequest(
    @CurrentUser() user: SessionUser,
    @Param('candidateId', ParseUUIDPipe) candidateId: string,
    @Body() body: CreatePrivacyRequestDto,
  ): Promise<PrivacyRequestResponse> {
    return this.requests.create(user, candidateId, body);
  }
}
