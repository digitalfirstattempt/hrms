import { Module } from '@nestjs/common';
import {
  PlatformBillingController,
  SubscriptionBillingController,
} from './platform-billing.controller.js';
import { PlatformBillingService } from './platform-billing.service.js';

/**
 * SaaS subscription billing (T-825, F-092, D-740). Exports the service so the subscription renewal (T-823) can issue the
 * invoice of a new period through `issueForPeriod`.
 */
@Module({
  controllers: [SubscriptionBillingController, PlatformBillingController],
  providers: [PlatformBillingService],
  exports: [PlatformBillingService],
})
export class PlatformBillingModule {}
