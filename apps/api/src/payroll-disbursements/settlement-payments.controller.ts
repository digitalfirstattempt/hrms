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
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { SETTLEMENT_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { ReverseDisbursementDto } from './dto/reverse-disbursement.dto.js';
import {
  ListSettlementPaymentsQuery,
  PaySettlementDto,
} from './dto/settlement-payment.dto.js';
import {
  SettlementPaymentPage,
  SettlementPaymentResponse,
} from './dto/settlement-payment.response.js';
import { SettlementPaymentsService } from './settlement-payments.service.js';

/**
 * Paying an approved final settlement (T-1092, F-171, D-1105). A settlement holds salary figures, so only
 * `SETTLEMENT_ROLES` (Owner, Accounts) read or write, on top of the disbursement permission.
 */
@Controller('settlement-payments')
@Roles(...SETTLEMENT_ROLES)
export class SettlementPaymentsController {
  constructor(private readonly payments: SettlementPaymentsService) {}

  @Get()
  @RequirePermission('payroll_disbursements', 'view')
  @ApiOkResponse({ type: SettlementPaymentPage })
  @ApiBadRequestResponse({ description: 'A bad month or filter.' })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListSettlementPaymentsQuery,
  ): Promise<SettlementPaymentPage> {
    return this.payments.list(user, query);
  }

  @Post()
  @RequirePermission('payroll_disbursements', 'create')
  @ApiOkResponse({ type: SettlementPaymentResponse })
  @ApiBadRequestResponse({
    description: 'A bad field, a future date, or no reason on a failure.',
  })
  @ApiNotFoundResponse({ description: 'This settlement was not found.' })
  @ApiConflictResponse({
    description:
      'The settlement is not approved, is already paid, or the reference is already recorded.',
  })
  pay(
    @CurrentUser() user: SessionUser,
    @Body() body: PaySettlementDto,
  ): Promise<SettlementPaymentResponse> {
    return this.payments.pay(user, body);
  }

  @Post(':id/reverse')
  @RequirePermission('payroll_disbursements', 'delete')
  @HttpCode(200)
  @ApiOkResponse({ type: SettlementPaymentResponse })
  @ApiBadRequestResponse({ description: 'No reason given.' })
  @ApiNotFoundResponse({ description: 'This payment was not found.' })
  @ApiConflictResponse({ description: 'Only a paid payment can be reversed.' })
  reverse(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ReverseDisbursementDto,
  ): Promise<SettlementPaymentResponse> {
    return this.payments.reverse(user, id, body);
  }
}
