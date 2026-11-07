import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
} from '@nestjs/swagger';
import { AGENCY_BILLING_ROLES, PLATFORM_BILLING_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { inAgency } from '../common/agency.js';
import { attachmentDisposition } from '../common/content-disposition.js';
import { PaginationQuery } from '../common/pagination.query.js';
import {
  IssuePlatformInvoiceDto,
  ListPlatformBillingByAgencyQuery,
  ListPlatformInvoicesForPlatformQuery,
  ListPlatformInvoicesQuery,
  RecordPlatformPaymentDto,
  ReversePlatformPaymentDto,
  UpdateBillingDetailsDto,
  UpdateSellerProfileDto,
  VoidPlatformInvoiceDto,
} from './dto/platform-billing.dto.js';
import {
  BillingDetailsResponse,
  BillingSummaryResponse,
  IssuedPlatformInvoiceResponse,
  PlatformBillingAgencyPage,
  PlatformCreditNotePage,
  PlatformInvoicePage,
  PlatformInvoiceResponse,
  PlatformPaymentPage,
  PlatformPaymentResponse,
  PlatformTransactionPage,
  SellerProfileResponse,
} from './dto/platform-billing.response.js';
import { PlatformBillingService } from './platform-billing.service.js';
import {
  platformInvoiceFileName,
  platformInvoicePdf,
} from './platform-invoice-pdf.js';

function pdfFile(invoice: PlatformInvoiceResponse): StreamableFile {
  const bytes = platformInvoicePdf(invoice);
  return new StreamableFile(bytes, {
    type: 'application/pdf',
    length: bytes.length,
    disposition: attachmentDisposition(platformInvoiceFileName(invoice)),
  });
}

/**
 * The agency's own platform bills (T-825, F-092, D-740), read only: invoices, payments, the transaction history and the
 * name and GSTIN it is billed under. Owner of the agency; the agency is the session's, never a parameter.
 */
@Controller('subscription-billing')
@Roles(...AGENCY_BILLING_ROLES)
export class SubscriptionBillingController {
  constructor(private readonly billing: PlatformBillingService) {}

  @Get('summary')
  @ApiOkResponse({ type: BillingSummaryResponse })
  summary(@CurrentUser() user: SessionUser): Promise<BillingSummaryResponse> {
    return this.billing.summary(user.agencyId);
  }

  @Get('details')
  @ApiOkResponse({ type: BillingDetailsResponse })
  details(@CurrentUser() user: SessionUser): Promise<BillingDetailsResponse> {
    return this.billing.details(user.agencyId);
  }

  @Put('details')
  @ApiOkResponse({ type: BillingDetailsResponse })
  @ApiBadRequestResponse({ description: 'Invalid GSTIN or text.' })
  updateDetails(
    @CurrentUser() user: SessionUser,
    @Body() body: UpdateBillingDetailsDto,
  ): Promise<BillingDetailsResponse> {
    return this.billing.updateDetails(user.agencyId, user.id, body);
  }

  @Get('invoices')
  @ApiOkResponse({ type: PlatformInvoicePage })
  invoices(
    @CurrentUser() user: SessionUser,
    @Query() query: ListPlatformInvoicesQuery,
  ): Promise<PlatformInvoicePage> {
    return this.billing.listInvoices(inAgency(user), query);
  }

  @Get('invoices/:id')
  @ApiOkResponse({ type: PlatformInvoiceResponse })
  @ApiNotFoundResponse({ description: 'Invoice not found or not yours.' })
  invoice(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PlatformInvoiceResponse> {
    return this.billing.getInvoice(inAgency(user), id);
  }

  @Get('invoices/:id/pdf')
  @ApiProduces('application/pdf')
  @ApiOkResponse({
    description: 'The invoice as a tax-invoice PDF, as an attachment.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiNotFoundResponse({ description: 'Invoice not found or not yours.' })
  async pdf(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<StreamableFile> {
    return pdfFile(await this.billing.getInvoice(inAgency(user), id));
  }

  @Get('payments')
  @ApiOkResponse({ type: PlatformPaymentPage })
  payments(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<PlatformPaymentPage> {
    return this.billing.listPayments(inAgency(user), query);
  }

  @Get('transactions')
  @ApiOkResponse({ type: PlatformTransactionPage })
  transactions(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<PlatformTransactionPage> {
    return this.billing.listTransactions(inAgency(user), query);
  }

  @Get('credit-notes')
  @ApiOkResponse({ type: PlatformCreditNotePage })
  creditNotes(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<PlatformCreditNotePage> {
    return this.billing.listCreditNotes(inAgency(user), query);
  }
}

/**
 * The platform's side: every agency's invoices, payments and history, issue, void, record and reverse. `@Roles('BOSS')` is the
 * first gate; each service method then requires the Owner of the bootstrap agency (`isPlatformOperator`), so an agency's own
 * Owner gets 403 here before any query.
 */
@Controller('platform/billing')
@Roles(...PLATFORM_BILLING_ROLES)
export class PlatformBillingController {
  constructor(private readonly billing: PlatformBillingService) {}

  @Get('seller')
  @ApiOkResponse({ type: SellerProfileResponse })
  @ApiForbiddenResponse({ description: 'Not a platform operator.' })
  seller(@CurrentUser() user: SessionUser): Promise<SellerProfileResponse> {
    return this.billing.sellerProfile(user);
  }

  @Put('seller')
  @ApiOkResponse({ type: SellerProfileResponse })
  @ApiBadRequestResponse({ description: 'Invalid GSTIN or text.' })
  @ApiForbiddenResponse({ description: 'Not a platform operator.' })
  updateSeller(
    @CurrentUser() user: SessionUser,
    @Body() body: UpdateSellerProfileDto,
  ): Promise<SellerProfileResponse> {
    return this.billing.updateSellerProfile(user, body);
  }

  @Get('agencies')
  @ApiOkResponse({ type: PlatformBillingAgencyPage })
  @ApiForbiddenResponse({ description: 'Not a platform operator.' })
  agencies(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<PlatformBillingAgencyPage> {
    return this.billing.agencies(user, query);
  }

  @Get('invoices')
  @ApiOkResponse({ type: PlatformInvoicePage })
  @ApiForbiddenResponse({ description: 'Not a platform operator.' })
  invoices(
    @CurrentUser() user: SessionUser,
    @Query() query: ListPlatformInvoicesForPlatformQuery,
  ): Promise<PlatformInvoicePage> {
    return this.billing.listAllInvoices(user, query);
  }

  @Post('invoices')
  @HttpCode(200)
  @ApiOkResponse({ type: IssuedPlatformInvoiceResponse })
  @ApiForbiddenResponse({ description: 'Not a platform operator.' })
  @ApiNotFoundResponse({ description: 'No such agency or subscription.' })
  @ApiConflictResponse({ description: 'Nothing to bill for this period.' })
  issue(
    @CurrentUser() user: SessionUser,
    @Body() body: IssuePlatformInvoiceDto,
  ): Promise<IssuedPlatformInvoiceResponse> {
    return this.billing.issue(user, body.agencyId);
  }

  @Get('invoices/:id')
  @ApiOkResponse({ type: PlatformInvoiceResponse })
  @ApiForbiddenResponse({ description: 'Not a platform operator.' })
  @ApiNotFoundResponse({ description: 'No such invoice.' })
  invoice(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PlatformInvoiceResponse> {
    return this.billing.getAnyInvoice(user, id);
  }

  @Get('invoices/:id/pdf')
  @ApiProduces('application/pdf')
  @ApiOkResponse({
    description: 'The invoice as a tax-invoice PDF, as an attachment.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiForbiddenResponse({ description: 'Not a platform operator.' })
  async pdf(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<StreamableFile> {
    return pdfFile(await this.billing.getAnyInvoice(user, id));
  }

  @Post('invoices/:id/void')
  @HttpCode(200)
  @ApiOkResponse({ type: PlatformInvoiceResponse })
  @ApiForbiddenResponse({ description: 'Not a platform operator.' })
  @ApiConflictResponse({ description: 'Already void, or it has payments.' })
  voidInvoice(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: VoidPlatformInvoiceDto,
  ): Promise<PlatformInvoiceResponse> {
    return this.billing.voidInvoice(user, id, body.reason);
  }

  @Post('invoices/:id/payments')
  @ApiCreatedResponse({ type: PlatformPaymentResponse })
  @ApiForbiddenResponse({ description: 'Not a platform operator.' })
  @ApiBadRequestResponse({ description: 'More than is owed, or a bad date.' })
  @ApiConflictResponse({ description: 'The invoice is void.' })
  recordPayment(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RecordPlatformPaymentDto,
  ): Promise<PlatformPaymentResponse> {
    return this.billing.recordPayment(user, id, body);
  }

  @Get('payments')
  @ApiOkResponse({ type: PlatformPaymentPage })
  @ApiForbiddenResponse({ description: 'Not a platform operator.' })
  payments(
    @CurrentUser() user: SessionUser,
    @Query() query: ListPlatformBillingByAgencyQuery,
  ): Promise<PlatformPaymentPage> {
    return this.billing.listAllPayments(user, query);
  }

  @Post('payments/:id/reverse')
  @HttpCode(200)
  @ApiOkResponse({ type: PlatformPaymentResponse })
  @ApiForbiddenResponse({ description: 'Not a platform operator.' })
  @ApiConflictResponse({ description: 'Already reversed.' })
  reversePayment(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ReversePlatformPaymentDto,
  ): Promise<PlatformPaymentResponse> {
    return this.billing.reversePayment(user, id, body.reason);
  }

  @Get('transactions')
  @ApiOkResponse({ type: PlatformTransactionPage })
  @ApiForbiddenResponse({ description: 'Not a platform operator.' })
  transactions(
    @CurrentUser() user: SessionUser,
    @Query() query: ListPlatformBillingByAgencyQuery,
  ): Promise<PlatformTransactionPage> {
    return this.billing.listAllTransactions(user, query);
  }

  @Get('credit-notes')
  @ApiOkResponse({ type: PlatformCreditNotePage })
  @ApiForbiddenResponse({ description: 'Not a platform operator.' })
  creditNotes(
    @CurrentUser() user: SessionUser,
    @Query() query: ListPlatformBillingByAgencyQuery,
  ): Promise<PlatformCreditNotePage> {
    return this.billing.listAllCreditNotes(user, query);
  }
}
