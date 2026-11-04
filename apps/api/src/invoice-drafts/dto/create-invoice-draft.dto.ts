import { PickType } from '@nestjs/swagger';
import { CreateInvoiceDto } from '../../invoices/dto/create-invoice.dto.js';

/**
 * `POST /invoice-drafts` (T-856, D-252): the client and candidates of an invoice to be raised later, with its optional
 * dates and notes (left out = today and the client's credit days, worked out when it is issued). The fee, GST and
 * number are never sent.
 */
export class CreateInvoiceDraftDto extends PickType(CreateInvoiceDto, [
  'clientId',
  'joiningIds',
  'submissionIds',
  'invoiceDate',
  'dueDate',
  'notes',
] as const) {}
