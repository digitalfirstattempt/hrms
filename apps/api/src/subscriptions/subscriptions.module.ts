import { Module } from '@nestjs/common';
import { PlatformBillingModule } from '../platform-billing/platform-billing.module.js';
import { MailModule } from '../mail/mail.module.js';
import { AgencyAccessGuard, AgencyAccessService } from './agency-access.js';
import { PlatformAccessSettingsController } from './platform-access-settings.controller.js';
import { PlatformAccessSettingsService } from './platform-access-settings.service.js';
import { PlatformPlansController } from './platform-plans.controller.js';
import { PlatformPlansService } from './platform-plans.service.js';
import { PlatformSubscriptionsController } from './platform-subscriptions.controller.js';
import { PlatformSubscriptionsService } from './platform-subscriptions.service.js';
import { SubscriptionNoticesService } from './subscription-notices.service.js';
import { SubscriptionsController } from './subscriptions.controller.js';
import { SubscriptionsRunner } from './subscriptions-runner.js';
import { SubscriptionsService } from './subscriptions.service.js';

/**
 * Subscription lifecycle (T-823, F-090, D-680) and suspension (T-826, F-093, D-750). Exports the service so agency
 * registration (T-821) starts the trial and limits (T-824) read the state, and the access service and guard that
 * `AuthModule` registers right after the session guard.
 */
@Module({
  imports: [PlatformBillingModule, MailModule],
  controllers: [
    SubscriptionsController,
    PlatformSubscriptionsController,
    PlatformPlansController,
    PlatformAccessSettingsController,
  ],
  providers: [
    SubscriptionsService,
    SubscriptionsRunner,
    SubscriptionNoticesService,
    PlatformSubscriptionsService,
    PlatformPlansService,
    PlatformAccessSettingsService,
    AgencyAccessService,
    AgencyAccessGuard,
  ],
  exports: [
    SubscriptionsService,
    SubscriptionsRunner,
    AgencyAccessService,
    AgencyAccessGuard,
    PlatformSubscriptionsService,
  ],
})
export class SubscriptionsModule {}
