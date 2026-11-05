import type { SessionUser } from '../auth/dto/session-user.response.js';
import type { ListPaymentsQuery } from './dto/list-payments.query.js';
import type { RecordPaymentDto } from './dto/record-payment.dto.js';
import type { ReversePaymentDto } from './dto/reverse-payment.dto.js';
import { PaymentsController } from './payments.controller.js';
import type { PaymentsService } from './payments.service.js';

const accounts: SessionUser = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'ACCOUNTS',
  reportsToId: null,
};

const paymentId = '3b2a1c0d-9e8f-4a7b-8c6d-5e4f3a2b1c0d';

describe('PaymentsController', () => {
  let service: Record<string, ReturnType<typeof vi.fn>>;
  let controller: PaymentsController;

  beforeEach(() => {
    service = {
      list: vi.fn().mockResolvedValue({ items: [] }),
      findOne: vi.fn().mockResolvedValue({ id: paymentId }),
      record: vi.fn().mockResolvedValue({ id: paymentId, amountPaise: 100000 }),
      reverse: vi.fn().mockResolvedValue({ id: paymentId, reversedAt: 'now' }),
    };
    controller = new PaymentsController(service as unknown as PaymentsService);
  });

  it('list passes the session user and query to the service', async () => {
    const query = { page: 1, pageSize: 20 } as ListPaymentsQuery;
    const page = await controller.list(accounts, query);
    expect(service.list).toHaveBeenCalledWith(accounts, query);
    expect(page).toEqual({ items: [] });
  });

  it('findOne passes the session user and parsed id', async () => {
    const result = await controller.findOne(accounts, paymentId);
    expect(service.findOne).toHaveBeenCalledWith(accounts, paymentId);
    expect(result).toEqual({ id: paymentId });
  });

  it('findOne propagates not found for a payment out of scope', async () => {
    service.findOne.mockRejectedValue(new Error('not found'));
    await expect(controller.findOne(accounts, paymentId)).rejects.toThrow(
      'not found',
    );
  });

  it('record passes the session user and body to the service', async () => {
    const body = {
      invoiceId: 'inv-1',
      amountPaise: 100000,
    } as unknown as RecordPaymentDto;
    const result = await controller.record(accounts, body);
    expect(service.record).toHaveBeenCalledWith(accounts, body);
    expect(result).toEqual({ id: paymentId, amountPaise: 100000 });
  });

  it('record propagates an overpayment rejection', async () => {
    service.record.mockRejectedValue(new Error('more than still due'));
    await expect(
      controller.record(accounts, {} as unknown as RecordPaymentDto),
    ).rejects.toThrow('more than still due');
  });

  it('reverse passes the session user, id and only the reason from the body', async () => {
    const body = { reason: 'Bounced cheque' } as unknown as ReversePaymentDto;
    const result = await controller.reverse(accounts, paymentId, body);
    expect(service.reverse).toHaveBeenCalledWith(
      accounts,
      paymentId,
      'Bounced cheque',
    );
    expect(result).toEqual({ id: paymentId, reversedAt: 'now' });
  });

  it('reverse propagates a conflict when already reversed', async () => {
    service.reverse.mockRejectedValue(new Error('already reversed'));
    await expect(
      controller.reverse(accounts, paymentId, {
        reason: 'x',
      } as unknown as ReversePaymentDto),
    ).rejects.toThrow('already reversed');
  });
});
