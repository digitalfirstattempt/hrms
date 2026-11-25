import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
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
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { ClientsService } from './clients.service.js';
import { ClientCommercialEditPage } from './dto/client-commercial-edit.response.js';
import { ClientFeeEditPage } from './dto/client-fee-edit.response.js';
import { ClientApprovalChangePage } from './dto/client-approval-change.response.js';
import { ClientChangePage } from './dto/client-change.response.js';
import { ClientPage, ClientResponse } from './dto/client.response.js';
import { CreateClientDto } from './dto/create-client.dto.js';
import { DecideClientApprovalDto } from './dto/decide-client-approval.dto.js';
import { ListClientsQuery } from './dto/list-clients.query.js';
import { UpdateClientDto } from './dto/update-client.dto.js';

/**
 * Clients (T-202, T-207). Roles match the Clients `NavItem`: Owner, Manager, TL and Accounts
 * read; TL and Accounts are read-only, so writes are Owner and Manager. Rows follow
 * `clientScope` (Manager: clients they run; TL: their Manager's); out of scope = 404.
 */
@Controller('clients')
export class ClientsController {
  constructor(private readonly clients: ClientsService) {}

  @Get()
  @RequirePermission('clients', 'view')
  @ApiOkResponse({ type: ClientPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListClientsQuery,
  ): Promise<ClientPage> {
    return this.clients.list(user, query);
  }

  @Get(':id')
  @RequirePermission('clients', 'view')
  @ApiOkResponse({ type: ClientResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  findOne(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ClientResponse> {
    return this.clients.findOne(user, id);
  }

  /** Who changed the client's manager or status, and when (T-208, D-062). Same roles as the client. */
  @Get(':id/changes')
  @RequirePermission('clients', 'view')
  @ApiOkResponse({ type: ClientChangePage })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  changes(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<ClientChangePage> {
    return this.clients.changes(user, id, query);
  }

  /** Who changed the sourcing fee or fee basis, from what to what, and why (T-1721). Owner, Manager and Accounts only: the service checks the role (Excel FLOW-016). */
  @Get(':id/fee-edits')
  @RequirePermission('clients', 'view')
  @ApiOkResponse({ type: ClientFeeEditPage })
  @ApiForbiddenResponse({
    description: 'Not the Owner, a Manager or Accounts.',
  })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  feeEdits(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<ClientFeeEditPage> {
    return this.clients.feeEdits(user, id, query);
  }

  /** Every changed commercial field with before and after, who and when (T-1914). Owner, Manager and Accounts only: the service checks the role. */
  @Get(':id/commercial-edits')
  @RequirePermission('clients', 'view')
  @ApiOkResponse({ type: ClientCommercialEditPage })
  @ApiForbiddenResponse({
    description: 'Not the Owner, a Manager or Accounts.',
  })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  commercialEdits(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<ClientCommercialEditPage> {
    return this.clients.commercialEdits(user, id, query);
  }

  /** Who approved or rejected the client, and why (T-831, D-224). Same roles as the client. */
  @Get(':id/approval-changes')
  @RequirePermission('clients', 'view')
  @ApiOkResponse({ type: ClientApprovalChangePage })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  approvalChanges(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<ClientApprovalChangePage> {
    return this.clients.approvalChanges(user, id, query);
  }

  /** Approve or reject the client's onboarding: Owner, or the Manager who runs it (T-831, D-223). */
  @Post(':id/approval')
  @RequirePermission('clients', 'approve')
  @HttpCode(200)
  @ApiOkResponse({ type: ClientResponse })
  @ApiBadRequestResponse({ description: 'A rejection without a reason.' })
  @ApiForbiddenResponse({ description: 'TL and Accounts cannot decide.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  @ApiConflictResponse({ description: 'Already in that state.' })
  decideApproval(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: DecideClientApprovalDto,
  ): Promise<ClientResponse> {
    return this.clients.decideApproval(user, id, body);
  }

  @Post()
  @RequirePermission('clients', 'create')
  @ApiCreatedResponse({ type: ClientResponse })
  @ApiBadRequestResponse({ description: 'Invalid input or manager.' })
  @ApiForbiddenResponse({
    description:
      'A Manager named another manager or sent commercial terms (Owner only).',
  })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateClientDto,
  ): Promise<ClientResponse> {
    return this.clients.create(user, body);
  }

  @Patch(':id')
  @RequirePermission('clients', 'edit')
  @ApiOkResponse({ type: ClientResponse })
  @ApiBadRequestResponse({ description: 'Invalid input or manager.' })
  @ApiForbiddenResponse({ description: 'A Manager named another manager.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  update(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateClientDto,
  ): Promise<ClientResponse> {
    return this.clients.update(user, id, body);
  }

  @Post(':id/archive')
  @RequirePermission('clients', 'delete')
  @HttpCode(200)
  @ApiOkResponse({ type: ClientResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ClientResponse> {
    return this.clients.archive(user, id);
  }
}
