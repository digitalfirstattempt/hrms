import { Module } from '@nestjs/common';
import { AppSettingsModule } from '../app-settings/app-settings.module.js';
import { ClientsModule } from '../clients/clients.module.js';
import { FileStorageService } from '../common/file-storage.service.js';
import { LimitsModule } from '../limits/limits.module.js';
import { MailModule } from '../mail/mail.module.js';
import { PermissionsModule } from '../permissions/permissions.module.js';
import { RequirementReminderMailService } from './requirement-reminder-mail.service.js';
import { RequirementPipelineService } from './requirement-pipeline.service.js';
import { RequirementVendorResponsesService } from './requirement-vendor-responses.service.js';
import { RequirementsController } from './requirements.controller.js';
import { VacancyInventoryService } from './vacancy-inventory.service.js';
import { RequirementClientOptionsService } from './requirement-client-options.service.js';
import { RequirementCoverRunner } from './requirement-cover-runner.js';
import { RequirementCoversService } from './requirement-covers.service.js';
import { RequirementJdFileService } from './requirement-jd-file.service.js';
import { RequirementPayoutTermsService } from './requirement-payout-terms.service.js';
import { RequirementStatusRequestsService } from './requirement-status-requests.service.js';
import { RequirementReplacementDaysService } from './requirement-replacement-days.service.js';
import { RequirementsService } from './requirements.service.js';

@Module({
  imports: [
    MailModule,
    LimitsModule,
    ClientsModule,
    PermissionsModule,
    AppSettingsModule,
  ],
  controllers: [RequirementsController],
  providers: [
    RequirementsService,
    RequirementStatusRequestsService,
    RequirementReplacementDaysService,
    RequirementPipelineService,
    VacancyInventoryService,
    RequirementClientOptionsService,
    RequirementVendorResponsesService,
    RequirementCoversService,
    RequirementReminderMailService,
    RequirementPayoutTermsService,
    RequirementJdFileService,
    FileStorageService,
    RequirementCoverRunner,
  ],
  exports: [RequirementsService, RequirementCoverRunner],
})
export class RequirementsModule {}
