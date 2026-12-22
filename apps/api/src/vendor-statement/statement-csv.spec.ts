import { describe, expect, it } from 'vitest';
import { statementCsv } from './statement-csv.js';
import { buildLedger } from './statement-ledger.js';

describe('statementCsv', () => {
  it('writes an opening row, the lines in rupees and a closing row', () => {
    const csv = statementCsv(
      [
        {
          key: 'EARNING:a',
          date: '2026-03-10',
          kind: 'EARNING',
          candidate: { id: 'c1', code: 7, name: '=Deepa, Jr' },
          code: 12,
          detail: null,
          amountPaise: 3500050,
          balancePaise: 3500050,
        },
      ],
      {
        submissionsCount: 0,
        joiningsCount: 0,
        ticketsCount: 0,
        openingPaise: 0,
        earningsPaise: 3500050,
        deductionsPaise: 0,
        paidPaise: 0,
        closingPaise: 3500050,
        openClawbackPaise: 0,
      },
      '2026-03-01',
    );
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv.split('\r\n')).toEqual([
      '﻿Date,Type,Candidate,Reference,Detail,Amount (INR),Balance (INR)',
      '2026-03-01,Opening balance,,,,,0.00',
      `2026-03-10,Earning,"'=Deepa, Jr (CAND-0007)",VPY-0012,,35000.50,35000.50`,
      ',Closing balance,,,,,35000.50',
      '',
    ]);
  });

  it('writes negative amounts and balances as plain numbers, still guarding text', () => {
    const csv = statementCsv(
      [
        {
          key: 'TDS:a',
          date: '2026-03-12',
          kind: 'TDS',
          candidate: null,
          code: null,
          detail: '-Deepa note',
          amountPaise: -54000,
          balancePaise: -4000,
        },
      ],
      {
        submissionsCount: 0,
        joiningsCount: 0,
        ticketsCount: 0,
        openingPaise: 50000,
        earningsPaise: 0,
        deductionsPaise: 54000,
        paidPaise: 0,
        closingPaise: -4000,
        openClawbackPaise: 0,
      },
      '2026-03-01',
    );
    expect(csv.split('\r\n').slice(1, 4)).toEqual([
      '2026-03-01,Opening balance,,,,,500.00',
      "2026-03-12,TDS withheld,,,'-Deepa note,-540.00,-40.00",
      ',Closing balance,,,,,-40.00',
    ]);
  });

  it('keeps the ledger order of same-day lines, made first first (T-2401)', () => {
    const base = { candidate: null, code: null, amountPaise: 0 };
    const { lines, totals } = buildLedger(
      [
        {
          ...base,
          key: 'ADJUSTMENT:a',
          date: '2026-06-02',
          kind: 'ADJUSTMENT',
          detail: 'undo bonus',
          amountPaise: -20_00,
          at: 2,
        },
        {
          ...base,
          key: 'ADJUSTMENT:z',
          date: '2026-06-02',
          kind: 'ADJUSTMENT',
          detail: 'bonus',
          amountPaise: 20_00,
          at: 1,
        },
      ],
      null,
      null,
    );
    const rows = statementCsv(lines, totals, null).split('\r\n');
    expect(rows.slice(2, 4)).toEqual([
      '2026-06-02,Adjustment,,,bonus,20.00,20.00',
      '2026-06-02,Adjustment,,,undo bonus,-20.00,0.00',
    ]);
  });
});
