import { Module } from '@nestjs/common';
import { AgencyBrandingModule } from '../agency-branding/agency-branding.module.js';
import { AppSettingsModule } from '../app-settings/app-settings.module.js';
import { ClientsModule } from '../clients/clients.module.js';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { MailModule } from '../mail/mail.module.js';
import { InvoiceEmailsController } from './invoice-emails.controller.js';
import { InvoiceEmailsService } from './invoice-emails.service.js';
import { InvoicesController } from './invoices.controller.js';
import { InvoicesService } from './invoices.service.js';
import { StaffingExtraDefaultsController } from './staffing-extra-defaults.controller.js';
import { StaffingExtrasController } from './staffing-extras.controller.js';
import { StaffingExtrasService } from './staffing-extras.service.js';
import { StaffingInvoicesController } from './staffing-invoices.controller.js';
import { StaffingBulkService } from './staffing-bulk.service.js';
import { StaffingInvoicesService } from './staffing-invoices.service.js';

@Module({
  imports: [
    MailModule,
    AppSettingsModule,
    AgencyBrandingModule,
    ClientsModule,
    IntegrationsModule,
  ],
  controllers: [
    InvoicesController,
    InvoiceEmailsController,
    StaffingInvoicesController,
    StaffingExtrasController,
    StaffingExtraDefaultsController,
  ],
  providers: [
    InvoicesService,
    InvoiceEmailsService,
    StaffingInvoicesService,
    StaffingBulkService,
    StaffingExtrasService,
  ],
  exports: [InvoicesService, StaffingInvoicesService],
})
export class InvoicesModule {}
