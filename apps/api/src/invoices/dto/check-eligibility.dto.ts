import { PickType } from '@nestjs/swagger';
import { CreateInvoiceDto } from './create-invoice.dto.js';

/** `POST /invoices/eligibility`: the candidates of one client an invoice is about to bill (T-855). */
export class CheckEligibilityDto extends PickType(CreateInvoiceDto, [
  'clientId',
  'joiningIds',
  'submissionIds',
] as const) {}
