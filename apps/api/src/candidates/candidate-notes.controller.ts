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
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CANDIDATE_NOTE_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { CandidateNotesService } from './candidate-notes.service.js';
import {
  CandidateNotePage,
  CandidateNoteResponse,
} from './dto/candidate-note.response.js';
import { CreateCandidateNoteDto } from './dto/create-candidate-note.dto.js';

/**
 * A candidate's notes (T-793, F-030, D-TBD). Team Leads and Recruiters only, on candidates in their
 * data scope: out of scope is 404, any other role is 403.
 */
@Controller('candidates/:candidateId/notes')
@Roles(...CANDIDATE_NOTE_ROLES)
export class CandidateNotesController {
  constructor(private readonly notes: CandidateNotesService) {}

  @Get()
  @ApiOkResponse({ type: CandidateNotePage })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  list(
    @CurrentUser() user: SessionUser,
    @Param('candidateId', ParseUUIDPipe) candidateId: string,
    @Query() query: PaginationQuery,
  ): Promise<CandidateNotePage> {
    return this.notes.list(user, candidateId, query);
  }

  @Post()
  @ApiCreatedResponse({ type: CandidateNoteResponse })
  @ApiBadRequestResponse({ description: 'Empty or too long.' })
  @ApiNotFoundResponse({
    description: 'Not found, outside your scope, or archived.',
  })
  add(
    @CurrentUser() user: SessionUser,
    @Param('candidateId', ParseUUIDPipe) candidateId: string,
    @Body() body: CreateCandidateNoteDto,
  ): Promise<CandidateNoteResponse> {
    return this.notes.add(user, candidateId, body);
  }
}
