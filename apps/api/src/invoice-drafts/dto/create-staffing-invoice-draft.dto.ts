import { PickType } from '@nestjs/swagger';
import { StaffingInvoiceDto } from '../../invoices/dto/staffing-invoice.dto.js';

/**
 * `POST /invoice-drafts/staffing` (T-1070, D-1134): a staffing invoice kept for approval. The same body as
 * `POST /invoices/staffing`: client, month, optional site, dates, notes, signed adjustments and the client-approved
 * amounts to bill. The people, costs, fee and tax are worked out when it is issued, never kept.
 */
export class CreateStaffingInvoiceDraftDto extends PickType(
  StaffingInvoiceDto,
  [
    'clientId',
    'month',
    'site',
    'invoiceDate',
    'dueDate',
    'notes',
    'adjustments',
    'extraIds',
  ] as const,
) {}
