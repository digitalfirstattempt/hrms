import { StreamableFile } from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { MyPayslipsController } from './my-payslips.controller.js';
import type { PayrollService } from './payroll.service.js';
import { payslipPdf } from './payslip-pdf.js';

vi.mock('./payslip-pdf.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./payslip-pdf.js')>()),
  payslipPdf: vi.fn(),
}));

const recruiter: SessionUser = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'RECRUITER',
  reportsToId: null,
};

const payslipId = '3b2a1c0d-9e8f-4a7b-8c6d-5e4f3a2b1c0d';
const payslip = { id: payslipId, code: 3 };

describe('MyPayslipsController', () => {
  let service: Record<string, ReturnType<typeof vi.fn>>;
  let controller: MyPayslipsController;

  beforeEach(() => {
    vi.mocked(payslipPdf).mockReset();
    service = {
      selfServiceOpen: vi.fn().mockResolvedValue(true),
      listOwn: vi.fn().mockResolvedValue({ items: [] }),
      findOwn: vi.fn().mockResolvedValue(payslip),
    };
    controller = new MyPayslipsController(service as unknown as PayrollService);
  });

  it('status reports enabled when the self-service setting is on', async () => {
    await expect(controller.status(recruiter)).resolves.toEqual({
      enabled: true,
    });
    expect(service.selfServiceOpen).toHaveBeenCalledWith(recruiter);
  });

  it('status reports disabled when the self-service setting is off', async () => {
    service.selfServiceOpen.mockResolvedValue(false);
    await expect(controller.status(recruiter)).resolves.toEqual({
      enabled: false,
    });
  });

  it('list passes the session user and query to listOwn, never the full payroll list', async () => {
    const query = { month: '2026-10' };
    const page = await controller.list(recruiter, query as never);
    expect(service.listOwn).toHaveBeenCalledWith(recruiter, query);
    expect(page).toEqual({ items: [] });
  });

  it('list propagates a 403 while payslips are closed to staff', async () => {
    service.listOwn.mockRejectedValue(new Error('not open'));
    await expect(controller.list(recruiter, {} as never)).rejects.toThrow(
      'not open',
    );
  });

  it('pdf loads only the caller own payslip and streams it as an attachment', async () => {
    const bytes = Buffer.from('%PDF-1.4 own');
    vi.mocked(payslipPdf).mockReturnValue(bytes);

    const file = await controller.pdf(recruiter, payslipId);

    expect(service.findOwn).toHaveBeenCalledWith(recruiter, payslipId);
    expect(payslipPdf).toHaveBeenCalledWith(payslip);
    expect(file).toBeInstanceOf(StreamableFile);
    expect(file.getHeaders()).toEqual({
      type: 'application/pdf',
      length: bytes.length,
      disposition: expect.stringContaining('attachment; filename="'),
    });
  });

  it('pdf does not render another person payslip (404 from the service)', async () => {
    service.findOwn.mockRejectedValue(new Error('not found'));
    await expect(controller.pdf(recruiter, payslipId)).rejects.toThrow(
      'not found',
    );
    expect(payslipPdf).not.toHaveBeenCalled();
  });
});
