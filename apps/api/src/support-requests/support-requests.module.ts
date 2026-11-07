import { Module } from '@nestjs/common';
import {
  PlatformSupportController,
  SupportRequestsController,
} from './support-requests.controller.js';
import { PlatformSupportService } from './platform-support.service.js';
import { SupportRequestsService } from './support-requests.service.js';

/** SaaS support desk (T-828, F-095, D-700): the agency's requests to the platform, and the platform's side of them. */
@Module({
  controllers: [SupportRequestsController, PlatformSupportController],
  providers: [SupportRequestsService, PlatformSupportService],
})
export class SupportRequestsModule {}
