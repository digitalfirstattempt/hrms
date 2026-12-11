import { Module } from '@nestjs/common';
import { AppSettingsModule } from '../app-settings/app-settings.module.js';
import { LimitsModule } from '../limits/limits.module.js';
import { ClientsModule } from '../clients/clients.module.js';
import { PlanLimitNoticesService } from './plan-limit-notices.service.js';
import { NotificationsController } from './notifications.controller.js';
import { InterviewRemindersService } from './interview-reminders.service.js';
import { SlaEscalationService } from './sla-escalation.service.js';
import { ExpectedInvoiceNoticesService } from './expected-invoice-notices.service.js';
import { OverdueInvoiceNoticesService } from './overdue-invoice-notices.service.js';
import { VendorDocumentNoticesService } from './vendor-document-notices.service.js';
import { VendorPayoutNoticesService } from './vendor-payout-notices.service.js';
import { DueDateNoticesService } from './due-date-notices.service.js';
import { IncentiveNoticesService } from './incentive-notices.service.js';
import { ReplacementNoticesService } from './replacement-notices.service.js';
import { ReplacementNoticeRunner } from './replacement-notice-runner.js';
import { NotificationsService } from './notifications.service.js';

@Module({
  imports: [AppSettingsModule, LimitsModule, ClientsModule],
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    InterviewRemindersService,
    SlaEscalationService,
    OverdueInvoiceNoticesService,
    ExpectedInvoiceNoticesService,
    VendorDocumentNoticesService,
    VendorPayoutNoticesService,
    IncentiveNoticesService,
    DueDateNoticesService,
    ReplacementNoticesService,
    ReplacementNoticeRunner,
    PlanLimitNoticesService,
  ],
})
export class NotificationsModule {}
