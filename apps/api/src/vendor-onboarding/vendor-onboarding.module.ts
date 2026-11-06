import { Module } from '@nestjs/common';
import { VendorOnboardingController } from './vendor-onboarding.controller.js';
import { VendorOnboardingService } from './vendor-onboarding.service.js';

/** Vendor onboarding progress tracker (T-878, F-145, D-402 to D-404). */
@Module({
  controllers: [VendorOnboardingController],
  providers: [VendorOnboardingService],
})
export class VendorOnboardingModule {}
