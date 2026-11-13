import { Module } from '@nestjs/common';
import { PlatformNotificationEventsController } from './platform-notification-events.controller.js';
import { PlatformNotificationEventsService } from './platform-notification-events.service.js';

/** Platform-wide bell kind switches (T-1633, D-1180). */
@Module({
  controllers: [PlatformNotificationEventsController],
  providers: [PlatformNotificationEventsService],
})
export class PlatformNotificationEventsModule {}
