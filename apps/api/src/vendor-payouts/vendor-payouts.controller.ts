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
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { AdjustPayoutDto } from './dto/adjust-payout.dto.js';
import { CancelPayoutDto } from './dto/cancel-payout.dto.js';
import { ListPayoutForecastQuery } from './dto/list-payout-forecast.query.js';
import { PayoutForecastPage } from './dto/payout-forecast.response.js';
import { ListVendorPayoutsQuery } from './dto/list-vendor-payouts.query.js';
import { ApprovePayoutDto } from './dto/approve-payout.dto.js';
import { MarkPayoutPaidDto } from './dto/mark-payout-paid.dto.js';
import { PayoutApprovalReasonDto } from './dto/payout-approval-reason.dto.js';
import { ReversePayoutDto } from './dto/reverse-payout.dto.js';
import {
  VendorPayoutLedgerResponse,
  VendorPayoutLiabilityResponse,
  VendorPayoutPage,
  VendorPayoutResponse,
} from './dto/vendor-payout.response.js';
import { PayoutLiabilityService } from './payout-liability.service.js';
import {
  LiabilityNoteDto,
  NetClawbackDto,
  RecordLiabilityDto,
  RejectLiabilityDto,
} from './dto/record-liability.dto.js';
import { PayoutForecastService } from './payout-forecast.service.js';
import { VendorPayoutsService } from './vendor-payouts.service.js';

/**
 * Vendor payouts (T-702, T-514, D-100). The Owner, Accounts and Managers read (a Manager only the
 * payouts of the vendors they manage, `vendorPayoutScope`); a TL and a Recruiter get 403. Only
 * the Owner and Accounts record a payment (part or whole), reverse one, adjust a payout and cancel an unpaid due payout (T-852, D-255). Out of
 * scope = 404.
 */
@Controller('vendor-payouts')
export class VendorPayoutsController {
  constructor(
    private readonly payouts: VendorPayoutsService,
    private readonly forecasts: PayoutForecastService,
    private readonly liabilities: PayoutLiabilityService,
  ) {}

  @Get()
  @RequirePermission('vendor_payouts', 'view')
  @ApiOkResponse({ type: VendorPayoutPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListVendorPayoutsQuery,
  ): Promise<VendorPayoutPage> {
    return this.payouts.list(user, query);
  }

  /** Expected commissions of selected, not yet joined placements (T-891, F-158, D-216): not payable. */
  @Get('forecast')
  @RequirePermission('vendor_payouts', 'view')
  @ApiOkResponse({ type: PayoutForecastPage })
  forecast(
    @CurrentUser() user: SessionUser,
    @Query() query: ListPayoutForecastQuery,
  ): Promise<PayoutForecastPage> {
    return this.forecasts.forecast(user, query);
  }

  /** The payments and adjustments of one payout (T-852, F-119, D-255). */
  @Get(':id/ledger')
  @RequirePermission('vendor_payouts', 'view')
  @ApiOkResponse({ type: VendorPayoutLedgerResponse })
  @ApiNotFoundResponse({ description: 'This vendor payout was not found.' })
  ledger(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<VendorPayoutLedgerResponse> {
    return this.payouts.ledger(user, id);
  }

  /** Approves a payout whose due day has come for payment (T-850, F-117, D-325, D-326). */
  @Post(':id/approve')
  @RequirePermission('vendor_payouts', 'approve')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorPayoutResponse })
  @ApiNotFoundResponse({ description: 'This vendor payout was not found.' })
  @ApiConflictResponse({
    description:
      'Paid, cancelled, held, already approved or not eligible (no override reason given).',
  })
  @ApiForbiddenResponse({
    description: 'An override reason from anyone but the Owner.',
  })
  approve(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ApprovePayoutDto,
  ): Promise<VendorPayoutResponse> {
    return this.payouts.approve(user, id, new Date(), body);
  }

