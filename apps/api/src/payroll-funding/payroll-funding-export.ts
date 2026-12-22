import { reportCsv } from '../reports/report-csv.js';
import type {
  ReportCell,
  ReportColumn,
} from '../reports/dto/report.response.js';
import type {
  PayrollFundingFigures,
  PayrollFundingRow,
} from './dto/payroll-funding.response.js';

/** Client code as the screen prints it, `CLI-0001`. */
function clientCodeText(code: number): string {
  return `CLI-${String(code).padStart(4, '0')}`;
}

const COLUMNS: ReportColumn[] = [
  { key: 'client', label: 'Client', format: 'TEXT' },
  { key: 'clientCode', label: 'Client code', format: 'CODE' },
  { key: 'headcount', label: 'People deployed', format: 'COUNT' },
  { key: 'payslipCount', label: 'People with a payslip', format: 'COUNT' },
  { key: 'settlementCount', label: 'People settled', format: 'COUNT' },
  { key: 'weeklyCount', label: 'People paid weekly', format: 'COUNT' },
  { key: 'netPay', label: 'Net pay (INR)', format: 'MONEY' },
  { key: 'employer', label: 'Employer contributions (INR)', format: 'MONEY' },
  { key: 'settlements', label: 'Final settlements (INR)', format: 'MONEY' },
  { key: 'required', label: 'Needed (INR)', format: 'MONEY' },
  { key: 'advance', label: 'Advance at month end (INR)', format: 'MONEY' },
  { key: 'prefunded', label: 'Paid for month (INR)', format: 'MONEY' },
  { key: 'shortage', label: 'Shortage (INR)', format: 'MONEY' },
  { key: 'surplus', label: 'Surplus (INR)', format: 'MONEY' },
  { key: 'disbursed', label: 'Paid out to staff (INR)', format: 'MONEY' },
  { key: 'exposure', label: 'Exposure (INR)', format: 'MONEY' },
];

const figureCells = (f: PayrollFundingFigures): ReportCell[] => [
  f.headcount,
  f.payslipCount,
  f.settlementCount,
  f.weeklyCount,
  f.netPayPaise,
  f.employerCostPaise,
  f.settlementNetPaise,
  f.requiredPaise,
  f.advanceBalancePaise,
  f.prefundedPaise,
  f.shortagePaise,
  f.surplusPaise,
  f.disbursedPaise,
  f.exposurePaise,
];

/**
 * The funding screen's download (T-1160, D-540). Rows and totals are the ones the screen shows, taken from the same
 * read (`PayrollFundingService.read`), so a file cannot differ from the screen. Money cells are integer paise written
 * as rupees by integer maths (`reportCsv`); text cells are formula-safe. The last row is the totals over every client in
 * scope, labelled as on the screen: with the shortage filter on, the rows are only the short clients and the label says
 * the totals are not. No per-person figure is ever in it (D-377).
 */
export function payrollFundingCsv(
  rows: readonly PayrollFundingRow[],
  totals: PayrollFundingFigures,
  total: number,
  shortageOnly: boolean,
): string {
  return reportCsv(
    COLUMNS,
    rows.map((r): ReportCell[] => [
      r.clientName,
      clientCodeText(r.clientCode),
      ...figureCells(r),
    ]),
    [
      shortageOnly
        ? 'All clients (not only those shown)'
        : `All ${total} clients`,
      null,
      ...figureCells(totals),
    ],
  );
}
