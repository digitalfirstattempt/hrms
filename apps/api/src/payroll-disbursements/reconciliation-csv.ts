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
  const line = (cells: (string | number | null)[]) =>
    cells.map((cell) => csvField(cell)).join(',');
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
        rupeesText(r.netPaise),
        rupeesText(r.disbursedPaise),
        rupeesText(r.balancePaise),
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
      rupeesText(totals.duePaise),
      rupeesText(totals.disbursedPaise),
      rupeesText(totals.balancePaise),
      null,
      `${totals.exceptionCount} need attention`,
      null,
      null,
      `${totals.unapprovedCount} not approved`,
    ]),
  ];
  return BOM + out.join('\r\n') + '\r\n';
}
