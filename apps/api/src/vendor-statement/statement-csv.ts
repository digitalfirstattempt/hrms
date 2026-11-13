import { VENDOR_STATEMENT_LINE_KIND_LABEL } from '@fa/shared';
import { csvField, rupeesText } from '../reports/report-csv.js';
import type {
  VendorStatementLine,
  VendorStatementTotals,
} from './dto/vendor-statement.response.js';

/** Lets Excel read UTF-8 names correctly. */
const BOM = '﻿';

const pad = (code: number) => String(code).padStart(4, '0');

/**
 * The statement as a CSV (T-853, D-239): an opening row, every line of the range with the amount
 * and the balance after it in rupees, then a closing row. CRLF line ends, UTF-8 with a byte-order
 * mark, the same as the report exports. Built from the lines the screen shows.
 */
export function statementCsv(
  lines: VendorStatementLine[],
  totals: VendorStatementTotals,
  from: string | null,
): string {
  // A number is money in paise and is written as plain rupees. Only text goes through `csvField`,
  // whose formula guard would otherwise turn a negative amount into `'-540.00`.
  const row = (cells: (string | number | null)[]) =>
    cells
      .map((cell) => (typeof cell === 'number' ? rupeesText(cell) : csvField(cell)))
      .join(',');
  const reference = (line: VendorStatementLine) => {
    if (line.code === null) return null;
    return `${line.kind === 'TICKET' ? 'VTK' : 'VPY'}-${pad(line.code)}`;
  };
  const rows = [
    row([
      'Date',
      'Type',
      'Candidate',
      'Reference',
      'Detail',
      'Amount (INR)',
      'Balance (INR)',
    ]),
    row([
      from ?? '',
      'Opening balance',
      null,
      null,
      null,
      null,
      totals.openingPaise,
    ]),
    ...lines.map((line) =>
      row([
        line.date,
        VENDOR_STATEMENT_LINE_KIND_LABEL[line.kind],
        line.candidate
          ? `${line.candidate.name} (CAND-${pad(line.candidate.code)})`
          : null,
        reference(line),
        line.detail,
        line.amountPaise,
        line.balancePaise,
      ]),
    ),
    row([
      null,
      'Closing balance',
      null,
      null,
      null,
      null,
      totals.closingPaise,
    ]),
  ];
  return BOM + rows.join('\r\n') + '\r\n';
}
