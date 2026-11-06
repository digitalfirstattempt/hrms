import { Module } from '@nestjs/common';
import { InvoiceNotesController } from './invoice-notes.controller.js';
import { InvoiceNotesService } from './invoice-notes.service.js';

@Module({
  controllers: [InvoiceNotesController],
  providers: [InvoiceNotesService],
  exports: [InvoiceNotesService],
})
export class InvoiceNotesModule {}
