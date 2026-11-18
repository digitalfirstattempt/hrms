import { Module } from '@nestjs/common';
import { AppSettingsModule } from '../app-settings/app-settings.module.js';
import { Clock } from '../auth/login-throttle.js';
import { IntakeThrottle } from '../client-onboarding/intake-throttle.js';
import { IntakeThrottleGuard } from '../client-onboarding/intake-throttle.guard.js';
import { ClientsModule } from '../clients/clients.module.js';
import { ClientInquiriesService } from './client-inquiries.service.js';
import {
  ClientInquiriesController,
  ClientInquiryPublicPageController,
  ClientInquiryRoutesController,
  ClientProspectsController,
  PublicClientInquiriesController,
} from './client-prospects.controller.js';
import { ClientProspectsService } from './client-prospects.service.js';

@Module({
  imports: [ClientsModule, AppSettingsModule],
  controllers: [
    ClientProspectsController,
    ClientInquiryPublicPageController,
    ClientInquiriesController,
    ClientInquiryRoutesController,
    PublicClientInquiriesController,
  ],
  providers: [
    ClientProspectsService,
    ClientInquiriesService,
    IntakeThrottle,
    IntakeThrottleGuard,
    Clock,
  ],
})
export class ClientProspectsModule {}
