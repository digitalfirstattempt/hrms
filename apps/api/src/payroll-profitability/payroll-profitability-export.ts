import { reportCsv } from '../reports/report-csv.js';
import type {
  ReportCell,
  ReportColumn,
} from '../reports/dto/report.response.js';
import { reportXlsx } from '../reports/report-xlsx.js';
import type {
  PayrollProfitabilityFigures,
  PayrollProfitabilityRow,
} from './dto/payroll-profitability.response.js';

/** Client code as the screen prints it, `CLI-0001`. */
function clientCodeText(code: number): string {
  return `CLI-${String(code).padStart(4, '0')}`;
}

/** The By site row of revenue no site line carries (D-1150). */
const NOT_SITE_SPECIFIC = 'Not site-specific';

const COLUMNS: ReportColumn[] = [
  { key: 'client', label: 'Client', format: 'TEXT' },
  { key: 'clientCode', label: 'Client code', format: 'CODE' },
  { key: 'sites', label: 'Sites', format: 'TEXT' },
  { key: 'headcount', label: 'People', format: 'COUNT' },
  { key: 'payslipCount', label: 'People with a payslip', format: 'COUNT' },
  { key: 'settlementCount', label: 'People settled', format: 'COUNT' },
  { key: 'weeklyCount', label: 'People paid weekly', format: 'COUNT' },
  { key: 'invoiced', label: 'Invoiced (INR)', format: 'MONEY' },
  { key: 'writtenOff', label: 'Written off (INR)', format: 'MONEY' },
  { key: 'notes', label: 'Credit and debit notes (INR)', format: 'MONEY' },
  { key: 'expectedFee', label: 'Expected fee (INR)', format: 'MONEY' },
  { key: 'revenue', label: 'Revenue by billing month (INR)', format: 'MONEY' },
  { key: 'payroll', label: 'Payroll (INR)', format: 'MONEY' },
  { key: 'employer', label: 'Employer (INR)', format: 'MONEY' },
  { key: 'settlements', label: 'Final settlements (INR)', format: 'MONEY' },
  { key: 'extrasCost', label: 'Extras cost (INR)', format: 'MONEY' },
  { key: 'extrasMarkup', label: 'Extras markup (INR)', format: 'MONEY' },
  { key: 'feeMargin', label: 'Fee margin (INR)', format: 'MONEY' },
  { key: 'margin', label: 'Margin (%)', format: 'BASIS_POINTS' },
  {
    key: 'outstanding',
    label: 'Outstanding by billing month (INR)',
    format: 'MONEY',
  },
];

const figureCells = (f: PayrollProfitabilityFigures): ReportCell[] => [
  f.headcount,
  f.payslipCount,
  f.settlementCount,
  f.weeklyCount,
  f.invoicedPaise,
  f.writtenOffPaise,
  f.noteAdjustmentPaise,
  f.expectedFeePaise,
  f.revenuePaise,
  f.payrollCostPaise,
  f.employerCostPaise,
  f.settlementPaise,
  f.extrasCostPaise,
  f.extrasMarkupPaise,
  f.feeMarginPaise,
  f.marginBasisPoints,
  f.outstandingPaise,
];

/**
 * The profitability report's download (T-1034, D-490). Rows and totals are the ones the screen shows, taken from
 * the same read (`PayrollProfitabilityService.read`), so a file cannot differ from the screen. Money cells are
 * integer paise written as rupees by integer maths and the margin is basis points written as a percent
 * (`reportCsv` / `reportXlsx`); a margin with no revenue is an empty cell (the screen's dash). Text cells are
 * formula-safe (`csvField` for CSV, inline strings for Excel). The last row is the totals over every client.
 * With `bySite` it holds the By site rows, one per client and site.
 * No per-person figure is ever in it (D-345).
 */
function cells(
  rows: readonly PayrollProfitabilityRow[],
  totals: PayrollProfitabilityFigures,
  total: number,
  bySite: boolean,
) {
  return {
    rows: rows.map((r): ReportCell[] => [
      r.clientName,
      clientCodeText(r.clientCode),
      bySite ? r.site || NOT_SITE_SPECIFIC : r.sites,
      ...figureCells(r),
    ]),
    totals: [
      `All ${total} ${bySite ? 'client sites' : 'clients'}`,
      null,
      null,
      ...figureCells(totals),
    ],
  };
}

export function payrollProfitabilityCsv(
  rows: readonly PayrollProfitabilityRow[],
  totals: PayrollProfitabilityFigures,
  total: number,
  bySite = false,
): string {
  const c = cells(rows, totals, total, bySite);
  return reportCsv(COLUMNS, c.rows, c.totals);
}

export function payrollProfitabilityXlsx(
  month: string,
  rows: readonly PayrollProfitabilityRow[],
  totals: PayrollProfitabilityFigures,
  total: number,
  bySite = false,
): Buffer {
  const c = cells(rows, totals, total, bySite);
  return reportXlsx(`Profitability ${month}`, COLUMNS, [...c.rows, c.totals]);
}
