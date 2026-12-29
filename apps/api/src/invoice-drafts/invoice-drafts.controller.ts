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
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { InvoiceResponse } from '../invoices/dto/invoice.response.js';
import { CreateStaffingInvoiceDraftDto } from './dto/create-staffing-invoice-draft.dto.js';
import { CreateInvoiceDraftDto } from './dto/create-invoice-draft.dto.js';
import {
  ApproveInvoiceDraftDto,
  RejectInvoiceDraftDto,
} from './dto/decide-invoice-draft.dto.js';
import {
  InvoiceDraftChangePage,
  InvoiceDraftPage,
  InvoiceDraftResponse,
} from './dto/invoice-draft.response.js';
import { WebhookDeliveryService } from '../integrations/webhook-delivery.service.js';
import { IssueInvoiceDraftDto } from './dto/issue-invoice-draft.dto.js';
import { ListInvoiceDraftsQuery } from './dto/list-invoice-drafts.query.js';
import { UpdateInvoiceDraftDto } from './dto/update-invoice-draft.dto.js';
import { InvoiceDraftsService } from './invoice-drafts.service.js';

/**
 * Invoice approval workflow (T-856, F-123, D-252 to D-254). Reads: Owner, Manager (own clients), Accounts.
 * Drafting, editing, submitting, cancelling and issuing: Owner and Accounts. Deciding: the Owner and the client's
 * Manager. The writers (Owner, Accounts) and the deciders (Owner, Manager) only meet in the Owner, who may approve their own draft (D-253). A draft outside the caller's scope is 404.
 */
@Controller('invoice-drafts')
export class InvoiceDraftsController {
  constructor(
    private readonly drafts: InvoiceDraftsService,
    private readonly webhooks: WebhookDeliveryService,
  ) {}

  @Get()
  @RequirePermission('invoice_drafts', 'view')
  @ApiOkResponse({ type: InvoiceDraftPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListInvoiceDraftsQuery,
  ): Promise<InvoiceDraftPage> {
    return this.drafts.list(user, query);
  }

  @Get(':id')
  @RequirePermission('invoice_drafts', 'view')
  @ApiOkResponse({ type: InvoiceDraftResponse })
  @ApiNotFoundResponse({ description: 'Draft not found or not yours.' })
  findOne(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<InvoiceDraftResponse> {
    return this.drafts.findOne(user, id);
  }

  @Get(':id/changes')
  @RequirePermission('invoice_drafts', 'view')
  @ApiOkResponse({ type: InvoiceDraftChangePage })
  @ApiNotFoundResponse({ description: 'Draft not found or not yours.' })
  changes(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<InvoiceDraftChangePage> {
    return this.drafts.changes(user, id, query);
  }

  @Post()
  @RequirePermission('invoice_drafts', 'create')
  @ApiCreatedResponse({ type: InvoiceDraftResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiNotFoundResponse({
    description: 'The client or a candidate was not found.',
  })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateInvoiceDraftDto,
  ): Promise<InvoiceDraftResponse> {
    return this.drafts.create(user, body);
  }

  /** A staffing invoice (client, month, adjustments) kept for approval (T-1070, D-1134). Before `:id` routes. */
  @Post('staffing')
  @RequirePermission('invoice_drafts', 'create')
  @ApiCreatedResponse({ type: InvoiceDraftResponse })
  @ApiBadRequestResponse({
    description:
      'As a staffing preview: no terms in force, no approved cost, a GSTIN missing, or a total not above zero.',
  })
  @ApiNotFoundResponse({ description: 'The client was not found.' })
  createStaffing(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateStaffingInvoiceDraftDto,
  ): Promise<InvoiceDraftResponse> {
    return this.drafts.createStaffing(user, body);
  }

  @Patch(':id')
  @RequirePermission('invoice_drafts', 'edit')
  @ApiOkResponse({ type: InvoiceDraftResponse })
  @ApiNotFoundResponse({ description: 'Draft not found or not yours.' })
  @ApiConflictResponse({ description: 'Not a draft or rejected draft.' })
  update(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateInvoiceDraftDto,
  ): Promise<InvoiceDraftResponse> {
    return this.drafts.update(user, id, body);
  }

  @Post(':id/submit')
  @HttpCode(200)
  @RequirePermission('invoice_drafts', 'edit')
  @ApiOkResponse({ type: InvoiceDraftResponse })
  @ApiNotFoundResponse({ description: 'Draft not found or not yours.' })
  @ApiConflictResponse({ description: 'Not a draft or rejected draft.' })
  submit(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<InvoiceDraftResponse> {
    return this.drafts.submit(user, id);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @RequirePermission('invoice_drafts', 'approve')
  @ApiOkResponse({ type: InvoiceDraftResponse })
  @ApiNotFoundResponse({ description: 'Draft not found or not yours.' })
  @ApiConflictResponse({ description: 'Not waiting for a decision.' })
  approve(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ApproveInvoiceDraftDto,
  ): Promise<InvoiceDraftResponse> {
    return this.drafts.approve(user, id, body);
  }

  @Post(':id/reject')
  @HttpCode(200)
  @RequirePermission('invoice_drafts', 'approve')
  @ApiOkResponse({ type: InvoiceDraftResponse })
  @ApiNotFoundResponse({ description: 'Draft not found or not yours.' })
  @ApiConflictResponse({ description: 'Not waiting for a decision.' })
  reject(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RejectInvoiceDraftDto,
  ): Promise<InvoiceDraftResponse> {
    return this.drafts.reject(user, id, body);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermission('invoice_drafts', 'edit')
  @ApiOkResponse({ type: InvoiceDraftResponse })
  @ApiNotFoundResponse({ description: 'Draft not found or not yours.' })
  @ApiConflictResponse({ description: 'Already issued or cancelled.' })
  cancel(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<InvoiceDraftResponse> {
    return this.drafts.cancel(user, id);
  }

  /** Raises the invoice of an approved draft (the normal raise: eligibility, number and tax are worked out now). */
  @Post(':id/issue')
  @HttpCode(201)
  @RequirePermission('invoice_drafts', 'edit', {
    module: 'invoices',
    action: 'create',
  })
  @ApiCreatedResponse({ type: InvoiceResponse })
  @ApiBadRequestResponse({
    description:
      'A candidate fails an eligibility check or a GSTIN is missing (as on a direct raise).',
  })
  @ApiNotFoundResponse({ description: 'Draft not found or not yours.' })
  @ApiConflictResponse({
    description: 'Not approved, or a candidate was billed meanwhile.',
  })
  async issue(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: IssueInvoiceDraftDto,
  ): Promise<InvoiceResponse> {
    const raised = await this.drafts.issue(user, id, body);
    // Approving a draft issues nothing; this is the moment the invoice exists (T-989).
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
