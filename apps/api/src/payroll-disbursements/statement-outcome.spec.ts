import { describe, expect, it } from 'vitest';
import { parseStatement } from './bank-file.js';

describe('parseStatement failed and returned lines (T-1220)', () => {
  const lines = (headers: string[], rows: string[][]) =>
    parseStatement({
      format: 'CSV',
      headers,
      rows: rows.map((fields, i) => ({ line: i + 2, fields })),
    });
  const H = [
    'Reference',
    'Date',
    'Amount',
    'Narration',
    'Status',
    'Reason',
    'Original reference',
  ];
  it('reads a status word, not the narration', () => {
    const [failed, returned, paid, odd, noReason] = lines(H, [
      ['u1', '2026-11-05', '10', 'PAY-0007', 'Failed', 'Account closed', ''],
      ['u2', '2026-11-05', '10', 'PAY-0007', 'RETURNED', 'Bank rejected', 'u1'],
      ['u3', '2026-11-05', '10', 'PAY-0007', 'Success', '', ''],
      ['u4', '2026-11-05', '10', 'PAY-0007', 'Pending', '', ''],
      ['u5', '2026-11-05', '10', 'PAY-0007', 'Failed', '', ''],
    ]);
    expect(failed).toMatchObject({
      kind: 'FAILED',
      reason: 'Account closed',
      problem: null,
    });
    expect(returned).toMatchObject({
      kind: 'RETURNED',
      originalReference: 'U1',
      problem: null,
    });
    expect(paid).toMatchObject({ kind: 'PAID', reason: null, problem: null });
    expect(odd.problem).toContain('Pending');
    expect(noReason.problem).toContain('reason');
  });
  it('treats a return code as a return and uses it as the reason', () => {
    const [a] = lines(
      [
        'Reference',
        'Date',
        'Amount',
        'Narration',
        'Return code',
        'Original reference',
      ],
      [['r1', '2026-11-05', '10', 'PAY-0007', 'R03', 'u1']],
    );
    expect(a).toMatchObject({
      kind: 'RETURNED',
      reason: 'R03',
      originalReference: 'U1',
      problem: null,
    });
  });
  it('reads a success return code as a payment and asks a return for its original', () => {
    const cols = ['Reference', 'Date', 'Amount', 'Narration', 'Return code'];
    const [ok, zero, na, noOriginal] = lines(
      [...cols, 'Original reference'],
      [
        ['p1', '2026-11-05', '10', 'PAY-0007', '00', ''],
        ['p2', '2026-11-05', '10', 'PAY-0007', '0', ''],
        ['p3', '2026-11-05', '10', 'PAY-0007', 'NA', ''],
        ['p4', '2026-11-05', '10', 'PAY-0007', 'R03', ''],
      ],
    );
    for (const l of [ok, zero, na]) {
      expect(l).toMatchObject({ kind: 'PAID', problem: null });
    }
    expect(noOriginal.kind).toBe('RETURNED');
    expect(noOriginal.problem).toContain('Original reference');
  });
  it('lets a return arrive as a credit; a plain credit stays refused', () => {
    const [ret, credit] = lines(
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
      [
        [
          'r1',
          '2026-11-05',
          '',
          '10',
          'PAY-0007',
          'Returned',
          'No account',
          'u1',
        ],
        ['c1', '2026-11-05', '', '10', 'PAY-0007', '', '', ''],
      ],
    );
    expect(ret).toMatchObject({
      kind: 'RETURNED',
      amountPaise: 1000,
      problem: null,
    });
    expect(credit.problem).toContain('money in');
  });
});
