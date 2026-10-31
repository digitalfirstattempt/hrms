import { Module } from '@nestjs/common';
import { AllClientEscalationsController } from './all-client-escalations.controller.js';
import { ClientContactsController } from './client-contacts.controller.js';
import { ClientContactsService } from './client-contacts.service.js';
import { ClientEscalationsController } from './client-escalations.controller.js';
import { ClientEscalationsService } from './client-escalations.service.js';
import { ClientsController } from './clients.controller.js';
import { ClientsService } from './clients.service.js';

@Module({
  controllers: [
    ClientsController,
    ClientContactsController,
    ClientEscalationsController,
    AllClientEscalationsController,
  ],
  providers: [ClientsService, ClientContactsService, ClientEscalationsService],
})
export class ClientsModule {}
