import { describe, expect, it } from 'vitest';
import {
  bankFileCsv,
  parseRupees,
  parseStatement,
  parseStatementDate,
} from './bank-file.js';

describe('bankFileCsv', () => {
  it('writes the rows, the narration with the payslip code and a total', () => {
    const csv = bankFileCsv([
      { code: 7, month: '2026-10', beneficiary: '=Deepa', bankName: null, ifsc: 'HDFC0001234', accountNumber: '0012345', amountPaise: 3500050 },
      { code: 8, month: '2026-10', beneficiary: 'Deepa', bankName: 'Bank', ifsc: 'HDFC0001234', accountNumber: '99', amountPaise: 50 },
    ]);
    const lines = csv.replace('﻿', '').split('\r\n');
    expect(lines[0]).toBe('Payslip,Beneficiary name,Bank,IFSC,Account number,Amount (INR),Narration');
    expect(lines[1]).toBe("PAY-0007,'=Deepa,,HDFC0001234,0012345,35000.50,Salary 2026-10 PAY-0007");
    expect(lines[3]).toBe('Total,,,,,35001.00,');
  });
});

describe('parseRupees and parseStatementDate', () => {
  it('reads money without floats', () => {
    expect(parseRupees('35,000.5')).toBe(3500050);
    expect(parseRupees('1')).toBe(100);
    expect(parseRupees('0')).toBeNull();
    expect(parseRupees('-5')).toBeNull();
    expect(parseRupees('1.234')).toBeNull();
  });
  it('reads the usual day formats and refuses a false day', () => {
    expect(parseStatementDate('2026-11-05')).toBe('2026-11-05');
    expect(parseStatementDate('05/11/2026')).toBe('2026-11-05');
    expect(parseStatementDate('05-11-2026')).toBe('2026-11-05');
    expect(parseStatementDate('31/02/2026')).toBeNull();
  });
});

describe('parseStatement', () => {
  const file = (rows: string[][]) => ({
    format: 'CSV' as const,
    headers: ['UTR No', 'Value Date', 'Debit', 'Remarks'],
    rows: rows.map((fields, i) => ({ line: i + 2, fields })),
  });
  it('understands bank column spellings and finds the payslip code', () => {
    const [a, b, c] = parseStatement(
      file([
        ['utr1', '05/11/2026', '100.00', 'NEFT salary pay-0012'],
        ['utr2', '05/11/2026', '100.00', 'PAY-0001 PAY-0002'],
        ['', '05/11/2026', '100.00', 'PAY-0001'],
      ]),
    );
    expect(a).toMatchObject({ reference: 'UTR1', paidOn: '2026-11-05', amountPaise: 10000, code: 12, problem: null });
    expect(b.problem).toContain('more than one');
    expect(c.problem).toContain('empty');
  });
  it('names the missing columns', () => {
    expect(() =>
      parseStatement({ format: 'CSV', headers: ['Foo'], rows: [{ line: 2, fields: ['x'] }] }),
    ).toThrow('Reference, Date, Amount, Narration');
  });
});
