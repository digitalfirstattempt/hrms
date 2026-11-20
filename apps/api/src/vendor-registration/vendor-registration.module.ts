import { Module } from '@nestjs/common';
import { AppSettingsModule } from '../app-settings/app-settings.module.js';
import { Clock } from '../auth/login-throttle.js';
import { IntakeThrottle } from '../client-onboarding/intake-throttle.js';
import { IntakeThrottleGuard } from '../client-onboarding/intake-throttle.guard.js';
import { FileStorageService } from '../common/file-storage.service.js';
import { LimitsModule } from '../limits/limits.module.js';
import { MailModule } from '../mail/mail.module.js';
import { VendorsModule } from '../vendors/vendors.module.js';
import {
  VendorRegistrationController,
  VendorRegistrationPublicController,
  VendorRegistrationPublicPageController,
  VendorPublicRegistrationController,
} from './vendor-registration.controller.js';
import { VendorRegistrationDraftsService } from './vendor-registration-drafts.service.js';
import { VendorRegistrationLinksService } from './vendor-registration-links.service.js';
import { VendorRegistrationPublicService } from './vendor-registration-public.service.js';

/** Vendor self-registration through a shared link (T-1905, D-1930) or the agency's public page (T-2049, D-2141). */
@Module({
  imports: [VendorsModule, AppSettingsModule, LimitsModule, MailModule],
  controllers: [
    VendorRegistrationController,
    VendorRegistrationPublicController,
    VendorRegistrationPublicPageController,
    VendorPublicRegistrationController,
  ],
  providers: [
    VendorRegistrationLinksService,
    VendorRegistrationPublicService,
    VendorRegistrationDraftsService,
    IntakeThrottle,
    IntakeThrottleGuard,
    Clock,
    FileStorageService,
  ],
})
export class VendorRegistrationModule {}
