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
import {
  VENDOR_PAYOUT_READ_ROLES,
  VENDOR_PAYOUT_WRITE_ROLES,
} from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { CancelPayoutDto } from './dto/cancel-payout.dto.js';
import { ListPayoutForecastQuery } from './dto/list-payout-forecast.query.js';
import { PayoutForecastPage } from './dto/payout-forecast.response.js';
import { ListVendorPayoutsQuery } from './dto/list-vendor-payouts.query.js';
import { MarkPayoutPaidDto } from './dto/mark-payout-paid.dto.js';
import { ReversePayoutDto } from './dto/reverse-payout.dto.js';
import {
  VendorPayoutPage,
  VendorPayoutResponse,
} from './dto/vendor-payout.response.js';
import { PayoutForecastService } from './payout-forecast.service.js';
import { VendorPayoutsService } from './vendor-payouts.service.js';

/**
 * Vendor payouts (T-702, T-514, D-100). The Owner, Accounts and Managers read (a Manager only the
 * payouts of the vendors they manage, `vendorPayoutScope`); a TL and a Recruiter get 403. Only
 * the Owner and Accounts mark a payout paid, reverse a payment and cancel a due payout. Out of
 * scope = 404.
 */
@Controller('vendor-payouts')
@Roles(...VENDOR_PAYOUT_READ_ROLES)
export class VendorPayoutsController {
  constructor(
    private readonly payouts: VendorPayoutsService,
    private readonly forecasts: PayoutForecastService,
  ) {}

  @Get()
  @ApiOkResponse({ type: VendorPayoutPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListVendorPayoutsQuery,
  ): Promise<VendorPayoutPage> {
    return this.payouts.list(user, query);
  }

  /** Expected commissions of selected, not yet joined placements (T-891, F-158, D-216): not payable. */
  @Get('forecast')
  @ApiOkResponse({ type: PayoutForecastPage })
  forecast(
    @CurrentUser() user: SessionUser,
    @Query() query: ListPayoutForecastQuery,
  ): Promise<PayoutForecastPage> {
    return this.forecasts.forecast(user, query);
  }

  @Post(':id/pay')
  @Roles(...VENDOR_PAYOUT_WRITE_ROLES)
  @HttpCode(200)
  @ApiOkResponse({ type: VendorPayoutResponse })
  @ApiBadRequestResponse({
    description:
      'Invalid input, a date in the future or before the joining date, or TDS above the payout.',
  })
  @ApiNotFoundResponse({ description: 'This vendor payout was not found.' })
  @ApiConflictResponse({ description: 'The payout is paid or cancelled.' })
  markPaid(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: MarkPayoutPaidDto,
  ): Promise<VendorPayoutResponse> {
    return this.payouts.markPaid(user, id, body);
  }

  @Post(':id/reverse')
  @Roles(...VENDOR_PAYOUT_WRITE_ROLES)
  @HttpCode(200)
  @ApiOkResponse({ type: VendorPayoutResponse })
  @ApiBadRequestResponse({ description: 'No reason given.' })
  @ApiNotFoundResponse({ description: 'This vendor payout was not found.' })
  @ApiConflictResponse({ description: 'The payout is not paid.' })
  reverse(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ReversePayoutDto,
  ): Promise<VendorPayoutResponse> {
    return this.payouts.reverse(user, id, body.reason);
  }

  @Post(':id/cancel')
  @Roles(...VENDOR_PAYOUT_WRITE_ROLES)
  @HttpCode(200)
  @ApiOkResponse({ type: VendorPayoutResponse })
  @ApiBadRequestResponse({ description: 'No reason given.' })
  @ApiNotFoundResponse({ description: 'This vendor payout was not found.' })
  @ApiConflictResponse({ description: 'The payout is paid or cancelled.' })
  cancel(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CancelPayoutDto,
  ): Promise<VendorPayoutResponse> {
    return this.payouts.cancel(user, id, body.reason);
  }
}
