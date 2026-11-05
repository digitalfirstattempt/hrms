import { Module } from '@nestjs/common';
import { AppSettingsModule } from '../app-settings/app-settings.module.js';
import { FileStorageService } from '../common/file-storage.service.js';
import { AllClientEscalationsController } from './all-client-escalations.controller.js';
import { ClientAgreementsController } from './client-agreements.controller.js';
import { ClientAgreementsService } from './client-agreements.service.js';
import { ClientCommercialController } from './client-commercial.controller.js';
import { ClientCommercialService } from './client-commercial.service.js';
import { ClientContactsController } from './client-contacts.controller.js';
import { ClientContactsService } from './client-contacts.service.js';
import { ClientEscalationsController } from './client-escalations.controller.js';
import { ClientEscalationsService } from './client-escalations.service.js';
import { ClientsController } from './clients.controller.js';
import { ClientsService } from './clients.service.js';

@Module({
  imports: [AppSettingsModule],
  controllers: [
    ClientsController,
    ClientCommercialController,
    ClientContactsController,
    ClientAgreementsController,
    ClientEscalationsController,
    AllClientEscalationsController,
  ],
  providers: [
    ClientsService,
    ClientCommercialService,
    ClientContactsService,
    ClientEscalationsService,
    ClientAgreementsService,
    FileStorageService,
  ],
  exports: [ClientsService],
})
export class ClientsModule {}
