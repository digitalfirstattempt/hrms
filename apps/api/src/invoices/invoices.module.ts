import { Module } from '@nestjs/common';
import { MailModule } from '../mail/mail.module.js';
import { InvoiceEmailsController } from './invoice-emails.controller.js';
import { InvoiceEmailsService } from './invoice-emails.service.js';
import { InvoicesController } from './invoices.controller.js';
import { InvoicesService } from './invoices.service.js';

@Module({
  imports: [MailModule],
  controllers: [InvoicesController, InvoiceEmailsController],
  providers: [InvoicesService, InvoiceEmailsService],
})
export class InvoicesModule {}