  @Post(':id/revoke-approval')
  @RequirePermission('vendor_payout_holds', 'edit')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorPayoutResponse })
  @ApiBadRequestResponse({ description: 'No reason given.' })
  @ApiNotFoundResponse({ description: 'This vendor payout was not found.' })
  @ApiConflictResponse({ description: 'The payout is not approved.' })
  revokeApproval(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: PayoutApprovalReasonDto,
  ): Promise<VendorPayoutResponse> {
    return this.payouts.revokeApproval(user, id, body);
  }

  @Post(':id/hold')
  @RequirePermission('vendor_payout_holds', 'edit')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorPayoutResponse })
  @ApiBadRequestResponse({ description: 'No reason given.' })
  @ApiNotFoundResponse({ description: 'This vendor payout was not found.' })
  @ApiConflictResponse({
    description: 'The payout is paid, cancelled or already on hold.',
  })
  hold(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: PayoutApprovalReasonDto,
  ): Promise<VendorPayoutResponse> {
    return this.payouts.hold(user, id, body);
  }

  @Post(':id/release')
  @RequirePermission('vendor_payouts', 'approve')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorPayoutResponse })
  @ApiNotFoundResponse({ description: 'This vendor payout was not found.' })
  @ApiConflictResponse({ description: 'The payout is not on hold.' })
  release(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<VendorPayoutResponse> {
    return this.payouts.release(user, id);
  }

  /** Records a replacement liability on a payout (T-851, F-118, D-351). */
  @Post(':id/liabilities')
  @RequirePermission('vendor_recoveries', 'create')
  @ApiOkResponse({ type: VendorPayoutLiabilityResponse })
  @ApiBadRequestResponse({
    description: 'Outside the replacement period, or nothing to hold back.',
  })
  @ApiNotFoundResponse({ description: 'This vendor payout was not found.' })
  @ApiConflictResponse({
    description: 'The payout is cancelled or already has a liability.',
  })
  recordLiability(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RecordLiabilityDto,
  ): Promise<VendorPayoutLiabilityResponse> {
    return this.liabilities.record(user, id, body);
  }

  @Post('liabilities/:id/approve')
  @RequirePermission('vendor_recoveries', 'approve')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorPayoutLiabilityResponse })
  @ApiNotFoundResponse({ description: 'This liability was not found.' })
  @ApiConflictResponse({ description: 'The liability is already decided.' })
  approveLiability(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: LiabilityNoteDto,
  ): Promise<VendorPayoutLiabilityResponse> {
    return this.liabilities.approve(user, id, body);
  }

  @Post('liabilities/:id/reject')
  @RequirePermission('vendor_recoveries', 'approve')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorPayoutLiabilityResponse })
  @ApiNotFoundResponse({ description: 'This liability was not found.' })
  @ApiConflictResponse({ description: 'The liability is already decided.' })
  rejectLiability(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RejectLiabilityDto,
  ): Promise<VendorPayoutLiabilityResponse> {
    return this.liabilities.reject(user, id, body);
  }

  @Post('liabilities/:id/recover')
  @RequirePermission('vendor_recoveries', 'edit')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorPayoutLiabilityResponse })
  @ApiNotFoundResponse({ description: 'This liability was not found.' })
  @ApiConflictResponse({ description: 'There is no open claw-back.' })
  recoverLiability(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: LiabilityNoteDto,
  ): Promise<VendorPayoutLiabilityResponse> {
    return this.liabilities.recover(user, id, body);
  }

  @Post('liabilities/:id/net')
  @RequirePermission('vendor_recoveries', 'edit')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Take what fits of an open claw-back off a due payout of the same vendor; the rest carries forward to later payouts (T-2303).',
  })
  @ApiOkResponse({ type: VendorPayoutLiabilityResponse })
  @ApiNotFoundResponse({
    description: 'The liability or payout was not found.',
  })
  @ApiBadRequestResponse({
    description: 'The payout is not another payout of the same vendor.',
  })
  @ApiConflictResponse({
    description:
      'There is no open claw-back left, or the payout is not due or has nothing above what is paid to take.',
  })
  netLiability(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: NetClawbackDto,
  ): Promise<VendorPayoutLiabilityResponse> {
    return this.liabilities.net(user, id, body);
  }

  @Post(':id/adjust')
  @RequirePermission('vendor_payouts', 'edit')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorPayoutResponse })
  @ApiBadRequestResponse({
    description:
      'Invalid input or what is owed would not stay above what is paid.',
  })
  @ApiNotFoundResponse({ description: 'This vendor payout was not found.' })
  @ApiConflictResponse({ description: 'The payout is paid or cancelled.' })
  adjust(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: AdjustPayoutDto,
  ): Promise<VendorPayoutResponse> {
    return this.payouts.adjust(user, id, body);
  }

  @Post(':id/pay')
  @RequirePermission('vendor_payouts', 'create')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorPayoutResponse })
  @ApiBadRequestResponse({
    description:
      'Invalid input, a date in the future or before the joining date, an amount over what is owed, or TDS above the payment.',
  })
  @ApiNotFoundResponse({ description: 'This vendor payout was not found.' })
  @ApiConflictResponse({ description: 'The payout is paid or cancelled.' })
  @ApiForbiddenResponse({
    description: 'An override reason from anyone but the Owner.',
  })
  markPaid(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: MarkPayoutPaidDto,
  ): Promise<VendorPayoutResponse> {
    return this.payouts.markPaid(user, id, body);
  }

  @Post(':id/reverse')
  @RequirePermission('vendor_payouts', 'delete')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorPayoutResponse })
  @ApiBadRequestResponse({ description: 'No reason given.' })
  @ApiNotFoundResponse({ description: 'This vendor payout was not found.' })
  @ApiConflictResponse({ description: 'No payment in force to reverse.' })
  reverse(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ReversePayoutDto,
  ): Promise<VendorPayoutResponse> {
    return this.payouts.reverse(
      user,
      id,
      body.reason,
      new Date(),
      body.paymentId,
    );
  }

  @Post(':id/cancel')
  @RequirePermission('vendor_payouts', 'delete')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorPayoutResponse })
  @ApiBadRequestResponse({ description: 'No reason given.' })
  @ApiNotFoundResponse({ description: 'This vendor payout was not found.' })
  @ApiConflictResponse({
    description: 'The payout has a payment or is cancelled.',
  })
  cancel(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CancelPayoutDto,
  ): Promise<VendorPayoutResponse> {
    return this.payouts.cancel(user, id, body.reason);
  }
}
