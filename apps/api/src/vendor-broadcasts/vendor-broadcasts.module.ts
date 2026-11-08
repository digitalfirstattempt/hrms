import { Module } from '@nestjs/common';
import { VendorVisibilityModule } from '../vendor-visibility/vendor-visibility.module.js';
import { VendorBroadcastsController } from './vendor-broadcasts.controller.js';
import { VendorBroadcastsService } from './vendor-broadcasts.service.js';
import { VendorPortalBroadcastsController } from './vendor-portal-broadcasts.controller.js';
import { VendorPortalBroadcastsService } from './vendor-portal-broadcasts.service.js';
import { VendorPortalJobOpenNoticesController } from './vendor-portal-job-open-notices.controller.js';
import { VendorPortalJobOpenNoticesService } from './vendor-portal-job-open-notices.service.js';

@Module({
  imports: [VendorVisibilityModule],
  controllers: [
    VendorBroadcastsController,
    VendorPortalBroadcastsController,
    VendorPortalJobOpenNoticesController,
  ],
  providers: [
    VendorBroadcastsService,
    VendorPortalBroadcastsService,
    VendorPortalJobOpenNoticesService,
  ],
})
export class VendorBroadcastsModule {}
