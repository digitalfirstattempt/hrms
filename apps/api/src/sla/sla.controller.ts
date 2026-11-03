import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { SLA_READ_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { ListSlaQuery } from './dto/list-sla.query.js';
import { SlaPage } from './dto/sla.response.js';
import { SlaService } from './sla.service.js';

/**
 * Recruitment SLA tracker (T-889, F-156, D-198 to D-200). Read only: Owner, Manager (own clients), Team
 * Lead (team) and Recruiter (own); Accounts gets 403. The targets are Owner settings, not routes here.
 */
@Controller('sla')
@Roles(...SLA_READ_ROLES)
export class SlaController {
  constructor(private readonly sla: SlaService) {}

  @Get()
  @ApiOkResponse({ type: SlaPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListSlaQuery,
  ): Promise<SlaPage> {
    return this.sla.list(user, query);
  }
}
