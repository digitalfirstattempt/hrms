import { AUDIT_ROLES } from '@fa/shared';
import { Controller, Get, Query } from '@nestjs/common';
import { ApiBadRequestResponse, ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { AuditService } from './audit.service.js';
import { AuditEventPage } from './dto/audit-event.response.js';
import { ListAuditQuery } from './dto/list-audit.query.js';

/**
 * The Audit Center (T-873, F-140): one read-only list over the change, approval and access logs
 * the other modules already write. The Owner only. There is no write route and no id route, so
 * an audit row cannot be edited or deleted through the API (D-189).
 */
@Controller('audit-events')
@Roles(...AUDIT_ROLES)
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  @ApiOkResponse({ type: AuditEventPage })
  @ApiBadRequestResponse({ description: 'Invalid dates or window too wide.' })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListAuditQuery,
  ): Promise<AuditEventPage> {
    return this.audit.list(user, query);
  }
}
