import { reconciliationCsv } from './reconciliation-csv.js';
import type {
  ReconciliationRow,
  ReconciliationTotals,
} from './dto/payroll-disbursement.response.js';

function row(over: Partial<ReconciliationRow>): ReconciliationRow {
  return {
    id: 'p1',
    code: 7,
    employee: { id: 'u1', name: 'Deepa' },
    month: '2026-10',
    weekStart: null,
    netPaise: 100_000,
    disbursedPaise: 25_050,
    balancePaise: 74_950,
    state: 'PART_PAID',
    exception: 'PART_PAID',
    approvedAt: '2026-10-31T00:00:00.000Z',
    approvedBy: { id: 'u2', name: 'Deepa' },
    canApprove: false,
    failedCount: 1,
    reversedCount: 0,
    canRevoke: false,
    ...over,
  };
}

const TOTALS: ReconciliationTotals = {
  duePaise: 300_000,
  disbursedPaise: 25_050,
  balancePaise: 274_950,
  exceptionCount: 2,
  unapprovedCount: 1,
  pendingCount: 2,
  partPaidCount: 1,
  paidCount: 0,
};

describe('reconciliationCsv (T-1024)', () => {
  it('writes rupees per payslip, labels, a totals row, and defuses formulas', () => {
    const csv = reconciliationCsv(
      '2026-10',
      [
        row({}),
        row({
          id: 'p2',
          code: 8,
          employee: { id: 'u3', name: '=Deepa' },
          netPaise: 200_000,
          disbursedPaise: 0,
          balancePaise: 200_000,
          state: 'PENDING',
          exception: 'FAILED',
          approvedAt: null,
        }),
      ],
      TOTALS,
    );
    expect(csv.startsWith('﻿')).toBe(true);
    const lines = csv.slice(1).split('\r\n');
    expect(lines[0]).toBe(
      'Month,Payslip,Employee,Net pay (INR),Paid (INR),Owed (INR),State,Exception,Failed payments,Reversed payments,Approved for payment',
    );
    expect(lines[1]).toBe(
      '2026-10,PAY-0007,Deepa,1000.00,250.50,749.50,Part paid,Part paid,1,0,Yes',
    );
    expect(lines[2]).toBe(
      "2026-10,PAY-0008,'=Deepa,2000.00,0.00,2000.00,Not paid,Payment failed,1,0,No",
    );
    expect(lines[3]).toBe(
      '2026-10,Total,,3000.00,250.50,2749.50,,2 need attention,,,1 not approved',
    );
    expect(lines[4]).toBe('');
  });

  it('writes a negative amount as a number, never as text', () => {
    const csv = reconciliationCsv(
      '2026-10',
      [
        row({
          netPaise: -1_200,
          disbursedPaise: 0,
          balancePaise: 0,
          state: 'PENDING',
          exception: null,
        }),
      ],
      { ...TOTALS, duePaise: -1_200, disbursedPaise: 0, balancePaise: -1_200 },
    );
    expect(csv).not.toContain("'");
    const lines = csv.slice(1).split('\r\n');
    expect(lines[1]).toBe(
      '2026-10,PAY-0007,Deepa,-12.00,0.00,0.00,Not paid,,1,0,Yes',
    );
    expect(lines[2]).toBe(
      '2026-10,Total,,-12.00,0.00,-12.00,,2 need attention,,,1 not approved',
    );
  });

  it('writes only the header and the totals for an empty month', () => {
    const csv = reconciliationCsv('2026-10', [], {
      ...TOTALS,
      duePaise: 0,
      disbursedPaise: 0,
      balancePaise: 0,
      exceptionCount: 0,
      unapprovedCount: 0,
    });
    expect(csv.slice(1).split('\r\n')).toHaveLength(3);
  });
});
