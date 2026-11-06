import { Module } from '@nestjs/common';
import { AppSettingsModule } from '../app-settings/app-settings.module.js';
import { VendorPerformanceService } from '../vendors/vendor-performance.service.js';
import { VendorVisibilityController } from './vendor-visibility.controller.js';
import { VendorVisibilityService } from './vendor-visibility.service.js';

/** Import to inject `VendorVisibilityService` (T-883, D-360): the portal's modules read their jobs through it. */
@Module({
  imports: [AppSettingsModule],
  controllers: [VendorVisibilityController],
  providers: [VendorVisibilityService, VendorPerformanceService],
  exports: [VendorVisibilityService],
})
export class VendorVisibilityModule {}
