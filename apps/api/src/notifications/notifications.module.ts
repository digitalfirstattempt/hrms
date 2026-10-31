import { Module } from '@nestjs/common';
import { NotificationsController } from './notifications.controller.js';
import { InterviewRemindersService } from './interview-reminders.service.js';
import { NotificationsService } from './notifications.service.js';

@Module({
  controllers: [NotificationsController],
  providers: [NotificationsService, InterviewRemindersService],
})
export class NotificationsModule {}
