import { Module } from '@nestjs/common';
import { InvoiceNotesModule } from '../invoice-notes/invoice-notes.module.js';
import { BillingDisputesController } from './billing-disputes.controller.js';
import { BillingDisputesService } from './billing-disputes.service.js';

@Module({
  imports: [InvoiceNotesModule],
  controllers: [BillingDisputesController],
  providers: [BillingDisputesService],
})
export class BillingDisputesModule {}
