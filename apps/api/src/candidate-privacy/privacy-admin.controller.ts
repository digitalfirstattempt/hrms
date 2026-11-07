import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CANDIDATE_PRIVACY_ADMIN_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import {
  ListPrivacyRequestsQuery,
  ResolvePrivacyRequestDto,
} from './dto/privacy-request.dto.js';
import {
  CandidateDataExportResponse,
  PrivacyRequestPage,
  PrivacyRequestResponse,
  PrivacyReviewPage,
} from './dto/privacy-request.response.js';
import { PrivacyRequestsService } from './privacy-requests.service.js';

/** The Owner's privacy queue, data export, resolution and review list (T-839, F-106, D-262, D-263). Everyone else is 403. */
@Controller('privacy')
@Roles(...CANDIDATE_PRIVACY_ADMIN_ROLES)
@ApiForbiddenResponse({ description: 'Only the Owner.' })
export class PrivacyAdminController {
  constructor(private readonly requests: PrivacyRequestsService) {}

  @Get('requests')
  @ApiOkResponse({ type: PrivacyRequestPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListPrivacyRequestsQuery,
  ): Promise<PrivacyRequestPage> {
    return this.requests.listAll(user, query);
  }

  @Get('requests/:id/export')
  @ApiOkResponse({ type: CandidateDataExportResponse })
  @ApiBadRequestResponse({ description: 'Not an access request.' })
  @ApiNotFoundResponse({ description: 'No such request.' })
  @ApiConflictResponse({ description: 'The candidate was erased.' })
  exportData(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CandidateDataExportResponse> {
    return this.requests.exportData(user, id);
  }

  @Post('requests/:id/complete')
  @HttpCode(200)
  @ApiOkResponse({ type: PrivacyRequestResponse })
  @ApiNotFoundResponse({ description: 'No such request.' })
  @ApiConflictResponse({ description: 'Already resolved.' })
  complete(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ResolvePrivacyRequestDto,
  ): Promise<PrivacyRequestResponse> {
    return this.requests.complete(user, id, body);
  }

  @Post('requests/:id/reject')
  @HttpCode(200)
  @ApiOkResponse({ type: PrivacyRequestResponse })
  @ApiBadRequestResponse({ description: 'No reason given.' })
  @ApiNotFoundResponse({ description: 'No such request.' })
  @ApiConflictResponse({ description: 'Already resolved.' })
  reject(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ResolvePrivacyRequestDto,
  ): Promise<PrivacyRequestResponse> {
    return this.requests.reject(user, id, body);
  }

  @Get('review')
  @ApiOkResponse({ type: PrivacyReviewPage })
  review(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<PrivacyReviewPage> {
    return this.requests.reviewList(user, query);
  }
}
