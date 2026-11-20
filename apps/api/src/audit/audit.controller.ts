import { AUDIT_ROLES } from '@fa/shared';
import { Controller, Get, Query, StreamableFile } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiOkResponse,
  ApiProduces,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { attachmentDisposition } from '../common/content-disposition.js';
import { AuditService } from './audit.service.js';
import { AuditEventPage } from './dto/audit-event.response.js';
import { ExportAuditQuery } from './dto/export-audit.query.js';
import { ListAuditQuery } from './dto/list-audit.query.js';

/**
 * The Audit Center (T-873, F-140): one read-only list over the change, approval and access logs
 * the other modules already write. The Owner only. There is no write route and no id route, so
 * an audit row cannot be edited or deleted through the API (D-189), and the tables refuse it too (D-22154).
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

  /** The list's matches as one CSV (T-2154, D-22154a). The export is itself an audit row. */
  @Get('export')
  @ApiProduces('text/csv')
  @ApiOkResponse({
    description:
      'Every row the same filters list, newest first, as a CSV attachment. The export is recorded.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiBadRequestResponse({
    description: 'Invalid dates, window too wide, or too many rows.',
  })
  async export(
    @CurrentUser() user: SessionUser,
    @Query() query: ExportAuditQuery,
  ): Promise<StreamableFile> {
    const file = await this.audit.export(user, query);
    const bytes = Buffer.from(file.csv, 'utf8');
    return new StreamableFile(bytes, {
      type: 'text/csv; charset=utf-8',
      length: bytes.length,
      disposition: attachmentDisposition(file.fileName),
    });
  }
}
