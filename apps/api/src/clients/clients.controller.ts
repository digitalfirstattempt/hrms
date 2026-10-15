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
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { ClientsService } from './clients.service.js';
import { ClientChangePage } from './dto/client-change.response.js';
import { ClientPage, ClientResponse } from './dto/client.response.js';
import { CreateClientDto } from './dto/create-client.dto.js';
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
  @Roles('BOSS', 'MANAGER', 'TL', 'ACCOUNTS')
  @ApiOkResponse({ type: ClientPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListClientsQuery,
  ): Promise<ClientPage> {
    return this.clients.list(user, query);
  }

  @Get(':id')
  @Roles('BOSS', 'MANAGER', 'TL', 'ACCOUNTS')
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
  @Roles('BOSS', 'MANAGER', 'TL', 'ACCOUNTS')
  @ApiOkResponse({ type: ClientChangePage })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  changes(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<ClientChangePage> {
    return this.clients.changes(user, id, query);
  }

  @Post()
  @Roles('BOSS', 'MANAGER')
  @ApiCreatedResponse({ type: ClientResponse })
  @ApiBadRequestResponse({ description: 'Invalid input or manager.' })
  @ApiForbiddenResponse({ description: 'A Manager named another manager.' })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateClientDto,
  ): Promise<ClientResponse> {
    return this.clients.create(user, body);
  }

  @Patch(':id')
  @Roles('BOSS', 'MANAGER')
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
  @Roles('BOSS', 'MANAGER')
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
