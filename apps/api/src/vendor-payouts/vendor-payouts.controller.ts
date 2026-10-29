import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { VENDOR_PAYOUT_READ_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { ListVendorPayoutsQuery } from './dto/list-vendor-payouts.query.js';
import { VendorPayoutPage } from './dto/vendor-payout.response.js';
import { VendorPayoutsService } from './vendor-payouts.service.js';

/**
 * Vendor payouts (T-702, D-100). The Owner, Accounts and Managers read (a Manager only the payouts
 * of the vendors they manage, `vendorPayoutScope`); a TL and a Recruiter get 403. Writes (mark
 * paid, reverse, cancel by hand) are T-514's and are Owner and Accounts only.
 */
@Controller('vendor-payouts')
@Roles(...VENDOR_PAYOUT_READ_ROLES)
export class VendorPayoutsController {
  constructor(private readonly payouts: VendorPayoutsService) {}

  @Get()
  @ApiOkResponse({ type: VendorPayoutPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListVendorPayoutsQuery,
  ): Promise<VendorPayoutPage> {
    return this.payouts.list(user, query);
  }
}
