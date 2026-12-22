import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { CandidateHistoryService } from './candidate-history.service.js';
import { CandidateHistoryPage } from './dto/candidate-history.response.js';

/**
 * A candidate's history (T-809, F-028): the stage log of all their submissions in one timeline,
 * with reassigns (T-2446c) and post-interview outcome changes (T-2504).
 * Open to the `candidates` `NavItem` roles; out of the caller's scope is 404.
 */
@Controller('candidates/:candidateId/history')
export class CandidateHistoryController {
  constructor(private readonly history: CandidateHistoryService) {}

  @Get()
  @RequirePermission('candidates', 'view')
  @ApiOkResponse({ type: CandidateHistoryPage })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  list(
    @CurrentUser() user: SessionUser,
    @Param('candidateId', ParseUUIDPipe) candidateId: string,
    @Query() query: PaginationQuery,
  ): Promise<CandidateHistoryPage> {
    return this.history.list(user, candidateId, query);
  }
}
