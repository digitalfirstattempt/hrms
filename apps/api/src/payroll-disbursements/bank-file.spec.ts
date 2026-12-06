import { describe, expect, it } from 'vitest';
import {
  MAX_DISBURSEMENT_REASON,
  MAX_DISBURSEMENT_REFERENCE,
} from '@fa/shared';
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

describe('bank templates: the RTGS floor and an empty file', () => {
  const row = (amountPaise: number) => ({
    code: 7,
    month: '2026-10',
    beneficiary: 'Deepa',
    bankName: 'Bank',
    ifsc: 'HDFC0001234',
    accountNumber: '0012345',
    amountPaise,
  });
  const firstCell = (csv: string) => csv.split('\r\n')[1].split(',')[0];

  it.each([
    [19999999, 'N', 'NEFT'],
    [20000000, 'R', 'RTGS'],
    [20000001, 'R', 'RTGS'],
  ])(
    'writes %i paise as %s for HDFC and %s for ICICI',
    (paise, hdfc, icici) => {
      expect(firstCell(bankFileFor('HDFC', [row(paise)]))).toBe(hdfc);
      expect(firstCell(bankFileFor('ICICI', [row(paise)]))).toBe(icici);
    },
  );

  it('writes only the header line for a bank template with no rows, and no byte-order mark', () => {
    const csv = bankFileFor('SBI', []);
    expect(csv).toBe(
      'Sr No,Beneficiary Name,Beneficiary Account Number,IFSC Code,Amount,Remarks\r\n',
    );
    expect(csv.startsWith('\uFEFF')).toBe(false);
  });

  it('ends every bank template with one CRLF and keeps a formula-looking name safe', () => {
    for (const layout of ['HDFC', 'ICICI', 'SBI'] as const) {
      const csv = bankFileFor(layout, [
        { ...row(100), beneficiary: '=SUM(A1)' },
      ]);
      expect(csv.endsWith('\r\n')).toBe(true);
      expect(csv.split('\r\n')).toHaveLength(3);
      expect(csv).toContain("'=SUM(A1)");
    }
  });

  it('names the totals row only in the generic file, with zero rows too', () => {
    expect(bankFileCsv([]).replace('\uFEFF', '').split('\r\n')[1]).toBe(
      'Total,,,,,0.00,',
    );
  });
});

describe('parseRupees edges', () => {
  it('reads the largest 12-digit amount as safe integer paise', () => {
    expect(parseRupees('999999999999')).toBe(99999999999900);
    expect(parseRupees('999999999999.99')).toBe(99999999999999);
    expect(Number.isSafeInteger(parseRupees('999999999999.99'))).toBe(true);
  });
  it('refuses more than 12 integer digits, empty text, a lone dot and a sign', () => {
    expect(parseRupees('1000000000000')).toBeNull();
    expect(parseRupees('')).toBeNull();
    expect(parseRupees('.5')).toBeNull();
    expect(parseRupees('5.')).toBeNull();
    expect(parseRupees('+5')).toBeNull();
    expect(parseRupees('abc')).toBeNull();
  });
  it('pads one decimal place, trims spaces, drops thousand commas and refuses an amount of zero paise', () => {
    expect(parseRupees(' 1.5 ')).toBe(150);
    expect(parseRupees('1,00,000.07')).toBe(10000007);
    expect(parseRupees('0.01')).toBe(1);
    expect(parseRupees('0.00')).toBeNull();
    expect(parseRupees('0.0')).toBeNull();
  });
});

describe('parseStatementDate edges', () => {
  it.each([
    '2026/11/05',
    '5 Nov 2026',
    '',
    '2026-13-01',
    '2026-1-5',
    '5/11/26',
    '29/02/2026',
  ])('refuses %j', (text) => {
    expect(parseStatementDate(text)).toBeNull();
  });
  it('accepts a leap day and trims spaces', () => {
    expect(parseStatementDate('29/02/2028')).toBe('2028-02-29');
    expect(parseStatementDate(' 2026-11-05 ')).toBe('2026-11-05');
  });
});

