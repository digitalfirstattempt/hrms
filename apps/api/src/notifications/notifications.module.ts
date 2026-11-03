import { Module } from '@nestjs/common';
import { AppSettingsModule } from '../app-settings/app-settings.module.js';
import { NotificationsController } from './notifications.controller.js';
import { InterviewRemindersService } from './interview-reminders.service.js';
import { SlaEscalationService } from './sla-escalation.service.js';
import { OverdueInvoiceNoticesService } from './overdue-invoice-notices.service.js';
import { VendorDocumentNoticesService } from './vendor-document-notices.service.js';
import { NotificationsService } from './notifications.service.js';

@Module({
  imports: [AppSettingsModule],
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    InterviewRemindersService,
    SlaEscalationService,
    OverdueInvoiceNoticesService,
    VendorDocumentNoticesService,
  ],
})
export class NotificationsModule {}
