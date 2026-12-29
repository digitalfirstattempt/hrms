import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { ClientEscalationsService } from './client-escalations.service.js';
import { ClientEscalationPage } from './dto/client-escalation.response.js';
import { ListClientEscalationsQuery } from './dto/list-client-escalations.query.js';

/**
 * Escalations across clients (T-784, D-115): the Owner's view of every client, a Manager's of the
 * clients they run. Filter with `status=OPEN` for what needs attention now.
 */
@Controller('client-escalations')
export class AllClientEscalationsController {
  constructor(private readonly escalations: ClientEscalationsService) {}

  @Get()
  @RequirePermission('client_escalations', 'view')
  @ApiOkResponse({ type: ClientEscalationPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListClientEscalationsQuery,
  ): Promise<ClientEscalationPage> {
    return this.escalations.listAll(user, query);
  }
}
