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
import { ClientEscalationsService } from './client-escalations.service.js';
import {
  ClientEscalationPage,
  ClientEscalationResponse,
} from './dto/client-escalation.response.js';
import { ListClientEscalationsQuery } from './dto/list-client-escalations.query.js';
import { RaiseClientEscalationDto } from './dto/raise-client-escalation.dto.js';
import { ResolveClientEscalationDto } from './dto/resolve-client-escalation.dto.js';

/**
 * One client's escalations (T-784, F-078, D-115). Owner and Manager only: a Manager works on the
 * clients they run, out of scope is 404.
 */
@Controller('clients/:clientId/escalations')
export class ClientEscalationsController {
  constructor(private readonly escalations: ClientEscalationsService) {}

  @Get()
  @RequirePermission('client_escalations', 'view')
  @ApiOkResponse({ type: ClientEscalationPage })
  @ApiNotFoundResponse({ description: 'Client not found or not yours.' })
  list(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Query() query: ListClientEscalationsQuery,
  ): Promise<ClientEscalationPage> {
    return this.escalations.listForClient(user, clientId, query);
  }

  @Post()
  @RequirePermission('client_escalations', 'create')
  @ApiCreatedResponse({ type: ClientEscalationResponse })
  @ApiNotFoundResponse({ description: 'Client not found or not yours.' })
  raise(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Body() body: RaiseClientEscalationDto,
  ): Promise<ClientEscalationResponse> {
    return this.escalations.raise(user, clientId, body);
  }

  @Post(':id/resolve')
  @RequirePermission('client_escalations', 'edit')
  @HttpCode(200)
  @ApiOkResponse({ type: ClientEscalationResponse })
  @ApiNotFoundResponse({ description: 'Escalation not found or not yours.' })
  @ApiConflictResponse({ description: 'Already resolved.' })
  resolve(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ResolveClientEscalationDto,
  ): Promise<ClientEscalationResponse> {
    return this.escalations.resolve(user, clientId, id, body);
  }
}
