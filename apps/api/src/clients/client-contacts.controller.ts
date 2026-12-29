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
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { ClientContactsService } from './client-contacts.service.js';
import {
  ClientContactPage,
  ClientContactResponse,
} from './dto/client-contact.response.js';
import { CreateClientContactDto } from './dto/create-client-contact.dto.js';
import { ListClientContactsQuery } from './dto/list-client-contacts.query.js';
import { UpdateClientContactDto } from './dto/update-client-contact.dto.js';

/** A client's contacts (T-202). Same roles and scope as the client itself. */
@Controller('clients/:clientId/contacts')
export class ClientContactsController {
  constructor(private readonly contacts: ClientContactsService) {}

  @Get()
  @RequirePermission('client_contacts', 'view')
  @ApiOkResponse({ type: ClientContactPage })
  @ApiNotFoundResponse({ description: 'Client not found or not yours.' })
  list(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Query() query: ListClientContactsQuery,
  ): Promise<ClientContactPage> {
    return this.contacts.list(user, clientId, query);
  }

  @Post()
  @RequirePermission('client_contacts', 'create')
  @ApiCreatedResponse({ type: ClientContactResponse })
  @ApiNotFoundResponse({ description: 'Client not found or not yours.' })
  create(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Body() body: CreateClientContactDto,
  ): Promise<ClientContactResponse> {
    return this.contacts.create(user, clientId, body);
  }

  @Patch(':id')
  @RequirePermission('client_contacts', 'edit')
  @ApiOkResponse({ type: ClientContactResponse })
  @ApiNotFoundResponse({ description: 'Contact not found or not yours.' })
  update(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateClientContactDto,
  ): Promise<ClientContactResponse> {
    return this.contacts.update(user, clientId, id, body);
  }

  @Post(':id/archive')
  @RequirePermission('client_contacts', 'delete')
  @HttpCode(200)
  @ApiOkResponse({ type: ClientContactResponse })
  @ApiNotFoundResponse({ description: 'Contact not found or not yours.' })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ClientContactResponse> {
    return this.contacts.archive(user, clientId, id);
  }
}
