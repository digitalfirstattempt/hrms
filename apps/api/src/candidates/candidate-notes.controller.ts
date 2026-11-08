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
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { CandidateNotesService } from './candidate-notes.service.js';
import {
  CandidateNotePage,
  CandidateNoteResponse,
} from './dto/candidate-note.response.js';
import { CreateCandidateNoteDto } from './dto/create-candidate-note.dto.js';

/**
 * A candidate's notes (T-793, F-030, D-127; T-809, D-142; T-864e). Access follows the `candidates` permission (view reads, create adds, edit archives). Everyone who can see the candidate may read
 * and add, on candidates in their data scope: out of scope is 404, Accounts is 403. Only a note's
 * author archives it.
 */
@Controller('candidates/:candidateId/notes')
export class CandidateNotesController {
  constructor(private readonly notes: CandidateNotesService) {}

  @Get()
  @RequirePermission('candidates', 'view')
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
  @RequirePermission('candidates', 'create')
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

  @Post(':noteId/archive')
  @RequirePermission('candidates', 'edit')
  @HttpCode(200)
  @ApiOkResponse({ type: CandidateNoteResponse })
  @ApiForbiddenResponse({ description: 'The note is someone else’s.' })
  @ApiNotFoundResponse({
    description:
      'Candidate or note not found, outside your scope, archived, or the candidate is archived.',
  })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('candidateId', ParseUUIDPipe) candidateId: string,
    @Param('noteId', ParseUUIDPipe) noteId: string,
  ): Promise<CandidateNoteResponse> {
    return this.notes.archive(user, candidateId, noteId);
  }
}
