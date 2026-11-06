import { Module } from '@nestjs/common';
import { AppSettingsModule } from '../app-settings/app-settings.module.js';
import { ClientsModule } from '../clients/clients.module.js';
import { MailModule } from '../mail/mail.module.js';
import { InvoiceEmailsController } from './invoice-emails.controller.js';
import { InvoiceEmailsService } from './invoice-emails.service.js';
import { InvoicesController } from './invoices.controller.js';
import { InvoicesService } from './invoices.service.js';

@Module({
  imports: [MailModule, AppSettingsModule, ClientsModule],
  controllers: [InvoicesController, InvoiceEmailsController],
  providers: [InvoicesService, InvoiceEmailsService],
  exports: [InvoicesService],
})
export class InvoicesModule {}
