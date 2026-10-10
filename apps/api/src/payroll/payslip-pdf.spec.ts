import type { PayslipResponse } from './dto/payslip.response.js';
import { pdfString, renderPdf } from './pdf.js';
import {
  formatInr,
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

describe('pdfString', () => {
  it('escapes backslashes and parentheses', () => {
    expect(pdfString('a (b) \\ c')).toBe('(a \\(b\\) \\\\ c)');
  });

  it('keeps Latin-1 and replaces what the built-in fonts cannot show', () => {
    expect(pdfString('José ₹ दीपा')).toBe('(José ? ????)');
  });
});

describe('renderPdf', () => {
  it('writes a PDF whose cross-reference offsets point at its objects', () => {
    const bytes = renderPdf({
      texts: [{ x: 10, y: 20, size: 12, text: 'Hello' }],
      lines: [{ x1: 0, y1: 0, x2: 10, y2: 0 }],
    });
    const text = bytes.toString('latin1');
    expect(text.startsWith('%PDF-1.4\n')).toBe(true);
    expect(text.endsWith('%%EOF\n')).toBe(true);
    expect(text).toContain('(Hello) Tj');

    const startxref = Number(/startxref\n(\d+)\n/.exec(text)?.[1]);
    expect(text.slice(startxref, startxref + 4)).toBe('xref');
    const offsets = [...text.matchAll(/^(\d{10}) 00000 n $/gm)].map((m) =>
      Number(m[1]),
    );
    expect(offsets).toHaveLength(6);
    offsets.forEach((offset, i) => {
      expect(text.slice(offset).startsWith(`${i + 1} 0 obj`)).toBe(true);
    });

    const length = Number(/\/Length (\d+) >>\nstream\n/.exec(text)?.[1]);
    const start = text.indexOf('stream\n') + 'stream\n'.length;
    expect(text.slice(start + length, start + length + 10)).toBe('\nendstream');
  });
});

describe('payslip helpers', () => {
  it('formats paise as INR with Indian grouping, without floats', () => {
    expect(formatInr(3_512_345)).toBe('INR 35,123.45');
    expect(formatInr(1_00_00_000_00)).toBe('INR 1,00,00,000.00');
    expect(formatInr(5)).toBe('INR 0.05');
    expect(formatInr(0)).toBe('INR 0.00');
  });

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
