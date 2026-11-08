import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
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
import { INVOICE_WRITE_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { PaymentOverviewResponse } from './dto/payment-overview.response.js';
import { ListPaymentsQuery } from './dto/list-payments.query.js';
import { PaymentPage, PaymentResponse } from './dto/payment.response.js';
import { RecordPaymentDto } from './dto/record-payment.dto.js';
import { ReversePaymentDto } from './dto/reverse-payment.dto.js';
import { PaymentsService } from './payments.service.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';

/**
 * Client payments against invoices (T-502, D-039). The Owner, Accounts and Managers read (the
 * `payments` NavItem; a Manager only their own clients', `paymentScope`); only the Owner and
 * Accounts record and reverse. Out of scope = 404.
 */
@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Get()
  @RequirePermission('payments', 'view')
  @ApiOkResponse({ type: PaymentPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListPaymentsQuery,
  ): Promise<PaymentPage> {
    return this.payments.list(user, query);
  }

  /** Declared before `:id`, so `overview` is never read as an id. */
  @Get('overview')
  @RequirePermission('payments', 'view')
  @ApiOkResponse({ type: PaymentOverviewResponse })
  overview(@CurrentUser() user: SessionUser): Promise<PaymentOverviewResponse> {
    return this.payments.overview(user);
  }

  @Get(':id')
  @RequirePermission('payments', 'view')
  @ApiOkResponse({ type: PaymentResponse })
  @ApiNotFoundResponse({ description: 'This payment was not found.' })
  findOne(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PaymentResponse> {
    return this.payments.findOne(user, id);
  }

  @Post()
  @RequirePermission('payments', 'create')
  @ApiCreatedResponse({ type: PaymentResponse })
  @ApiBadRequestResponse({
    description:
      'Invalid input, a date in the future, or more than is still due on the invoice.',
  })
  @ApiNotFoundResponse({ description: 'This invoice was not found.' })
  @ApiConflictResponse({ description: 'The invoice is void.' })
  record(
    @CurrentUser() user: SessionUser,
    @Body() body: RecordPaymentDto,
  ): Promise<PaymentResponse> {
    return this.payments.record(user, body);
  }

  @Post(':id/reverse')
  @RequirePermission('payments', 'delete')
  @HttpCode(200)
  @ApiOkResponse({ type: PaymentResponse })
  @ApiBadRequestResponse({ description: 'No reason given.' })
  @ApiNotFoundResponse({ description: 'This payment was not found.' })
  @ApiConflictResponse({ description: 'This payment is already reversed.' })
  reverse(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ReversePaymentDto,
  ): Promise<PaymentResponse> {
    return this.payments.reverse(user, id, body.reason);
  }
}
