import {
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadGatewayResponse,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { INVOICE_WRITE_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import {
  InvoiceEmailPage,
  InvoiceEmailResponse,
} from './dto/invoice-email.response.js';
import { ListInvoiceEmailsQuery } from './dto/list-invoice-emails.query.js';
import { InvoiceEmailsService } from './invoice-emails.service.js';

/**
 * Mailing an invoice to the client's primary contact (T-511, D-099), reminding them of an overdue one
 * (T-517) and the history of those mails.
 * The Owner and Accounts only (`INVOICE_WRITE_ROLES`); an invoice out of scope is a 404.
 */
@Controller('invoices/:id')
@Roles(...INVOICE_WRITE_ROLES)
export class InvoiceEmailsController {
  constructor(private readonly emails: InvoiceEmailsService) {}

  @Get('emails')
  @ApiOkResponse({ type: InvoiceEmailPage })
  @ApiNotFoundResponse({ description: 'This invoice was not found.' })
  list(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListInvoiceEmailsQuery,
  ): Promise<InvoiceEmailPage> {
    return this.emails.list(user, id, query);
  }

  @Post('email')
  @HttpCode(200)
  @ApiOkResponse({
    type: InvoiceEmailResponse,
    description: 'The mail was accepted by the mail server.',
  })
  @ApiBadRequestResponse({
    description:
      'The client has no primary contact with a valid email address.',
  })
  @ApiNotFoundResponse({ description: 'This invoice was not found.' })
  @ApiConflictResponse({
    description: 'The invoice is void, or email is not set up.',
  })
  @ApiBadGatewayResponse({
    description: 'The mail server did not accept the mail.',
  })
  send(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<InvoiceEmailResponse> {
    return this.emails.send(user, id);
  }

  @Post('remind')
  @HttpCode(200)
  @ApiOkResponse({
    type: InvoiceEmailResponse,
    description: 'The reminder was accepted by the mail server.',
  })
  @ApiBadRequestResponse({
    description:
      'The client has no primary contact with a valid email address.',
  })
  @ApiNotFoundResponse({ description: 'This invoice was not found.' })
  @ApiConflictResponse({
    description:
      'The invoice is void or not overdue, the last reminder is too recent, or email is not set up.',
  })
  @ApiBadGatewayResponse({
    description: 'The mail server did not accept the mail.',
  })
  remind(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<InvoiceEmailResponse> {
    return this.emails.remind(user, id);
  }
}
