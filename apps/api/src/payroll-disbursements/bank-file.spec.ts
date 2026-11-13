import { describe, expect, it } from 'vitest';
import {
  bankFileCsv,
  bankFileFor,
  bankFileName,
  parseRupees,
  parseStatement,
  parseStatementDate,
  payslipCodeText,
} from './bank-file.js';
import { BANK_FILE_LAYOUTS } from '@fa/shared';
import { ImportFileError } from '../candidate-import/import-file-error.js';
import { ImportFile } from '../candidate-import/import-file.js';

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

{
  const rows = [
    {
      code: 7,
      month: '2026-10',
      beneficiary: '=Deepa',
      bankName: null,
      ifsc: 'HDFC0000001',
      accountNumber: '1234567890',
      amountPaise: 3_500_050,
    },
    {
      code: 12_345,
      month: '2026-10',
      beneficiary: 'Deepa Big',
      bankName: 'Deepa Bank',
      ifsc: 'ICIC0000002',
      accountNumber: '9876543210',
      amountPaise: 25_000_000,
    },
  ];

  const file = (headers: string[], lines: string[][]): ImportFile => ({
    format: 'CSV',
    headers,
    rows: lines.map((fields, i) => ({ line: i + 2, fields })),
  });

  describe('Payroll disbursements: bank files and statements', () => {
    it('writes the generic file with a total, and each bank layout with NEFT or RTGS by amount', () => {
      expect(payslipCodeText(7)).toBe('PAY-0007');
      expect(payslipCodeText(12_345)).toBe('PAY-12345');
      const generic = bankFileCsv(rows);
      expect(generic.startsWith('﻿')).toBe(true);
      expect(generic).toContain('Salary 2026-10 PAY-0007');
      expect(generic).toContain("'=Deepa");
      expect(generic).toContain('Total,,,,,285000.50,');
      expect(bankFileCsv([])).toContain('Total,,,,,0.00,');
      for (const layout of BANK_FILE_LAYOUTS) {
        expect(bankFileFor(layout, rows).length).toBeGreaterThan(50);
      }
      expect(bankFileFor('GENERIC', rows)).toBe(generic);
      const hdfc = bankFileFor('HDFC', rows).split('\r\n');
      expect(hdfc[1]).toContain('N,PAY-0007');
      expect(hdfc[2]).toContain('R,PAY-12345');
      const icici = bankFileFor('ICICI', rows).split('\r\n');
      expect(icici[1].startsWith('NEFT,')).toBe(true);
      expect(icici[2].startsWith('RTGS,')).toBe(true);
      expect(bankFileFor('SBI', rows).split('\r\n')[1].startsWith('7,')).toBe(
        true,
      );
      expect(bankFileName('2026-10', 'GENERIC')).toBe('bank-file-2026-10.csv');
      expect(bankFileName('2026-10', 'SBI')).toBe('bank-file-sbi-2026-10.csv');
    });

    it('reads amounts and dates in the spellings banks use and refuses the rest', () => {
      expect(parseRupees('35,000.50')).toBe(3_500_050);
      expect(parseRupees(' 35000 ')).toBe(3_500_000);
      expect(parseRupees('0.5')).toBe(50);
      expect(parseRupees('0')).toBeNull();
      expect(parseRupees('0.00')).toBeNull();
      expect(parseRupees('12.345')).toBeNull();
      expect(parseRupees('abc')).toBeNull();
      expect(parseRupees('')).toBeNull();
      expect(parseRupees('9999999999999')).toBeNull();
      expect(parseStatementDate('2026-10-31')).toBe('2026-10-31');
      expect(parseStatementDate('31/10/2026')).toBe('2026-10-31');
      expect(parseStatementDate('31-10-2026')).toBe('2026-10-31');
      expect(parseStatementDate('31-02-2026')).toBeNull();
      expect(parseStatementDate('2026-13-01')).toBeNull();
      expect(parseStatementDate('Oct 31')).toBeNull();
    });

    it('refuses a statement without its columns, naming them', () => {
      expect(() => parseStatement(file(['Foo', 'Bar'], []))).toThrow(
        ImportFileError,
      );
      try {
        parseStatement(file(['Reference'], []));
      } catch (error) {
        expect((error as Error).message).toBe(
          'The statement needs these columns: Date, Amount, Narration.',
        );
      }
    });

    it('reads a plain payment and gives each unusable line its own sentence', () => {
      const head = ['Reference', 'Date', 'Amount', 'Narration'];
      const lines = parseStatement(
        file(head, [
          ['utr1', '31/10/2026', '1,000.00', 'Salary PAY-0007'],
          ['', '31/10/2026', '1,000.00', 'Salary PAY-0007'],
          ['x'.repeat(100), '31/10/2026', '1,000.00', 'Salary PAY-0007'],
          ['utr2', 'later', '1,000.00', 'Salary PAY-0007'],
          ['utr3', '31/10/2026', 'zero', 'Salary PAY-0007'],
          ['utr4', '31/10/2026', '10.00', 'Salary'],
          ['utr5', '31/10/2026', '10.00', 'Salary PAY-0001 and PAY-0002'],
          ['utr6', '31/10/2026', '10.00', 'Refund PAY-0003'],
          ['utr7', '31/10/2026', '10.00', 'Salary PAY-0004 pay-4 PAY-0004'],
        ]),
      );
      expect(lines[0]).toMatchObject({
        line: 2,
        reference: 'UTR1',
        paidOn: '2026-10-31',
        amountPaise: 100_000,
        code: 7,
        problem: null,
        kind: 'PAID',
        reason: null,
      });
      expect(lines.map((l) => l.problem)).toEqual([
        null,
        'The reference is empty.',
        expect.stringContaining('longer than'),
        'The date is not YYYY-MM-DD or DD/MM/YYYY.',
        'The amount is not a number above zero.',
        'No payslip code (PAY-0001) in the narration.',
        'The narration names more than one payslip.',
        'The narration looks like a return or refund, not a payment.',
        null,
      ]);
      expect(lines[8].code).toBe(4);
    });

    it('reads the bank’s own outcome: status words, return codes, reasons and the original reference', () => {
      const head = [
        'UTR',
        'Value Date',
        'Debit',
        'Remarks',
        'Status',
        'Return Code',
        'Reason',
        'Original UTR',
      ];
      const line = (
        status: string,
        code: string,
        reason: string,
        original: string,
      ) => [
        'u1',
        '2026-10-31',
        '50.00',
        'Salary PAY-0009',
        status,
        code,
        reason,
        original,
      ];
      const read = (...cells: string[]) =>
        parseStatement(
          file(head, [line(cells[0], cells[1], cells[2], cells[3])]),
        )[0];
      expect(read('Success', '', '', '')).toMatchObject({
        kind: 'PAID',
        problem: null,
        reason: null,
      });
      expect(read('Failed', '', 'Account closed', '')).toMatchObject({
        kind: 'FAILED',
        reason: 'Account closed',
        problem: null,
      });
      expect(read('Rejected', 'R03', '', '')).toMatchObject({
        kind: 'FAILED',
        reason: 'R03',
      });
      expect(read('Rejected', '', '', '').problem).toBe(
        "The bank's reason or return code is missing.",
      );
      expect(read('Returned', '', 'Wrong IFSC', 'orig1')).toMatchObject({
        kind: 'RETURNED',
        originalReference: 'ORIG1',
        problem: null,
      });
      expect(read('Returned', '', 'Wrong IFSC', '').problem).toBe(
        'A returned line needs the Original reference of the payment taken back.',
      );
      expect(read('Pending review', '', '', '').problem).toBe(
        'The status "Pending review" is not one this import understands.',
      );
      // No status but a return code: a return. A success marker code is not.
      expect(read('', 'R01', '', 'o1')).toMatchObject({ kind: 'RETURNED' });
      expect(read('', '0', '', '')).toMatchObject({ kind: 'PAID' });
      expect(read('', 'N/A', '', '')).toMatchObject({ kind: 'PAID' });
      // The reason is cut to the limit.
      expect(
        read('Failed', '', 'x'.repeat(1000), '').reason?.length,
      ).toBeLessThan(1000);
    });

    it('tells money in from a payment by a type column or by separate credit and debit columns', () => {
      const typed = parseStatement(
        file(
          ['Reference', 'Date', 'Amount', 'Narration', 'Type'],
          [
            ['a', '2026-10-31', '10.00', 'Salary PAY-0001', 'Dr'],
            ['b', '2026-10-31', '10.00', 'Salary PAY-0001', 'Cr'],
            ['c', '2026-10-31', '10.00', 'Salary PAY-0001', 'Credit'],
          ],
        ),
      );
      expect(typed.map((l) => l.problem)).toEqual([
        null,
        'This is money in (a credit), not a payment.',
        'This is money in (a credit), not a payment.',
      ]);
      const split = parseStatement(
        file(
          [
            'Reference',
            'Date',
            'Debit',
            'Credit',
            'Narration',
            'Status',
            'Original Reference',
            'Reason',
          ],
          [
            [
              'a',
              '2026-10-31',
              '10.00',
              '',
              'Salary PAY-0001',
              'Success',
              '',
              '',
            ],
            [
              'b',
              '2026-10-31',
              '',
              '10.00',
              'Salary PAY-0001',
              'Success',
              '',
              '',
            ],
            [
              'c',
              '2026-10-31',
              '',
              '25.00',
              'Salary PAY-0001',
              'Returned',
              'u0',
              'Closed',
            ],
            ['d', '2026-10-31', '', '', 'Salary PAY-0001', 'Success', '', ''],
          ],
        ),
      );
      expect(split[0]).toMatchObject({ problem: null, amountPaise: 1000 });
      expect(split[1].problem).toBe(
        'This is money in (a credit), not a payment.',
      );
      expect(split[2]).toMatchObject({
        kind: 'RETURNED',
        amountPaise: 2500,
        problem: null,
      });
      expect(split[3].problem).toBe('The amount is not a number above zero.');
      // Short rows are read as empty cells.
      const short = parseStatement(
        file(['Reference', 'Date', 'Amount', 'Narration'], [['only']]),
      );
      expect(short[0].problem).toBe(
        'The date is not YYYY-MM-DD or DD/MM/YYYY.',
      );
    });
  });
}
