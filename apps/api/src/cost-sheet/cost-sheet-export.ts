import { reportCsv } from '../reports/report-csv.js';
import type {
  ReportCell,
  ReportColumn,
} from '../reports/dto/report.response.js';
import { reportXlsx } from '../reports/report-xlsx.js';
import type {
  CostSheetFigures,
  CostSheetRow,
} from './dto/cost-sheet.response.js';

/** Client code as the screen prints it, `CLI-0001`. */
function clientCodeText(code: number): string {
  return `CLI-${String(code).padStart(4, '0')}`;
}

const COLUMNS: ReportColumn[] = [
  { key: 'client', label: 'Client', format: 'TEXT' },
  { key: 'clientCode', label: 'Client code', format: 'CODE' },
  { key: 'site', label: 'Site', format: 'TEXT' },
  { key: 'headcount', label: 'People', format: 'COUNT' },
  { key: 'payslipCount', label: 'People with a payslip', format: 'COUNT' },
  { key: 'settlementCount', label: 'People settled', format: 'COUNT' },
  { key: 'weeklyCount', label: 'People paid weekly', format: 'COUNT' },
  { key: 'approvedTimesheets', label: 'Approved timesheets', format: 'COUNT' },
  { key: 'salary', label: 'Salary (INR)', format: 'MONEY' },
  { key: 'benefits', label: 'Benefits (INR)', format: 'MONEY' },
  { key: 'adjustments', label: 'Adjustments (INR)', format: 'MONEY' },
  {
    key: 'employer',
    label: 'Employer contributions (INR)',
    format: 'MONEY',
  },
  { key: 'settlements', label: 'Final settlements (INR)', format: 'MONEY' },
  { key: 'total', label: 'Total cost (INR)', format: 'MONEY' },
  {
    key: 'weekly',
    label: 'Weekly pay not in total (INR)',
    format: 'MONEY',
  },
];

const figureCells = (f: CostSheetFigures): ReportCell[] => [
  f.headcount,
  f.payslipCount,
  f.settlementCount,
  f.weeklyCount,
  f.approvedTimesheets,
  f.grossPaise,
  f.benefitsPaise,
  f.adjustmentsPaise,
  f.employerContributionsPaise,
  f.settlementPaise,
  f.totalCostPaise,
  f.weeklyPaise,
];

/**
 * The cost sheet's download (T-983, D-450). Rows and totals are the ones the screen shows, taken from the same read
 * (`CostSheetService.read`), so a file cannot differ from the screen. Money cells are integer paise written as
 * rupees by integer maths (`reportCsv` / `reportXlsx`); text cells are formula-safe (`csvField` for CSV, inline
 * strings for Excel). The last row is the totals over every row. No per-person figure is ever in it (D-317).
 */
function cells(
  rows: readonly CostSheetRow[],
  totals: CostSheetFigures,
  total: number,
) {
  return {
    rows: rows.map((r): ReportCell[] => [
      r.clientName,
      clientCodeText(r.clientCode),
      r.site,
      ...figureCells(r),
    ]),
    totals: [
      `All ${total} client sites`,
      null,
      null,
      ...figureCells(totals),
    ] as ReportCell[],
  };
}

export function costSheetCsv(
  rows: readonly CostSheetRow[],
  totals: CostSheetFigures,
  total: number,
): string {
  const c = cells(rows, totals, total);
  return reportCsv(COLUMNS, c.rows, c.totals);
}

export function costSheetXlsx(
  month: string,
  rows: readonly CostSheetRow[],
  totals: CostSheetFigures,
  total: number,
): Buffer {
  const c = cells(rows, totals, total);
  return reportXlsx(`Cost sheet ${month}`, COLUMNS, [...c.rows, c.totals]);
}
