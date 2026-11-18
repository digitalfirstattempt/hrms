import { Module } from '@nestjs/common';
import { MailModule } from '../mail/mail.module.js';
import { RequirementReminderMailService } from './requirement-reminder-mail.service.js';
import { RequirementPipelineService } from './requirement-pipeline.service.js';
import { RequirementVendorResponsesService } from './requirement-vendor-responses.service.js';
import { RequirementsController } from './requirements.controller.js';
import { VacancyInventoryService } from './vacancy-inventory.service.js';
import { RequirementCoverRunner } from './requirement-cover-runner.js';
import { RequirementCoversService } from './requirement-covers.service.js';
import { RequirementPayoutTermsService } from './requirement-payout-terms.service.js';
import { RequirementStatusRequestsService } from './requirement-status-requests.service.js';
import { RequirementReplacementDaysService } from './requirement-replacement-days.service.js';
import { RequirementsService } from './requirements.service.js';

@Module({
  imports: [MailModule],
  controllers: [RequirementsController],
  providers: [
    RequirementsService,
    RequirementStatusRequestsService,
    RequirementReplacementDaysService,
    RequirementPipelineService,
    VacancyInventoryService,
    RequirementVendorResponsesService,
    RequirementCoversService,
    RequirementReminderMailService,
    RequirementPayoutTermsService,
    RequirementCoverRunner,
  ],
  exports: [RequirementsService, RequirementCoverRunner],
})
export class RequirementsModule {}
