import { describe, expect, it } from 'vitest';
import {
  bankFileCsv,
  bankFileFor,
  bankFileName,
  parseRupees,
  parseStatement,
  parseStatementDate,
} from './bank-file.js';

describe('bankFileCsv', () => {
  it('writes the rows, the narration with the payslip code and a total', () => {
    const csv = bankFileCsv([
      {
        code: 7,
        month: '2026-10',
        beneficiary: '=Deepa',
        bankName: null,
        ifsc: 'HDFC0001234',
        accountNumber: '0012345',
        amountPaise: 3500050,
      },
      {
        code: 8,
        month: '2026-10',
        beneficiary: 'Deepa',
        bankName: 'Bank',
        ifsc: 'HDFC0001234',
        accountNumber: '99',
        amountPaise: 50,
      },
    ]);
    const lines = csv.replace('﻿', '').split('\r\n');
    expect(lines[0]).toBe(
      'Payslip,Beneficiary name,Bank,IFSC,Account number,Amount (INR),Narration',
    );
    expect(lines[1]).toBe(
      "PAY-0007,'=Deepa,,HDFC0001234,0012345,35000.50,Salary 2026-10 PAY-0007",
    );
    expect(lines[3]).toBe('Total,,,,,35001.00,');
  });
});

describe('bankFileFor', () => {
  const row = {
    code: 7,
    month: '2026-10',
    beneficiary: 'Deepa',
    bankName: 'Bank',
    ifsc: 'HDFC0001234',
    accountNumber: '0012345',
    amountPaise: 3500050,
  };
  it('keeps the generic file for GENERIC', () => {
    expect(bankFileFor('GENERIC', [row])).toBe(bankFileCsv([row]));
    expect(bankFileName('2026-10', 'GENERIC')).toBe('bank-file-2026-10.csv');
  });
  it('writes each bank template with no totals row and the payslip code in the narration', () => {
    const big = { ...row, code: 8, amountPaise: 25000000 };
    const hdfc = bankFileFor('HDFC', [row, big]).split('\r\n');
    expect(hdfc[1]).toBe(
      'N,PAY-0007,0012345,35000.50,Deepa,HDFC0001234,Salary 2026-10 PAY-0007',
    );
    expect(hdfc[2].startsWith('R,PAY-0008')).toBe(true);
    expect(hdfc[3]).toBe('');
    const icici = bankFileFor('ICICI', [row]).split('\r\n');
    expect(icici[1]).toBe(
      'NEFT,Deepa,0012345,HDFC0001234,35000.50,Salary 2026-10 PAY-0007',
    );
    const sbi = bankFileFor('SBI', [row]).split('\r\n');
    expect(sbi[1]).toBe(
      '7,Deepa,0012345,HDFC0001234,35000.50,Salary 2026-10 PAY-0007',
    );
    expect(bankFileFor('SBI', [row]).startsWith('﻿')).toBe(false);
    expect(bankFileName('2026-10', 'SBI')).toBe('bank-file-sbi-2026-10.csv');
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
    expect(a).toMatchObject({
      reference: 'UTR1',
      paidOn: '2026-11-05',
      amountPaise: 10000,
      code: 12,
      problem: null,
    });
    expect(b.problem).toContain('more than one');
    expect(c.problem).toContain('empty');
  });
  it('names the missing columns', () => {
    expect(() =>
      parseStatement({
        format: 'CSV',
        headers: ['Foo'],
        rows: [{ line: 2, fields: ['x'] }],
      }),
    ).toThrow('Reference, Date, Amount, Narration');
  });
});

describe('parseStatement direction and code boundary', () => {
  const lines = (headers: string[], rows: string[][]) =>
    parseStatement({
      format: 'CSV',
      headers,
      rows: rows.map((fields, i) => ({ line: i + 2, fields })),
    });
  it('does not match a code inside another word', () => {
    const [a] = lines(
      ['Reference', 'Date', 'Amount', 'Narration'],
      [['u1', '2026-11-05', '10', 'REPAY-0007']],
    );
    expect(a.problem).toContain('No payslip code');
  });
  it('refuses a credit by Type column', () => {
    const [a, b] = lines(
      ['Reference', 'Date', 'Amount', 'Narration', 'Dr/Cr'],
      [
        ['u1', '2026-11-05', '10', 'PAY-0007', 'CR'],
        ['u2', '2026-11-05', '10', 'PAY-0007', 'DR'],
      ],
    );
    expect(a.problem).toContain('money in');
    expect(b.problem).toBeNull();
  });
  it('uses the Debit column when Credit and Debit are separate', () => {
    const [a, b] = lines(
      ['UTR', 'Date', 'Debit', 'Credit', 'Narration'],
      [
        ['u1', '2026-11-05', '', '10', 'PAY-0007'],
        ['u2', '2026-11-05', '10', '', 'PAY-0007'],
      ],
    );
    expect(a.problem).toContain('money in');
    expect(b).toMatchObject({ problem: null, amountPaise: 1000 });
  });
  it('refuses return words only when there is no direction column', () => {
    const [a, b] = lines(
      ['Reference', 'Date', 'Amount', 'Narration'],
      [
        ['u1', '2026-11-05', '10', 'RTN PAY-0007'],
        ['u2', '2026-11-05', '10', 'Salary PAY-0007 preview'],
      ],
    );
    expect(a.problem).toContain('return');
    expect(b.problem).toBeNull();
  });
});
