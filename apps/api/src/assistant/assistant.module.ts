import { Module } from '@nestjs/common';
import { AppSettingsModule } from '../app-settings/app-settings.module.js';
import { LimitsModule } from '../limits/limits.module.js';
import { ReportsModule } from '../reports/reports.module.js';
import { assistantModelProvider } from './assistant-model.js';
import { AssistantController } from './assistant.controller.js';
import { AssistantService } from './assistant.service.js';
import { JobDescriptionService } from './job-description.service.js';
import { AssistantFacts } from './assistant-facts.js';
import { PlainWriter } from './plain-writer.js';
import { SuggestionsService } from './suggestions.service.js';
import { TeamReportService } from './team-report.service.js';
import { AssistantTools } from './assistant-tools.js';
import { AssistantThrottle } from './assistant-throttle.js';
import { Clock } from '../auth/login-throttle.js';

/** The AI assistant (T-603, D-094): read-only lookups over other modules' data, run as the caller. Also drafts job descriptions (T-801), daily suggestions and team reports (T-810). */
@Module({
  imports: [AppSettingsModule, LimitsModule, ReportsModule],
  controllers: [AssistantController],
  providers: [
    assistantModelProvider,
    AssistantService,
    JobDescriptionService,
    PlainWriter,
    AssistantFacts,
    SuggestionsService,
    TeamReportService,
    AssistantTools,
    AssistantThrottle,
    Clock,
  ],
})
export class AssistantModule {}
