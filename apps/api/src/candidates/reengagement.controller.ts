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
import { HttpCode } from '@nestjs/common';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import {
  CandidateContactPage,
  CandidateContactResponse,
} from './dto/candidate-contact.response.js';
import {
  BulkCandidateContactDto,
  BulkContactResponse,
} from './dto/bulk-candidate-contact.dto.js';
import { CreateCandidateContactDto } from './dto/create-candidate-contact.dto.js';
import { ReverseCandidateContactDto } from './dto/reverse-candidate-contact.dto.js';
import { ListReengagementQuery } from './dto/list-reengagement.query.js';
import { ReengagementPage } from './dto/reengagement.response.js';
import { ReengagementService } from './reengagement.service.js';

/**
 * Candidate re-engagement (T-843, F-110, D-183 to D-185). The list sits on its own path so it never
 * meets `candidates/:id`. Every role that can see candidates may use it, on candidates in their data
 * scope; Accounts gets 403.
 */
@Controller()
export class ReengagementController {
  constructor(private readonly reengagement: ReengagementService) {}

  @Get('re-engagement')
  @RequirePermission('reengagement', 'view')
  @ApiOkResponse({ type: ReengagementPage })
  @ApiForbiddenResponse({ description: 'Your role cannot see candidates.' })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListReengagementQuery,
  ): Promise<ReengagementPage> {
    return this.reengagement.list(user, query);
  }

  @Get('candidates/:candidateId/contacts')
  @RequirePermission('reengagement', 'view')
  @ApiOkResponse({ type: CandidateContactPage })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  contacts(
    @CurrentUser() user: SessionUser,
    @Param('candidateId', ParseUUIDPipe) candidateId: string,
    @Query() query: PaginationQuery,
  ): Promise<CandidateContactPage> {
    return this.reengagement.contacts(user, candidateId, query);
  }

  @Post('candidates/:candidateId/contacts')
  @RequirePermission('reengagement', 'create')
  @ApiCreatedResponse({ type: CandidateContactResponse })
  @ApiBadRequestResponse({ description: 'A field is missing or too long.' })
  @ApiNotFoundResponse({
    description: 'Not found, outside your scope, or archived.',
  })
  @ApiConflictResponse({
    description:
      'An earlier contact blocks this one: inside the cool-down, marked do not contact, or already Interested and in a live pipeline.',
  })
  log(
    @CurrentUser() user: SessionUser,
    @Param('candidateId', ParseUUIDPipe) candidateId: string,
    @Body() body: CreateCandidateContactDto,
  ): Promise<CandidateContactResponse> {
    return this.reengagement.log(user, candidateId, body);
  }

  /** The same contact for many candidates (T-2458, D-22458a); on its own path so it never meets `candidates/:id`. */
  @Post('candidate-contacts/bulk')
  @RequirePermission('reengagement', 'create')
  @HttpCode(200)
  @ApiOkResponse({ type: BulkContactResponse })
  @ApiBadRequestResponse({
    description:
      'No candidates, more than the bulk limit, an outcome not allowed in bulk, or no reason.',
  })
  @ApiForbiddenResponse({ description: 'Your role cannot log contacts.' })
  logMany(
    @CurrentUser() user: SessionUser,
    @Body() body: BulkCandidateContactDto,
  ): Promise<BulkContactResponse> {
    return this.reengagement.logMany(user, body);
  }

  @Post('candidates/:candidateId/contacts/:contactId/reverse')
  @Roles('BOSS')
  @HttpCode(200)
  @ApiOkResponse({ type: CandidateContactResponse })
  @ApiBadRequestResponse({ description: 'The reason is missing or too long.' })
  @ApiForbiddenResponse({
    description: 'Only the Owner reverses a do-not-contact.',
  })
  @ApiNotFoundResponse({
    description:
      'Candidate or contact not found, or the contact is not a do-not-contact.',
  })
  @ApiConflictResponse({ description: 'Already reversed.' })
  reverse(
    @CurrentUser() user: SessionUser,
    @Param('candidateId', ParseUUIDPipe) candidateId: string,
    @Param('contactId', ParseUUIDPipe) contactId: string,
    @Body() body: ReverseCandidateContactDto,
  ): Promise<CandidateContactResponse> {
    return this.reengagement.reverse(user, candidateId, contactId, body);
  }
}
