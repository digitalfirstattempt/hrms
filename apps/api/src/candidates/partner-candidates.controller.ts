import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { SetPartnerCallStatusDto } from '../submissions/dto/set-partner-call-status.dto.js';
import { SubmissionCallChangePage } from '../submissions/dto/submission.response.js';
import { ListPartnerCandidatesQuery } from './dto/list-partner-candidates.query.js';
import {
  PartnerCandidatePage,
  PartnerCandidateResponse,
} from './dto/partner-candidate.response.js';
import { PartnerCandidatesService } from './partner-candidates.service.js';

/**
 * Vendor candidates on no job yet, the "No job yet" view of Partner applications (T-2543, D-22543). Same roles as that
 * page; rows follow `partnerCandidateScope` (out of scope = 404) and Accounts gets 403.
 */
@Controller('partner-candidates')
@Roles('BOSS', 'MANAGER', 'TL', 'RECRUITER')
export class PartnerCandidatesController {
  constructor(private readonly partnerCandidates: PartnerCandidatesService) {}

  @Get()
  @ApiOkResponse({ type: PartnerCandidatePage })
  @ApiForbiddenResponse({ description: 'Your role cannot see candidates.' })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListPartnerCandidatesQuery,
  ): Promise<PartnerCandidatePage> {
    return this.partnerCandidates.list(user, query);
  }

  /** The calls logged on the candidate, newest first. */
  @Get(':id/call-log')
  @ApiOkResponse({ type: SubmissionCallChangePage })
  @ApiNotFoundResponse({
    description: 'Not found, outside your scope, archived or on a job.',
  })
  callLog(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<SubmissionCallChangePage> {
    return this.partnerCandidates.callLog(user, id, query);
  }

  /** Logs a call; the same status again changes nothing. */
  @Put(':id/call-status')
  @ApiOkResponse({ type: PartnerCandidateResponse })
  @ApiBadRequestResponse({ description: 'Not one of the call statuses.' })
  @ApiNotFoundResponse({
    description: 'Not found, outside your scope or archived.',
  })
  @ApiConflictResponse({
    description: 'On a job already, or marked do not contact.',
  })
  setCallStatus(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SetPartnerCallStatusDto,
  ): Promise<PartnerCandidateResponse> {
    return this.partnerCandidates.setCallStatus(user, id, body);
  }
}
