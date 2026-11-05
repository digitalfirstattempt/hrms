import { Module } from '@nestjs/common';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { AutomationApprovalsService } from './automation-approvals.service.js';
import { AutomationRulesService } from './automation-rules.service.js';
import { AutomationRunnerService } from './automation-runner.service.js';
import {
  AutomationApprovalsController,
  AutomationRulesController,
  AutomationRunsController,
} from './automation.controller.js';

/**
 * Workflow automation (T-871, F-138). Rules react to the events `WebhookDeliveryService.emit` announces (T-872), so the
 * modules that emit need no change. Importing this module registers the listener (`AutomationRunnerService.onModuleInit`).
 */
@Module({
  imports: [IntegrationsModule, TasksModule],
  controllers: [
    AutomationRulesController,
    AutomationRunsController,
    AutomationApprovalsController,
  ],
  providers: [
    AutomationRulesService,
    AutomationRunnerService,
    AutomationApprovalsService,
  ],
})
export class AutomationModule {}
