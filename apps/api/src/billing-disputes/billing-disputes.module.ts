import { Module } from '@nestjs/common';
import { InvoiceNotesModule } from '../invoice-notes/invoice-notes.module.js';
import { BillingDisputesController } from './billing-disputes.controller.js';
import { BillingDisputesService } from './billing-disputes.service.js';
import { InvoiceReconciliationController } from './invoice-reconciliation.controller.js';
import { InvoiceReconciliationService } from './invoice-reconciliation.service.js';

@Module({
  imports: [InvoiceNotesModule],
  controllers: [BillingDisputesController, InvoiceReconciliationController],
  providers: [BillingDisputesService, InvoiceReconciliationService],
})
export class BillingDisputesModule {}
