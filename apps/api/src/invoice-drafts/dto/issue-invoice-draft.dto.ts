import { PickType } from '@nestjs/swagger';
import { CreateInvoiceDto } from '../../invoices/dto/create-invoice.dto.js';

/** `POST /invoice-drafts/:id/issue`: the Owner's reason to bill past soft eligibility failures (D-241) and the confirmation to bill a replacement whose original is already billed (T-2506), as on a direct raise. */
export class IssueInvoiceDraftDto extends PickType(CreateInvoiceDto, [
  'overrideReason',
  'confirmReplacementBilling',
] as const) {}
