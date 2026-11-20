import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { storedFileDownload } from '../common/stored-file-download.js';
import { VendorPortal } from '../auth/audience.decorator.js';
import { CurrentVendor } from '../auth/current-vendor.decorator.js';
import type { VendorSession } from '../auth/vendor-session.js';
import { EarningsSummaryResponse } from '../common/earnings.response.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { PortalPayoutPage } from './dto/vendor-payout.response.js';
import { VendorPortalPayoutsService } from './vendor-portal-payouts.service.js';

/**
 * The signed-in vendor's own payouts (T-702, D-041, D-100), read only. `@VendorPortal()` as for the
 * other portal controllers: a staff session is 401 here and a vendor session is 401 on every staff
 * route; no roles. The vendor id comes from the session, never from the request.
 */
@Controller('vendor-portal/payouts')
@VendorPortal()
export class VendorPortalPayoutsController {
  constructor(private readonly payouts: VendorPortalPayoutsService) {}

  @Get()
  @ApiOkResponse({ type: PortalPayoutPage })
  @ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
  list(
    @CurrentVendor() vendor: VendorSession,
    @Query() query: PaginationQuery,
  ): Promise<PortalPayoutPage> {
    return this.payouts.list(vendor, query);
  }

  /** The vendor's own payouts as expected, received, due, overdue and held, tied to the client's receipts (T-2155, FLOW-049). */
  @Get('earnings')
  @ApiOkResponse({ type: EarningsSummaryResponse })
  @ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
  earnings(
    @CurrentVendor() vendor: VendorSession,
  ): Promise<EarningsSummaryResponse> {
    return this.payouts.earnings(vendor);
  }

  /** The signed PDF of the agreement version this payout was raised under (T-1006, D-961). Main login only. */
  @Get(':id/agreement')
  @ApiProduces('application/pdf')
  @ApiOkResponse({
    description: 'The signed PDF, as an attachment.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiNotFoundResponse({
    description: 'Not your payout, no version, or no PDF on it.',
  })
  async agreement(
    @CurrentVendor() vendor: VendorSession,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<StreamableFile> {
    return storedFileDownload(await this.payouts.agreementPdf(vendor, id));
  }
}
