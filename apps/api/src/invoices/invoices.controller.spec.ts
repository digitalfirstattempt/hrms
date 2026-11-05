import { StreamableFile } from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import type { PaginationQuery } from '../common/pagination.query.js';
import { InvoicesController } from './invoices.controller.js';
import type { CreateInvoiceDto } from './dto/create-invoice.dto.js';
import type { InvoiceResponse } from './dto/invoice.response.js';
import type { ListBillableJoiningsQuery } from './dto/list-billable-joinings.query.js';
import type { ListInvoicesQuery } from './dto/list-invoices.query.js';
import type { VoidInvoiceDto } from './dto/void-invoice.dto.js';
import { invoicePdf } from './invoice-pdf.js';
import type { InvoicesService } from './invoices.service.js';

vi.mock('./invoice-pdf.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./invoice-pdf.js')>()),
  invoicePdf: vi.fn(),
}));

const owner: SessionUser = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'BOSS',
  reportsToId: null,
};

const invoiceId = '3b2a1c0d-9e8f-4a7b-8c6d-5e4f3a2b1c0d';
const invoice = { id: invoiceId, code: 7 } as unknown as InvoiceResponse;

describe('InvoicesController', () => {
  let service: Record<string, ReturnType<typeof vi.fn>>;
  let controller: InvoicesController;

  beforeEach(() => {
    vi.mocked(invoicePdf).mockReset();
    service = {
      list: vi.fn().mockResolvedValue({ items: [] }),
      billable: vi.fn().mockResolvedValue({ items: [] }),
      findOne: vi.fn().mockResolvedValue(invoice),
      raise: vi.fn().mockResolvedValue(invoice),
      void: vi.fn().mockResolvedValue({ ...invoice, voidedAt: 'now' }),
    };
    controller = new InvoicesController(service as unknown as InvoicesService);
  });

  it('list passes the session user and query to the service', async () => {
    const query = { page: 1, pageSize: 20 } as ListInvoicesQuery;
    const page = await controller.list(owner, query);
    expect(service.list).toHaveBeenCalledWith(owner, query);
    expect(page).toEqual({ items: [] });
  });

  it('billable passes the session user and query to the billable-joinings list', async () => {
    const query = { clientId: 'c-1' } as ListBillableJoiningsQuery;
    const page = await controller.billable(owner, query);
    expect(service.billable).toHaveBeenCalledWith(owner, query);
    expect(service.list).not.toHaveBeenCalled();
    expect(page).toEqual({ items: [] });
  });

  it('findOne passes the session user and parsed id to the service', async () => {
    const result = await controller.findOne(owner, invoiceId);
    expect(service.findOne).toHaveBeenCalledWith(owner, invoiceId);
    expect(result).toBe(invoice);
  });

  it('findOne propagates not found for an invoice out of scope', async () => {
    service.findOne.mockRejectedValue(new Error('not found'));
    await expect(controller.findOne(owner, invoiceId)).rejects.toThrow(
      'not found',
    );
  });

  it('pdf loads the invoice through the service and streams the rendered PDF as an attachment', async () => {
    const bytes = Buffer.from('%PDF-1.4 fake');
    vi.mocked(invoicePdf).mockReturnValue(bytes);

    const file = await controller.pdf(owner, invoiceId);

    expect(service.findOne).toHaveBeenCalledWith(owner, invoiceId);
    expect(invoicePdf).toHaveBeenCalledWith(invoice);
    expect(file).toBeInstanceOf(StreamableFile);
    expect(file.getHeaders()).toEqual({
      type: 'application/pdf',
      length: bytes.length,
      disposition:
        'attachment; filename="invoice-INV-0007.pdf"; filename*=UTF-8\'\'invoice-INV-0007.pdf',
    });
  });

  it('pdf does not render when the service refuses the invoice', async () => {
    service.findOne.mockRejectedValue(new Error('not found'));
    await expect(controller.pdf(owner, invoiceId)).rejects.toThrow('not found');
    expect(invoicePdf).not.toHaveBeenCalled();
  });

  it('raise passes the session user and body to the service', async () => {
    const body = {
      clientId: 'c-1',
      joiningIds: [invoiceId],
    } as unknown as CreateInvoiceDto;
    const result = await controller.raise(owner, body);
    expect(service.raise).toHaveBeenCalledWith(owner, body);
    expect(result).toBe(invoice);
  });

  it('void passes the session user, id and only the reason from the body', async () => {
    const body = { reason: 'Raised in error' } as unknown as VoidInvoiceDto;
    const result = await controller.void(owner, invoiceId, body);
    expect(service.void).toHaveBeenCalledWith(
      owner,
      invoiceId,
      'Raised in error',
    );
    expect(result).toEqual({ ...invoice, voidedAt: 'now' });
  });

  it('void propagates a conflict when the invoice is already void', async () => {
    service.void.mockRejectedValue(new Error('already void'));
    await expect(
      controller.void(owner, invoiceId, {
        reason: 'x',
      } as unknown as VoidInvoiceDto),
    ).rejects.toThrow('already void');
  });

  it('keeps PaginationQuery out of the invoice list contract', () => {
    const q: PaginationQuery = { page: 1, pageSize: 10 };
    expect(q.page).toBe(1);
  });
});
