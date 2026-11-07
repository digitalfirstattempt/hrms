import { Module } from '@nestjs/common';
import { PlatformBillingModule } from '../platform-billing/platform-billing.module.js';
import { SubscriptionsController } from './subscriptions.controller.js';
import { SubscriptionsRunner } from './subscriptions-runner.js';
import { SubscriptionsService } from './subscriptions.service.js';

/**
 * Subscription lifecycle (T-823, F-090, D-680). Exports the service so agency registration (T-821) starts the trial and
 * limits (T-824) and suspension (T-826) read the state.
 */
@Module({
  imports: [PlatformBillingModule],
  controllers: [SubscriptionsController],
  providers: [SubscriptionsService, SubscriptionsRunner],
  exports: [SubscriptionsService, SubscriptionsRunner],
})
export class SubscriptionsModule {}
