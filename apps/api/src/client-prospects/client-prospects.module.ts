import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module.js';
import { ClientInquiriesService } from './client-inquiries.service.js';
import {
  ClientInquiriesController,
  ClientInquiryRoutesController,
  ClientProspectsController,
} from './client-prospects.controller.js';
import { ClientProspectsService } from './client-prospects.service.js';

@Module({
  imports: [ClientsModule],
  controllers: [
    ClientProspectsController,
    ClientInquiriesController,
    ClientInquiryRoutesController,
  ],
  providers: [ClientProspectsService, ClientInquiriesService],
})
export class ClientProspectsModule {}
