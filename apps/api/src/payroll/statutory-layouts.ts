import { BadRequestException } from '@nestjs/common';
import { csvField } from '../reports/report-csv.js';

/** One person's month for a portal upload layout (T-1340, D-1123). Money is integer paise. */
export interface StatutoryLayoutRow {
  name: string;
  /** Gross + earnings - unpaid leave: what the person was paid for the month. */
  wagesPaise: number;
  /** Unpaid leave in half days (2 = one day), as on the payslip. */
  unpaidHalfDays: number;
  /** Employer PF and ESIC on the payslip: a person is in a layout only when theirs is not 0. */
  pfPaise: number;
  esicPaise: number;
  /** The person's own PF, from the deduction lines marked EMPLOYEE_PF. */
  employeePfPaise: number;
  uan: string | null;
  esicNumber: string | null;
}

/** The EPF wage ceiling, paise: EPF, EPS and EDLI wages stop here (monthly). */
export const EPF_WAGE_CEILING_PAISE = 1_500_000;

/** EPS is 8.33% of EPS wages. */
const EPS_BASIS_POINTS = 833;

const ECR_SEPARATOR = '#~#';

/** Whole rupees, half up. The ECR and the ESIC sheet take whole rupees only. */
function wholeRupees(paise: number): number {
  return Math.floor((paise + 50) / 100);
}

/** Calendar days of `YYYY-MM`. */
export function daysInMonth(month: string): number {
  const [year, mon] = month.split('-').map(Number);
  return new Date(Date.UTC(year, mon, 0)).getUTCDate();
}

/** Days of the month the person was not paid for: a half day counts as a day for the portals. */
function unpaidDays(row: StatutoryLayoutRow, month: string): number {
  return Math.min(daysInMonth(month), Math.ceil(row.unpaidHalfDays / 2));
}

function refuse(problem: string, names: readonly string[]): never {
  const shown = names.slice(0, 5).join(', ');
  const more = names.length > 5 ? ` and ${names.length - 5} more` : '';
  throw new BadRequestException(`${problem}: ${shown}${more}.`);
}

/**
 * The EPFO ECR text file (ECR 2.0, T-1340, D-1123): no header row, one line per member, eleven fields joined by `#~#`
 * in the portal's order: UAN, member name, gross wages, EPF wages, EPS wages, EDLI wages, EPF contribution remitted
 * (the member's 12%), EPS contribution remitted (8.33% of EPS wages), EPF-EPS difference remitted, NCP days, refund of
 * advances. Amounts are whole rupees; EPF, EPS and EDLI wages stop at the wage ceiling. Refuses (400) when a member
 * has no UAN or no employee PF line, because the portal would reject the whole file.
 */
export function epfoEcrFile(
  month: string,
  rows: readonly StatutoryLayoutRow[],
): string {
  const people = rows.filter((r) => r.pfPaise > 0);
  const noUan = people.filter((r) => !r.uan).map((r) => r.name);
  if (noUan.length > 0) refuse('These people have no UAN on file', noUan);
  const noShare = people
    .filter((r) => r.employeePfPaise <= 0)
    .map((r) => r.name);
  if (noShare.length > 0) {
    refuse(
      'These people have no employee PF deduction (mark it as Employee PF under Settings > Deductions)',
      noShare,
    );
  }
  const lines = people.map((r) => {
    const gross = wholeRupees(r.wagesPaise);
    const capped = wholeRupees(Math.min(r.wagesPaise, EPF_WAGE_CEILING_PAISE));
    const epf = wholeRupees(r.employeePfPaise);
    const eps = Math.min(
      epf,
      Math.floor((capped * EPS_BASIS_POINTS + 5000) / 10_000),
    );
    return [
      r.uan,
      r.name
        .replace(/[#~\r\n]+/g, ' ')
        .replace(/ {2,}/g, ' ')
        .trim(),
      gross,
      capped,
      capped,
      capped,
      epf,
      eps,
      epf - eps,
      unpaidDays(r, month),
      0,
    ].join(ECR_SEPARATOR);
  });
  return lines.length > 0 ? lines.join('\r\n') + '\r\n' : '';
}

/** The ESIC monthly contribution sheet's headings, as the portal's template words them (T-1340, D-1123). */
export const ESIC_SHEET_HEADINGS = [
  'IP Number',
  'IP Name',
  'No of Days for which wages paid/payable during the month',
  'Total Monthly Wages',
  'Reason Code for Zero workings days(numeric only; provide 0 for all other reasons- Click on the link for reasons)',
  'Last Working Day(Format DD/MM/YYYY or DD-MM-YYYY)',
] as const;

/**
 * The ESIC monthly contribution sheet as CSV (T-1340, D-1123): IP number (10 digits), name, days wages were paid,
 * total monthly wages in whole rupees, a reason code (0 when days were paid, 1 "without payment" when none) and the
 * last working day, left empty (not kept). No byte-order mark, so the first heading reads as is. Refuses (400) when a
 * person has no 10-digit ESIC number, which the portal needs.
 */
export function esicContributionSheet(
  month: string,
  rows: readonly StatutoryLayoutRow[],
): string {
  const people = rows.filter((r) => r.esicPaise > 0);
  const noNumber = people
    .filter((r) => !r.esicNumber || !/^\d{10}$/.test(r.esicNumber))
    .map((r) => r.name);
  if (noNumber.length > 0) {
    refuse('These people have no 10-digit ESIC number on file', noNumber);
  }
  const line = (cells: (string | number | null)[]) =>
    cells.map((c) => csvField(c)).join(',');
  const out = [
    line([...ESIC_SHEET_HEADINGS]),
    ...people.map((r) => {
      const days = daysInMonth(month) - unpaidDays(r, month);
      return line([
        r.esicNumber,
        r.name,
        days,
        wholeRupees(r.wagesPaise),
        days > 0 ? 0 : 1,
        null,
      ]);
    }),
  ];
  return out.join('\r\n') + '\r\n';
}
