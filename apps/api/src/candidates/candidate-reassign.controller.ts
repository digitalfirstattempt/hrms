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
import { CANDIDATE_REASSIGN_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { CandidateReassignService } from './candidate-reassign.service.js';
import {
  CandidateReassignResponse,
  ReassignCandidateDto,
  ReassignOptionPage,
  ReassignOptionsQuery,
} from './dto/reassign-candidate.dto.js';

/** Handing a candidate to another recruiter (T-2446, CH-09, D-22446). The Owner and Managers only. */
@Controller('candidates/:candidateId')
@Roles(...CANDIDATE_REASSIGN_ROLES)
export class CandidateReassignController {
  constructor(private readonly reassigns: CandidateReassignService) {}

  @Post('reassign')
  @HttpCode(200)
  @ApiOkResponse({ type: CandidateReassignResponse })
  @ApiBadRequestResponse({
    description:
      'REASSIGN_TARGET_INVALID: not an active person you may hand candidates to. REASSIGN_SAME_OWNER: they already own it.',
  })
  @ApiForbiddenResponse({
    description: 'Only the Owner and Managers reassign.',
  })
  @ApiNotFoundResponse({
    description: 'The candidate is missing, archived or outside your scope.',
  })
  @ApiConflictResponse({
    description: 'REASSIGN_OWNER_MOVED: someone else reassigned it just now.',
  })
  reassign(
    @CurrentUser() user: SessionUser,
    @Param('candidateId', ParseUUIDPipe) candidateId: string,
    @Body() body: ReassignCandidateDto,
  ): Promise<CandidateReassignResponse> {
    return this.reassigns.reassign(user, candidateId, body);
  }

  @Get('reassign-options')
  @ApiOkResponse({ type: ReassignOptionPage })
  @ApiForbiddenResponse({
    description: 'Only the Owner and Managers reassign.',
  })
  @ApiNotFoundResponse({
    description: 'The candidate is missing, archived or outside your scope.',
  })
  options(
    @CurrentUser() user: SessionUser,
    @Param('candidateId', ParseUUIDPipe) candidateId: string,
    @Query() query: ReassignOptionsQuery,
  ): Promise<ReassignOptionPage> {
    return this.reassigns.options(user, candidateId, query);
  }
}
