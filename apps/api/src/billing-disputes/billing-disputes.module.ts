import { Module } from '@nestjs/common';
import { FileStorageService } from '../common/file-storage.service.js';
import { LimitsModule } from '../limits/limits.module.js';
import { InvoiceNotesModule } from '../invoice-notes/invoice-notes.module.js';
import { BillingDisputesController } from './billing-disputes.controller.js';
import { BillingDisputesService } from './billing-disputes.service.js';
import { InvoiceReconciliationController } from './invoice-reconciliation.controller.js';
import { InvoiceReconciliationService } from './invoice-reconciliation.service.js';

@Module({
  imports: [InvoiceNotesModule, LimitsModule],
  controllers: [BillingDisputesController, InvoiceReconciliationController],
  providers: [
    BillingDisputesService,
    InvoiceReconciliationService,
    FileStorageService,
  ],
})
export class BillingDisputesModule {}
