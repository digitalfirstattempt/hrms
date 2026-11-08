import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { INVOICE_WRITE_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { WebhookDeliveryService } from '../integrations/webhook-delivery.service.js';
import { InvoiceResponse } from './dto/invoice.response.js';
import {
  StaffingInvoiceDto,
  StaffingSitesQuery,
} from './dto/staffing-invoice.dto.js';
import {
  StaffingInvoicePreview,
  StaffingSites,
} from './dto/staffing-invoice.response.js';
import {
  StaffingBulkQuery,
  StaffingBulkRaiseDto,
} from './dto/staffing-bulk.dto.js';
import {
  StaffingBulkPage,
  StaffingBulkRaised,
} from './dto/staffing-bulk.response.js';
import { StaffingBulkService } from './staffing-bulk.service.js';
import { StaffingInvoicesService } from './staffing-invoices.service.js';

/**
 * Monthly payroll staffing invoice (T-901, F-168, D-348). The Owner and Accounts preview and raise; a Manager reads the
 * raised invoice through `GET /invoices` under `invoiceScope`. A client outside the caller's scope is 404.
 */
@Controller('invoices/staffing')
@Roles(...INVOICE_WRITE_ROLES)
export class StaffingInvoicesController {
  constructor(
    private readonly staffing: StaffingInvoicesService,
    private readonly bulk: StaffingBulkService,
    private readonly webhooks: WebhookDeliveryService,
  ) {}

  /** The month's sites, how the client is billed and which are already invoiced (T-910, D-405). */
  @Get('sites')
  @ApiOkResponse({ type: StaffingSites })
  @ApiNotFoundResponse({ description: 'The client was not found.' })
  sites(
    @CurrentUser() user: SessionUser,
    @Query() query: StaffingSitesQuery,
  ): Promise<StaffingSites> {
    return this.staffing.sites(user, query);
  }

  /** Every payroll staffing client in scope previewed for the month, a page at a time (T-1071, D-1124). */
  @Get('bulk')
  @ApiOkResponse({ type: StaffingBulkPage })
  @ApiBadRequestResponse({ description: 'The month has not started.' })
  bulkPreview(
    @CurrentUser() user: SessionUser,
    @Query() query: StaffingBulkQuery,
  ): Promise<StaffingBulkPage> {
    return this.bulk.preview(user, query);
  }

  /** Raises the ticked invoices, each on its own number; one that fails is reported and the rest still go (T-1071, D-1124). */
  @Post('bulk')
  @HttpCode(200)
  @ApiOkResponse({ type: StaffingBulkRaised })
  @ApiBadRequestResponse({
    description: 'The month has not started, or an invoice is ticked twice.',
  })
  bulkRaise(
    @CurrentUser() user: SessionUser,
    @Body() body: StaffingBulkRaiseDto,
  ): Promise<StaffingBulkRaised> {
    return this.bulk.raise(user, body, ({ invoiceId, clientId }) =>
      this.webhooks.emit(
        'invoice.issued',
        { invoiceId, clientId },
        user.agencyId,
      ),
    );
  }

  /** What the raise would write, with nothing written. */
  @Post('preview')
  @HttpCode(200)
  @ApiOkResponse({ type: StaffingInvoicePreview })
  @ApiBadRequestResponse({
    description:
      'No staffing fee terms in force that month, no approved cost, a client or company GSTIN missing, or a total not above zero.',
  })
  @ApiNotFoundResponse({ description: 'The client was not found.' })
  preview(
    @CurrentUser() user: SessionUser,
    @Body() body: StaffingInvoiceDto,
  ): Promise<StaffingInvoicePreview> {
    return this.staffing.preview(user, body);
  }

  /** Raises the invoice the preview shows, on the shared gapless number series. */
  @Post()
  @ApiCreatedResponse({ type: InvoiceResponse })
  @ApiBadRequestResponse({ description: 'As the preview.' })
  @ApiNotFoundResponse({ description: 'The client was not found.' })
  @ApiConflictResponse({
    description:
      'The month already has a live staffing invoice, or approval is required.',
  })
  async raise(
    @CurrentUser() user: SessionUser,
    @Body() body: StaffingInvoiceDto,
  ): Promise<InvoiceResponse> {
    const raised = await this.staffing.raise(user, body);
    await this.webhooks.emit(
      'invoice.issued',
      {
        invoiceId: raised.id,
        clientId: raised.client.id,
      },
      user.agencyId,
    );
    return raised;
  }
}
