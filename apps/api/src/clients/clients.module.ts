import { Module } from '@nestjs/common';
import { ClientContactsController } from './client-contacts.controller.js';
import { ClientContactsService } from './client-contacts.service.js';
import { ClientsController } from './clients.controller.js';
import { ClientsService } from './clients.service.js';

@Module({
  controllers: [ClientsController, ClientContactsController],
  providers: [ClientsService, ClientContactsService],
})
export class ClientsModule {}
