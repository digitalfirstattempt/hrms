import { Module } from '@nestjs/common';
import { Clock } from '../auth/login-throttle.js';
import { IntakeThrottle } from '../client-onboarding/intake-throttle.js';
import { IntakeThrottleGuard } from '../client-onboarding/intake-throttle.guard.js';
import { VendorsModule } from '../vendors/vendors.module.js';
import {
  VendorRegistrationController,
  VendorRegistrationPublicController,
} from './vendor-registration.controller.js';
import { VendorRegistrationLinksService } from './vendor-registration-links.service.js';
import { VendorRegistrationPublicService } from './vendor-registration-public.service.js';

/** Vendor self-registration through a shared link (T-1905, D-1930). */
@Module({
  imports: [VendorsModule],
  controllers: [VendorRegistrationController, VendorRegistrationPublicController],
  providers: [
    VendorRegistrationLinksService,
    VendorRegistrationPublicService,
    IntakeThrottle,
    IntakeThrottleGuard,
    Clock,
  ],
})
export class VendorRegistrationModule {}
