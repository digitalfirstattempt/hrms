import { StreamableFile } from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { PayrollController } from './payroll.controller.js';
import type { PayrollService } from './payroll.service.js';
import { payslipPdf } from './payslip-pdf.js';

vi.mock('./payslip-pdf.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./payslip-pdf.js')>()),
  payslipPdf: vi.fn(),
}));

const accounts: SessionUser = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'ACCOUNTS',
  reportsToId: null,
};

const payslipId = '3b2a1c0d-9e8f-4a7b-8c6d-5e4f3a2b1c0d';
const payslip = { id: payslipId, code: 12 };

describe('PayrollController', () => {
  let service: Record<string, ReturnType<typeof vi.fn>>;
  let controller: PayrollController;

  beforeEach(() => {
    vi.mocked(payslipPdf).mockReset();
    service = {
      list: vi.fn().mockResolvedValue({ items: [] }),
      run: vi.fn().mockResolvedValue({ month: '2026-10', created: 4 }),
      void: vi.fn().mockResolvedValue({ id: payslipId, voidedAt: 'now' }),
      findOne: vi.fn().mockResolvedValue(payslip),
    };
    controller = new PayrollController(service as unknown as PayrollService);
  });

  it('list passes the session user and query to the service', async () => {
    const query = { month: '2026-10' };
    const page = await controller.list(accounts, query as never);
    expect(service.list).toHaveBeenCalledWith(accounts, query);
    expect(page).toEqual({ items: [] });
  });

  it('run passes only the month from the body', async () => {
    const result = await controller.run(accounts, {
      month: '2026-10',
    } as never);
    expect(service.run).toHaveBeenCalledWith(accounts, '2026-10');
    expect(result).toEqual({ month: '2026-10', created: 4 });
  });

  it('run propagates a bad or not-yet-started month', async () => {
    service.run.mockRejectedValue(new Error('month has not started'));
    await expect(
      controller.run(accounts, { month: '2099-01' } as never),
    ).rejects.toThrow('month has not started');
  });

  it('void passes the session user, id and only the reason from the body', async () => {
    const result = await controller.void(accounts, payslipId, {
      reason: 'Wrong days',
    } as never);
    expect(service.void).toHaveBeenCalledWith(
      accounts,
      payslipId,
      'Wrong days',
    );
    expect(result).toEqual({ id: payslipId, voidedAt: 'now' });
  });

  it('void propagates a conflict when already void', async () => {
    service.void.mockRejectedValue(new Error('already void'));
    await expect(
      controller.void(accounts, payslipId, { reason: 'x' } as never),
    ).rejects.toThrow('already void');
  });

  it('findOne passes the session user and parsed id to the service', async () => {
    const result = await controller.findOne(accounts, payslipId);
    expect(service.findOne).toHaveBeenCalledWith(accounts, payslipId);
    expect(result).toBe(payslip);
  });

  it('pdf loads the payslip through the service and streams the rendered PDF as an attachment', async () => {
    const bytes = Buffer.from('%PDF-1.4 payslip');
    vi.mocked(payslipPdf).mockReturnValue(bytes);

    const file = await controller.pdf(accounts, payslipId);

    expect(service.findOne).toHaveBeenCalledWith(accounts, payslipId);
    expect(payslipPdf).toHaveBeenCalledWith(payslip);
    expect(file).toBeInstanceOf(StreamableFile);
    expect(file.getHeaders()).toEqual({
      type: 'application/pdf',
      length: bytes.length,
      disposition: expect.stringContaining('attachment; filename="'),
    });
  });

  it('pdf does not render when the payslip is out of scope', async () => {
    service.findOne.mockRejectedValue(new Error('not found'));
    await expect(controller.pdf(accounts, payslipId)).rejects.toThrow(
      'not found',
    );
    expect(payslipPdf).not.toHaveBeenCalled();
  });
});
