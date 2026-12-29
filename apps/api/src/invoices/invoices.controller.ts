import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiForbiddenResponse,
  ApiProduces,
} from '@nestjs/swagger';
import { INVOICE_WRITE_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { attachmentDisposition } from '../common/content-disposition.js';
import { WebhookDeliveryService } from '../integrations/webhook-delivery.service.js';
import { AccountingExportQuery } from './dto/accounting-export.query.js';
import { BillableJoiningPage } from './dto/billable-joining.response.js';
import { BillingDuePage } from './dto/billing-due.response.js';
import { CheckEligibilityDto } from './dto/check-eligibility.dto.js';
import { CreateInvoiceDto } from './dto/create-invoice.dto.js';
import { InvoiceEligibilityResponse } from './dto/invoice-eligibility.response.js';
import { InvoicePage, InvoiceResponse } from './dto/invoice.response.js';
import { ListBillableJoiningsQuery } from './dto/list-billable-joinings.query.js';
import { ListBillingDueQuery } from './dto/list-billing-due.query.js';
import { ListInvoicesQuery } from './dto/list-invoices.query.js';
import { ListReceivablesAgingQuery } from './dto/list-receivables-aging.query.js';
import { ReceivablesAgingPage } from './dto/receivables-aging.response.js';
import { VoidInvoiceDto } from './dto/void-invoice.dto.js';
import { AgencyBrandingService } from '../agency-branding/agency-branding.service.js';
import { invoiceFileName, invoicePdf } from './invoice-pdf.js';
import { InvoicesService } from './invoices.service.js';
import { ServiceTypeReportQuery } from './dto/service-type-report.query.js';
import { ServiceTypeReport } from './dto/service-type-report.response.js';

/**
 * Invoices raised from joinings (T-501, D-038). The Owner, Accounts and Managers read (the
 * `invoices` NavItem; a Manager only their own clients', `invoiceScope`); only the Owner and
 * Accounts raise and void. Out of scope = 404.
 */
@Controller('invoices')
export class InvoicesController {
  constructor(
    private readonly invoices: InvoicesService,
    private readonly webhooks: WebhookDeliveryService,
    private readonly branding: AgencyBrandingService,
  ) {}

  @Get()
  @RequirePermission('invoices', 'view')
  @ApiOkResponse({ type: InvoicePage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListInvoicesQuery,
  ): Promise<InvoicePage> {
    return this.invoices.list(user, query);
  }

  // Declared before `:id`, which would otherwise take the path as an id.
  @Get('billable-joinings')
  @RequirePermission('invoices', 'view')
  @ApiOkResponse({ type: BillableJoiningPage })
  billable(
    @CurrentUser() user: SessionUser,
    @Query() query: ListBillableJoiningsQuery,
  ): Promise<BillableJoiningPage> {
    return this.invoices.billable(user, query);
  }

  /** Placements still to bill and when each matures (T-802). Declared before `:id`. */
  @Get('billing-due')
  @RequirePermission('invoices', 'view')
  @ApiOkResponse({ type: BillingDuePage })
  billingDue(
    @CurrentUser() user: SessionUser,
    @Query() query: ListBillingDueQuery,
  ): Promise<BillingDuePage> {
    return this.invoices.billingDue(user, query);
  }

  /** Issued invoices split by service type, recruitment and payroll staffing (T-1913). Declared before `:id`. */
  @Get('by-service-type')
  @RequirePermission('invoices', 'view')
  @ApiOkResponse({ type: ServiceTypeReport })
  byServiceType(
    @CurrentUser() user: SessionUser,
    @Query() query: ServiceTypeReportQuery,
  ): Promise<ServiceTypeReport> {
    return this.invoices.serviceTypeReport(user, query);
  }

  /** Unpaid invoices by age, per client (T-860, D-158). Declared before `:id`. */
  @Get('receivables-aging')
  @RequirePermission('invoices', 'view')
  @ApiOkResponse({ type: ReceivablesAgingPage })
  receivablesAging(
    @CurrentUser() user: SessionUser,
    @Query() query: ListReceivablesAgingQuery,
  ): Promise<ReceivablesAgingPage> {
    return this.invoices.receivablesAging(user, query);
  }

  /** The books' CSV, Tally or Zoho Books layout (T-863, D-165). Owner and Accounts. Declared before `:id`. */
  @Get('accounting-export')
  @RequirePermission('accounting', 'export')
  @ApiProduces('text/csv')
  @ApiOkResponse({
    description:
      'Invoices (SALES), payments (RECEIPTS) or billing disputes with their notes (DISPUTES) of the date range as a CSV attachment.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiBadRequestResponse({
    description:
      'A date is not valid, the range is too long, or it has too many rows to export.',
  })
  @ApiForbiddenResponse({
    description: 'Your role cannot export for the books.',
  })
  async accountingExport(
    @CurrentUser() user: SessionUser,
    @Query() query: AccountingExportQuery,
  ): Promise<StreamableFile> {
    const file = await this.invoices.accountingExport(user, query);
    const bytes = Buffer.from(file.csv, 'utf8');
    return new StreamableFile(bytes, {
      type: 'text/csv; charset=utf-8',
      length: bytes.length,
      disposition: attachmentDisposition(file.fileName),
    });
  }

  @Get(':id')
  @RequirePermission('invoices', 'view')
  @ApiOkResponse({ type: InvoiceResponse })
  @ApiNotFoundResponse({ description: 'This invoice was not found.' })
  findOne(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<InvoiceResponse> {
    return this.invoices.findOne(user, id);
  }

  @Get(':id/pdf')
  @RequirePermission('invoices', 'view')
  @ApiProduces('application/pdf')
  @ApiOkResponse({
    description: 'The invoice as a GST tax-invoice PDF, as an attachment.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiNotFoundResponse({ description: 'This invoice was not found.' })
  async pdf(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<StreamableFile> {
    const invoice = await this.invoices.findOne(user, id);
    const bytes = invoicePdf(
      invoice,
      await this.branding.agencyName(user),
      await this.branding.invoiceBranding(user),
    );
    return new StreamableFile(bytes, {
      type: 'application/pdf',
      length: bytes.length,
      disposition: attachmentDisposition(invoiceFileName(invoice)),
    });
  }

  /**
   * The eligibility check an invoice runs (T-855, F-122, D-240): the failed conditions per candidate, hard
   * or soft, without raising anything.
   */
  @Post('eligibility')
  @RequirePermission('invoices', 'create')
  @HttpCode(200)
  @ApiOkResponse({ type: InvoiceEligibilityResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiNotFoundResponse({
    description: 'The client or a joining was not found.',
  })
  eligibility(
    @CurrentUser() user: SessionUser,
    @Body() body: CheckEligibilityDto,
  ): Promise<InvoiceEligibilityResponse> {
    return this.invoices.checkEligibility(user, body);
  }

  @Post()
  @RequirePermission('invoices', 'create')
  @ApiCreatedResponse({ type: InvoiceResponse })
  @ApiBadRequestResponse({
    description:
      'Invalid input, a candidate that fails an eligibility check (`code` INVOICE_NOT_ELIGIBLE, every failure in `failures`; soft ones pass with an Owner `overrideReason`) or a client or company GSTIN missing.',
  })
  @ApiForbiddenResponse({
    description: 'An `overrideReason` from a role other than the Owner.',
  })
  @ApiNotFoundResponse({
    description: 'The client or a joining was not found.',
  })
  @ApiConflictResponse({
    description: 'A joining is already on a live invoice.',
  })
  async raise(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateInvoiceDto,
  ): Promise<InvoiceResponse> {
    const raised = await this.invoices.raise(user, body);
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

  @Post(':id/void')
  @RequirePermission('invoices', 'delete')
  @HttpCode(200)
  @ApiOkResponse({ type: InvoiceResponse })
  @ApiBadRequestResponse({ description: 'No reason given.' })
  @ApiNotFoundResponse({ description: 'This invoice was not found.' })
  @ApiConflictResponse({ description: 'This invoice is already void.' })
  void(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: VoidInvoiceDto,
  ): Promise<InvoiceResponse> {
    return this.invoices.void(user, id, body.reason);
  }
}
