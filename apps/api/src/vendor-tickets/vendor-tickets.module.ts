import { Module } from '@nestjs/common';
import { FileStorageService } from '../common/file-storage.service.js';
import { VendorPortalTicketsController } from './vendor-portal-tickets.controller.js';
import { VendorPortalTicketsService } from './vendor-portal-tickets.service.js';
import { VendorTicketsController } from './vendor-tickets.controller.js';
import { VendorTicketsService } from './vendor-tickets.service.js';

/** Vendor support and payout dispute desk (T-884, F-151, D-219 to D-221): staff side and the vendor portal's own. */
@Module({
  controllers: [VendorTicketsController, VendorPortalTicketsController],
  providers: [
    VendorTicketsService,
    VendorPortalTicketsService,
    FileStorageService,
  ],
})
export class VendorTicketsModule {}
