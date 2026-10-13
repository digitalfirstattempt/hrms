import type { PayslipResponse } from './dto/payslip.response.js';
import {
  monthLabel,
  payslipCode,
  payslipFileName,
  payslipPdf,
} from './payslip-pdf.js';

const PAYSLIP: PayslipResponse = {
  id: '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e',
  code: 12,
  month: '2026-10',
  grossPaise: 3_512_345,
  createdAt: '2026-10-31T20:00:00.000Z',
  employee: {
    id: '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d',
    name: 'Deepa (Sr.)',
    email: 'deepa@example.test',
    role: 'RECRUITER',
    designation: 'Senior recruiter',
    department: null,
    employeeType: 'FULL_TIME',
    paymentFrequency: 'MONTHLY',
    joiningDate: '2026-01-05',
  },
  generatedBy: {
    id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
    name: 'Deepa',
    role: 'ACCOUNTS',
  },
  replaces: null,
};

describe('payslip helpers', () => {
  it('names the month, the code and the file', () => {
    expect(monthLabel('2026-10')).toBe('October 2026');
    expect(payslipCode(12)).toBe('PAY-0012');
    expect(payslipFileName(PAYSLIP)).toBe('payslip-PAY-0012-2026-10.pdf');
  });
});

describe('payslipPdf', () => {
  it('prints the employee, the period and the pay', () => {
    const text = payslipPdf(PAYSLIP).toString('latin1');
    expect(text.startsWith('%PDF-')).toBe(true);
    expect(text).toContain('(Payslip for October 2026)');
    expect(text).toContain('(PAY-0012)');
    expect(text).toContain('(Deepa \\(Sr.\\))');
    expect(text).toContain('(Senior recruiter)');
    expect(text).toContain('(Recruiter)');
    expect(text).toContain('(5 Jan 2026)');
    expect(text).toContain('(1 Oct 2026 to 31 Oct 2026)');
    expect(text).toContain('(INR 35,123.45)');
    // Generated at 01:30 on 1 Nov in India.
    expect(text).toContain(
      '(Generated on 1 Nov 2026 by Deepa \\(Accounts\\).)',
    );
  });
});
