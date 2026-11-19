import { Module } from '@nestjs/common';
import { MailModule } from '../mail/mail.module.js';
import { NotificationEmailRunner } from './notification-email-runner.js';
import { NotificationEventsController } from './notification-events.controller.js';
import { NotificationEventsService } from './notification-events.service.js';

/** Delivery rules per notification kind and the email they send (T-2148, D-2148). */
@Module({
  imports: [MailModule],
  controllers: [NotificationEventsController],
  providers: [NotificationEventsService, NotificationEmailRunner],
})
export class NotificationEventsModule {}
