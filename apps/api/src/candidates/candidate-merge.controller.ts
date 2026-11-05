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
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CANDIDATE_MERGE_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { CandidateMergeService } from './candidate-merge.service.js';
import {
  CandidateMergePage,
  CandidateMergeResponse,
  MergePreviewResponse,
} from './dto/candidate-merge.response.js';
import { MergeCandidatesDto } from './dto/merge-candidates.dto.js';
import { MergePreviewQuery } from './dto/merge-preview.query.js';

/** Candidate record merge (T-841, F-108, D-291 to D-293). Owner and Managers only. */
@Controller('candidates/:candidateId')
@Roles(...CANDIDATE_MERGE_ROLES)
export class CandidateMergeController {
  constructor(private readonly merges: CandidateMergeService) {}

  @Get('merge-preview')
  @ApiOkResponse({ type: MergePreviewResponse })
  @ApiBadRequestResponse({ description: 'The same candidate twice.' })
  @ApiForbiddenResponse({ description: 'Only the Owner and Managers merge.' })
  @ApiNotFoundResponse({
    description: 'A candidate is missing or outside your scope.',
  })
  preview(
    @CurrentUser() user: SessionUser,
    @Param('candidateId', ParseUUIDPipe) candidateId: string,
    @Query() query: MergePreviewQuery,
  ): Promise<MergePreviewResponse> {
    return this.merges.preview(user, candidateId, query.loserId);
  }

  @Post('merge')
  @ApiCreatedResponse({ type: CandidateMergeResponse })
  @ApiBadRequestResponse({
    description:
      'The duplicate or the reason is missing, or it is the same candidate.',
  })
  @ApiForbiddenResponse({ description: 'Only the Owner and Managers merge.' })
  @ApiNotFoundResponse({
    description: 'A candidate is missing or outside your scope.',
  })
  @ApiConflictResponse({
    description:
      'Something blocks the merge: an archived or erased record, a clashing submission, ticket or vendor, an open privacy request.',
  })
  merge(
    @CurrentUser() user: SessionUser,
    @Param('candidateId', ParseUUIDPipe) candidateId: string,
    @Body() body: MergeCandidatesDto,
  ): Promise<CandidateMergeResponse> {
    return this.merges.merge(user, candidateId, body);
  }

  @Get('merges')
  @ApiOkResponse({ type: CandidateMergePage })
  @ApiForbiddenResponse({
    description: 'Only the Owner and Managers read merges.',
  })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  list(
    @CurrentUser() user: SessionUser,
    @Param('candidateId', ParseUUIDPipe) candidateId: string,
    @Query() query: PaginationQuery,
  ): Promise<CandidateMergePage> {
    return this.merges.list(user, candidateId, query);
  }
}
