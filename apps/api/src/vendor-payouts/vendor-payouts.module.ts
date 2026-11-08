import { Module } from '@nestjs/common';
import { FileStorageService } from '../common/file-storage.service.js';
import { LimitsModule } from '../limits/limits.module.js';
import { VendorAgreementFileService } from '../vendors/vendor-agreement-file.service.js';
import { PayoutLiabilityService } from './payout-liability.service.js';
import { PayoutForecastService } from './payout-forecast.service.js';
import { VendorPayoutsController } from './vendor-payouts.controller.js';
import { VendorPayoutsService } from './vendor-payouts.service.js';
import { VendorPortalPayoutsController } from './vendor-portal-payouts.controller.js';
import { VendorPortalPayoutsService } from './vendor-portal-payouts.service.js';

/**
 * Vendor payouts (T-702, D-100): the staff read list, the vendor portal's own list, and (in
 * `payout-sync.ts`) the creation and cancellation that `SubmissionsService.move` calls. T-514 adds
 * recording a payment here.
 */
@Module({
  imports: [LimitsModule],
  controllers: [VendorPayoutsController, VendorPortalPayoutsController],
  providers: [
    VendorPayoutsService,
    VendorPortalPayoutsService,
    PayoutForecastService,
    PayoutLiabilityService,
    VendorAgreementFileService,
    FileStorageService,
  ],
  exports: [PayoutForecastService],
})
export class VendorPayoutsModule {}
