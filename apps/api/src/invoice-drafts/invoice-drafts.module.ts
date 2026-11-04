import { Module } from '@nestjs/common';
import { InvoicesModule } from '../invoices/invoices.module.js';
import { InvoiceDraftsController } from './invoice-drafts.controller.js';
import { InvoiceDraftsService } from './invoice-drafts.service.js';

@Module({
  imports: [InvoicesModule],
  controllers: [InvoiceDraftsController],
  providers: [InvoiceDraftsService],
})
export class InvoiceDraftsModule {}
