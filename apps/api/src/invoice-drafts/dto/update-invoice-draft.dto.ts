import { OmitType, PartialType } from '@nestjs/swagger';
import { CreateInvoiceDraftDto } from './create-invoice-draft.dto.js';

/** `PATCH /invoice-drafts/:id` while it is DRAFT or REJECTED. The client never changes; a field left out stays. */
export class UpdateInvoiceDraftDto extends PartialType(
  OmitType(CreateInvoiceDraftDto, ['clientId'] as const),
  { skipNullProperties: false },
) {}
