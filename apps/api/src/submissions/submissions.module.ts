import { Module } from '@nestjs/common';
import { AppSettingsModule } from '../app-settings/app-settings.module.js';
import { ClientsModule } from '../clients/clients.module.js';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { MailModule } from '../mail/mail.module.js';
import { PrescreeningModule } from '../prescreening/prescreening.module.js';
import { ClientTrackerOptionsService } from './client-tracker-options.service.js';
import { ClientTrackerExportService } from './client-tracker-export.service.js';
import { SubmissionsController } from './submissions.controller.js';
import { SubmissionsService } from './submissions.service.js';

@Module({
  imports: [
    PrescreeningModule,
    IntegrationsModule,
    MailModule,
    ClientsModule,
    AppSettingsModule,
  ],
  controllers: [SubmissionsController],
  providers: [
    SubmissionsService,
    ClientTrackerOptionsService,
    ClientTrackerExportService,
  ],
  exports: [SubmissionsService],
})
export class SubmissionsModule {}
