import { csvField, rupeesText } from '../reports/report-csv.js';

/** Lets Excel read UTF-8 names correctly. */
const BOM = '﻿';

/** One person's employer PF and ESIC for a month, integer paise (T-1102, D-381). */
export interface StatutoryReturnRow {
  name: string;
  email: string;
  pfPaise: number;
  esicPaise: number;
  /** The PF portal's UAN. Read only when the file carries the ID columns (T-1180, D-440). */
  uan?: string | null;
  /** The ESIC portal's insurance number. */
  esicNumber?: string | null;
}

/**
 * The statutory returns file (T-1102, D-381): one row per person with the month's employer PF and ESIC from
 * the payslip lines, then a totals row. Rupees by integer maths, CRLF line ends, UTF-8 with a byte-order
 * mark and formula-safe text cells, the same as the report exports. With `withIds` (the Owner and Accounts, T-1180,
 * D-440) each row also carries the person's UAN and ESIC number, the keys the two filing portals match people on;
 * without it the file has no such column at all.
 */
export function statutoryReturnCsv(
  month: string,
  rows: readonly StatutoryReturnRow[],
  withIds = false,
): string {
  const line = (cells: (string | number | null)[]) =>
    cells.map((cell) => csvField(cell)).join(',');
  const pf = rows.reduce((sum, r) => sum + r.pfPaise, 0);
  const esic = rows.reduce((sum, r) => sum + r.esicPaise, 0);
  const out = [
    line([
      'Month',
      'Name',
      'Email',
      ...(withIds ? ['UAN', 'ESIC number'] : []),
      'Employer PF (INR)',
      'Employer ESIC (INR)',
      'Total (INR)',
    ]),
    ...rows.map((r) =>
      line([
        month,
        r.name,
        r.email,
        ...(withIds ? [r.uan ?? null, r.esicNumber ?? null] : []),
        rupeesText(r.pfPaise),
        rupeesText(r.esicPaise),
        rupeesText(r.pfPaise + r.esicPaise),
      ]),
    ),
    line([
      month,
      'Total',
      null,
      ...(withIds ? [null, null] : []),
      rupeesText(pf),
      rupeesText(esic),
      rupeesText(pf + esic),
    ]),
  ];
  return BOM + out.join('\r\n') + '\r\n';
}
