import { Module } from '@nestjs/common';
import { AppSettingsModule } from '../app-settings/app-settings.module.js';
import { ClientsModule } from '../clients/clients.module.js';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { JoiningDocumentsController } from './joining-documents.controller.js';
import { JoiningDocumentsService } from './joining-documents.service.js';
import { JoiningsController } from './joinings.controller.js';
import { JoiningsService } from './joinings.service.js';

@Module({
  imports: [IntegrationsModule, ClientsModule, AppSettingsModule],
  controllers: [JoiningsController, JoiningDocumentsController],
  providers: [JoiningsService, JoiningDocumentsService],
})
export class JoiningsModule {}
