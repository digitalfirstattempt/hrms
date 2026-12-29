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
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { CollectionsService } from './collections.service.js';
import {
  RaiseCollectionEscalationDto,
  ResolveCollectionEscalationDto,
} from './dto/collection-note.dto.js';
import { CloseCommitmentDto } from './dto/close-commitment.dto.js';
import {
  CollectionEscalationPage,
  CollectionEscalationResponse,
  CollectionPage,
  CommitmentPage,
  CommitmentResponse,
} from './dto/collections.response.js';
import { ListCollectionsQuery } from './dto/list-collections.query.js';
import { RecordCommitmentDto } from './dto/record-commitment.dto.js';

/**
 * Collections follow-up (T-861, F-128, D-177 to D-179). Reads: Owner, Manager (own clients), Accounts.
 * Commitments and raising an escalation: Owner and Accounts. Resolving an escalation: Owner and the
 * client's Manager. An invoice outside the caller's scope is 404.
 */
@Controller('collections')
export class CollectionsController {
  constructor(private readonly collections: CollectionsService) {}

  @Get()
  @RequirePermission('collections', 'view')
  @ApiOkResponse({ type: CollectionPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListCollectionsQuery,
  ): Promise<CollectionPage> {
    return this.collections.list(user, query);
  }

  @Get(':invoiceId/commitments')
  @RequirePermission('collections', 'view')
  @ApiOkResponse({ type: CommitmentPage })
  @ApiNotFoundResponse({ description: 'Invoice not found or not yours.' })
  commitments(
    @CurrentUser() user: SessionUser,
    @Param('invoiceId', ParseUUIDPipe) invoiceId: string,
    @Query() query: PaginationQuery,
  ): Promise<CommitmentPage> {
    return this.collections.commitments(user, invoiceId, query);
  }

  @Post(':invoiceId/commitments')
  @RequirePermission('collections', 'create')
  @ApiCreatedResponse({ type: CommitmentResponse })
  @ApiNotFoundResponse({ description: 'Invoice not found or not yours.' })
  @ApiConflictResponse({
    description: 'Not overdue, or it already has an open commitment.',
  })
  record(
    @CurrentUser() user: SessionUser,
    @Param('invoiceId', ParseUUIDPipe) invoiceId: string,
    @Body() body: RecordCommitmentDto,
  ): Promise<CommitmentResponse> {
    return this.collections.recordCommitment(user, invoiceId, body);
  }

  @Post(':invoiceId/commitments/:id/close')
  @HttpCode(200)
  @RequirePermission('collections', 'edit')
  @ApiOkResponse({ type: CommitmentResponse })
  @ApiNotFoundResponse({ description: 'Commitment not found or not yours.' })
  @ApiConflictResponse({ description: 'Already closed.' })
  close(
    @CurrentUser() user: SessionUser,
    @Param('invoiceId', ParseUUIDPipe) invoiceId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CloseCommitmentDto,
  ): Promise<CommitmentResponse> {
    return this.collections.closeCommitment(user, invoiceId, id, body);
  }

  @Get(':invoiceId/escalations')
  @RequirePermission('collections', 'view')
  @ApiOkResponse({ type: CollectionEscalationPage })
  @ApiNotFoundResponse({ description: 'Invoice not found or not yours.' })
  escalations(
    @CurrentUser() user: SessionUser,
    @Param('invoiceId', ParseUUIDPipe) invoiceId: string,
    @Query() query: PaginationQuery,
  ): Promise<CollectionEscalationPage> {
    return this.collections.escalations(user, invoiceId, query);
  }

  @Post(':invoiceId/escalations')
  @RequirePermission('collections', 'create')
  @ApiCreatedResponse({ type: CollectionEscalationResponse })
  @ApiNotFoundResponse({ description: 'Invoice not found or not yours.' })
  @ApiConflictResponse({
    description: 'Not overdue, or it is already escalated.',
  })
  raise(
    @CurrentUser() user: SessionUser,
    @Param('invoiceId', ParseUUIDPipe) invoiceId: string,
    @Body() body: RaiseCollectionEscalationDto,
  ): Promise<CollectionEscalationResponse> {
    return this.collections.raiseEscalation(user, invoiceId, body);
  }

  @Post(':invoiceId/escalations/:id/resolve')
  @HttpCode(200)
  @RequirePermission('collections', 'approve')
  @ApiOkResponse({ type: CollectionEscalationResponse })
  @ApiNotFoundResponse({ description: 'Escalation not found or not yours.' })
  @ApiConflictResponse({ description: 'Already resolved.' })
  resolve(
    @CurrentUser() user: SessionUser,
    @Param('invoiceId', ParseUUIDPipe) invoiceId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ResolveCollectionEscalationDto,
  ): Promise<CollectionEscalationResponse> {
    return this.collections.resolveEscalation(user, invoiceId, id, body);
  }
}
