import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { InvoiceReconciliationResponse } from './dto/invoice-reconciliation.response.js';
import { InvoiceReconciliationService } from './invoice-reconciliation.service.js';

/**
 * `GET /invoices/:id/reconciliation` (T-1171, D-590): what one invoice billed, contested, credited, debited, upheld and
 * still owes, with its disputes and notes. Same readers as the invoice, through its `invoices.view` permission (T-864b; Owner, Manager on their clients, Accounts);
 * an invoice outside the caller's scope is 404.
 */
@Controller('invoices/:id')
@RequirePermission('invoices', 'view')
export class InvoiceReconciliationController {
  constructor(private readonly reconciliation: InvoiceReconciliationService) {}

  @Get('reconciliation')
  @ApiOkResponse({ type: InvoiceReconciliationResponse })
  @ApiNotFoundResponse({ description: 'This invoice was not found.' })
  get(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<InvoiceReconciliationResponse> {
    return this.reconciliation.get(user, id);
  }
}
