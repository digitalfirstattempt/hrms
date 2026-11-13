import { BANK_FILE_LAYOUTS } from '@fa/shared';
import { ImportFileError } from './../src/candidate-import/import-file-error.js';
import type { ImportFile } from './../src/candidate-import/import-file.js';
import {
  bankFileCsv,
  bankFileFor,
  bankFileName,
  parseRupees,
  parseStatement,
  parseStatementDate,
  payslipCodeText,
} from './../src/payroll-disbursements/bank-file.js';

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

describe('Payroll disbursements: bank files and statements (e2e suite)', () => {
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
    expect(short[0].problem).toBe('The date is not YYYY-MM-DD or DD/MM/YYYY.');
  });
});
