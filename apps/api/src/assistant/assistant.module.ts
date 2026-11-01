import { Module } from '@nestjs/common';
import { AppSettingsModule } from '../app-settings/app-settings.module.js';
import { ReportsModule } from '../reports/reports.module.js';
import { assistantModelProvider } from './assistant-model.js';
import { AssistantController } from './assistant.controller.js';
import { AssistantService } from './assistant.service.js';
import { JobDescriptionService } from './job-description.service.js';
import { AssistantTools } from './assistant-tools.js';
import { AssistantThrottle } from './assistant-throttle.js';
import { Clock } from '../auth/login-throttle.js';

/** The AI assistant (T-603, D-094): read-only lookups over other modules' data, run as the caller. Also drafts job descriptions (T-801). */
@Module({
  imports: [AppSettingsModule, ReportsModule],
  controllers: [AssistantController],
  providers: [
    assistantModelProvider,
    AssistantService,
    JobDescriptionService,
    AssistantTools,
    AssistantThrottle,
    Clock,
  ],
})
export class AssistantModule {}
