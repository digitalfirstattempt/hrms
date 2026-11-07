import { Module } from '@nestjs/common';
import { MailModule } from '../mail/mail.module.js';
import {
  PlatformBillingController,
  SubscriptionBillingController,
} from './platform-billing.controller.js';
import { PlatformBillingService } from './platform-billing.service.js';
import { PlatformInvoiceNoticesService } from './platform-invoice-notices.service.js';

/**
 * SaaS subscription billing (T-825, F-092, D-740). Exports the service so the subscription renewal (T-823) can issue the
 * invoice of a new period through `issueForPeriod`.
 */
@Module({
  imports: [MailModule],
  controllers: [SubscriptionBillingController, PlatformBillingController],
  providers: [PlatformBillingService, PlatformInvoiceNoticesService],
  exports: [PlatformBillingService, PlatformInvoiceNoticesService],
})
export class PlatformBillingModule {}
