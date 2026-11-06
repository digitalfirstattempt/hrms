import {
  DISBURSEMENT_EXCEPTION_LABEL,
  DISBURSEMENT_STATE_LABEL,
} from '@fa/shared';
import { csvField, rupeesText } from '../reports/report-csv.js';
import { payslipCodeText } from './bank-file.js';
import type {
  ReconciliationRow,
  ReconciliationTotals,
} from './dto/payroll-disbursement.response.js';

/** Lets Excel read UTF-8 names correctly. */
const BOM = '﻿';

/** A rupee amount already written, kept out of `csvField`. */
interface Money {
  money: string;
}

/**
 * The month's disbursement reconciliation as a CSV (T-1024, D-417): the rows and totals the screen shows, written
 * from the same response (`PayrollDisbursementsService.reconciliation` builds both), so the file cannot differ from
 * the screen. One row per payslip with net pay, paid, owed, state and exception, then a totals row. Rupees by integer
 * maths, CRLF, UTF-8 with a byte-order mark and formula-safe text cells, like `statutoryReturnCsv`. No bank account
 * number is ever in it.
 */
export function reconciliationCsv(
  month: string,
  rows: readonly ReconciliationRow[],
  totals: ReconciliationTotals,
): string {
  // A money cell is digits, `-` and `.` only, written as it is: `csvField` would prefix a negative with `'` and make
  // it text (the way `csvCell` leaves a MONEY cell alone in the report exports). Every other cell is `csvField`.
  const money = (paise: number): Money => ({ money: rupeesText(paise) });
  const line = (cells: (string | number | Money | null)[]) =>
    cells
      .map((cell) =>
        cell !== null && typeof cell === 'object' ? cell.money : csvField(cell),
      )
      .join(',');
  const out = [
    line([
      'Month',
      'Payslip',
      'Employee',
      'Net pay (INR)',
      'Paid (INR)',
      'Owed (INR)',
      'State',
      'Exception',
      'Failed payments',
      'Reversed payments',
      'Approved for payment',
    ]),
    ...rows.map((r) =>
      line([
        month,
        payslipCodeText(r.code),
        r.employee.name,
        money(r.netPaise),
        money(r.disbursedPaise),
        money(r.balancePaise),
        DISBURSEMENT_STATE_LABEL[r.state],
        r.exception ? DISBURSEMENT_EXCEPTION_LABEL[r.exception] : null,
        r.failedCount,
        r.reversedCount,
        r.approvedAt ? 'Yes' : 'No',
      ]),
    ),
    line([
      month,
      'Total',
      null,
      money(totals.duePaise),
      money(totals.disbursedPaise),
      money(totals.balancePaise),
      null,
      `${totals.exceptionCount} need attention`,
      null,
      null,
      `${totals.unapprovedCount} not approved`,
    ]),
  ];
  return BOM + out.join('\r\n') + '\r\n';
}