describe('parseStatement problems', () => {
  const H = ['Reference', 'Date', 'Amount', 'Narration'];
  const read = (headers: string[], fields: string[]) =>
    parseStatement({
      format: 'CSV',
      headers,
      rows: [{ line: 2, fields }],
    })[0];
  const plain = (over: Partial<Record<'ref' | 'date' | 'amount', string>>) =>
    read(H, [
      over.ref ?? 'u1',
      over.date ?? '2026-11-05',
      over.amount ?? '10',
      'PAY-0007',
    ]);

  it('refuses a reference longer than the maximum and allows exactly the maximum', () => {
    expect(
      plain({ ref: 'A'.repeat(MAX_DISBURSEMENT_REFERENCE + 1) }).problem,
    ).toBe(
      `The reference is longer than ${MAX_DISBURSEMENT_REFERENCE} characters.`,
    );
    expect(
      plain({ ref: 'a'.repeat(MAX_DISBURSEMENT_REFERENCE) }),
    ).toMatchObject({
      problem: null,
      reference: 'A'.repeat(MAX_DISBURSEMENT_REFERENCE),
    });
  });

  it.each(['2026-13-01', 'bad', ''])(
    'gives a date problem for %j and keeps no day',
    (date) => {
      expect(plain({ date })).toMatchObject({
        problem: 'The date is not YYYY-MM-DD or DD/MM/YYYY.',
        paidOn: null,
      });
    },
  );

  it.each(['0', '-5', 'abc', '', '1.234'])(
    'gives an amount problem for %j',
    (amount) => {
      expect(plain({ amount })).toMatchObject({
        problem: 'The amount is not a number above zero.',
        amountPaise: null,
      });
    },
  );

  it('reports the first problem only: an empty reference before a bad date', () => {
    expect(plain({ ref: '', date: 'bad' }).problem).toBe(
      'The reference is empty.',
    );
  });

  it('keeps what could be read next to the problem', () => {
    expect(plain({ date: 'bad' })).toMatchObject({
      reference: 'U1',
      amountPaise: 1000,
      code: 7,
      kind: 'PAID',
      reason: null,
    });
  });

  it('gives a return with a Credit column and no value the amount problem, not the money-in one', () => {
    const line = read(
      [
        'UTR',
        'Date',
        'Debit',
        'Credit',
        'Narration',
        'Status',
        'Reason',
        'Original reference',
      ],
      ['r1', '2026-11-05', '', '', 'PAY-0007', 'Returned', 'No account', 'u1'],
    );
    expect(line).toMatchObject({
      kind: 'RETURNED',
      amountPaise: null,
      problem: 'The amount is not a number above zero.',
    });
  });

  it('reads a return amount from the Credit column and a payment from the Debit column', () => {
    const headers = [
      'UTR',
      'Date',
      'Debit',
      'Credit',
      'Narration',
      'Status',
      'Reason',
      'Original reference',
    ];
    expect(
      read(headers, [
        'r1',
        '2026-11-05',
        '',
        '250.50',
        'PAY-0007',
        'Returned',
        'x',
        'u1',
      ]),
    ).toMatchObject({ kind: 'RETURNED', amountPaise: 25050, problem: null });
    expect(
      read(headers, [
        'p1',
        '2026-11-05',
        '99',
        '',
        'PAY-0007',
        'Success',
        '',
        '',
      ]),
    ).toMatchObject({ kind: 'PAID', amountPaise: 9900, problem: null });
  });

  it('cuts a long bank reason to the maximum without a problem (pinned)', () => {
    const headers = [...H, 'Status', 'Reason'];
    const line = read(headers, [
      'f1',
      '2026-11-05',
      '10',
      'PAY-0007',
      'Failed',
      'x'.repeat(MAX_DISBURSEMENT_REASON + 50),
    ]);
    expect(line.problem).toBeNull();
    expect(line.reason).toHaveLength(MAX_DISBURSEMENT_REASON);
  });

  it('uses the return code as the reason when there is no reason text', () => {
    const headers = [
      ...H,
      'Status',
      'Reason',
      'Return code',
      'Original reference',
    ];
    const line = read(headers, [
      'f1',
      '2026-11-05',
      '10',
      'PAY-0007',
      'Returned',
      '',
      'R03',
      'u1',
    ]);
    expect(line).toMatchObject({ reason: 'R03', problem: null });
  });

  it('asks a failed or returned line for a reason, and a PAID line gets none', () => {
    const headers = [...H, 'Status', 'Reason'];
    expect(
      read(headers, ['f1', '2026-11-05', '10', 'PAY-0007', 'Failed', ''])
        .problem,
    ).toBe("The bank's reason or return code is missing.");
    expect(
      read(headers, ['p1', '2026-11-05', '10', 'PAY-0007', 'Paid', 'ignored']),
    ).toMatchObject({
      kind: 'PAID',
      reason: null,
      problem: null,
    });
  });

  it('refuses a narration with no code and one with a second payslip, and finds one code repeated', () => {
    expect(read(H, ['u1', '2026-11-05', '10', 'salary']).problem).toBe(
      'No payslip code (PAY-0001) in the narration.',
    );
    expect(read(H, ['u1', '2026-11-05', '10', 'PAY-0007 PAY-7']).code).toBe(7);
    expect(
      read(H, ['u1', '2026-11-05', '10', 'PAY-0007 PAY-0008']).problem,
    ).toBe('The narration names more than one payslip.');
  });
});
