import { Module } from '@nestjs/common';
import { RequirementPipelineService } from './requirement-pipeline.service.js';
import { RequirementVendorResponsesService } from './requirement-vendor-responses.service.js';
import { RequirementsController } from './requirements.controller.js';
import { VacancyInventoryService } from './vacancy-inventory.service.js';
import { RequirementCoverRunner } from './requirement-cover-runner.js';
import { RequirementCoversService } from './requirement-covers.service.js';
import { RequirementPayoutTermsService } from './requirement-payout-terms.service.js';
import { RequirementStatusRequestsService } from './requirement-status-requests.service.js';
import { RequirementsService } from './requirements.service.js';

@Module({
  controllers: [RequirementsController],
  providers: [
    RequirementsService,
    RequirementStatusRequestsService,
    RequirementPipelineService,
    VacancyInventoryService,
    RequirementVendorResponsesService,
    RequirementCoversService,
    RequirementPayoutTermsService,
    RequirementCoverRunner,
  ],
  exports: [RequirementsService, RequirementCoverRunner],
})
export class RequirementsModule {}
