import {
  isStaffingFeeModel,
  staffingFee,
  type CommercialTerms,
  type InvoiceLineKind,
  STAFFING_FEE_BASE_LABEL,
} from '@fa/shared';
import { monthLabel } from '../common/date-only.js';

/** One cost-sheet group that counts: the people at a site with a client-approved timesheet and a payslip for the month. */
export interface StaffingGroup {
  site: string;
  headcount: number;
  grossPaise: number;
  employerContributionsPaise: number;
}

export interface StaffingAdjustment {
  description: string;
  amountPaise: number;
}

/** A line as the invoice will store it: `title` and `description` are the two print lines. */
export interface StaffingLine {
  lineKind: InvoiceLineKind;
  title: string;
  description: string;
  site: string | null;
  headcount: number | null;
  amountPaise: number;
}

export interface StaffingPlan {
  lines: StaffingLine[];
  headcount: number;
  grossPaise: number;
  employerContributionsPaise: number;
  basePaise: number;
  serviceFeePaise: number;
  passThroughPaise: number;
  adjustmentsPaise: number;
  subtotalPaise: number;
}

/** 1250 basis points → "12.5%", 500 → "5%". */
export function percentText(basisPoints: number): string {
  return `${Number((basisPoints / 100).toFixed(2))}%`;
}

const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;

function feeDescription(
  terms: CommercialTerms,
  month: string,
  headcount: number,
): string {
  const label = monthLabel(month);
  switch (terms.model) {
    case 'PER_HEAD':
      return `${label}: service fee per head, ${people(headcount)}`;
    case 'RETAINER':
      return `${label}: monthly retainer`;
    case 'MARKUP':
    case 'COST_PLUS': {
      const base = terms.feeBase
        ? STAFFING_FEE_BASE_LABEL[terms.feeBase].toLowerCase()
        : 'cost';
      const word = terms.model === 'MARKUP' ? 'markup' : 'margin';
      return `${label}: ${word} ${percentText(terms.feeBasisPoints ?? 0)} of ${base}`;
    }
    default:
      return `${label}: service fee`;
  }
}

/**
 * The lines of a staffing invoice (T-901, F-168, D-348): per site the payroll cost passed through (COST_PLUS only) and the
 * service fee from `staffingFee` on that site's people and costs, then the signed adjustments. A retainer is one line for the
 * whole client, priced once on every site together (its amount does not depend on how sites split). Money is integer paise;
 * a percentage fee rounds per site, as the lines print. Returns null when the terms are not a priceable staffing model.
 */
export function planStaffingLines(
  terms: CommercialTerms,
  month: string,
  groups: StaffingGroup[],
  adjustments: StaffingAdjustment[],
): StaffingPlan | null {
  if (!isStaffingFeeModel(terms.model)) return null;
  const lines: StaffingLine[] = [];
  let basePaise = 0;
  let serviceFeePaise = 0;
  let passThroughPaise = 0;
  const totals = groups.reduce(
    (sum, g) => ({
      headcount: sum.headcount + g.headcount,
      grossPaise: sum.grossPaise + g.grossPaise,
      employerContributionsPaise:
        sum.employerContributionsPaise + g.employerContributionsPaise,
    }),
    { headcount: 0, grossPaise: 0, employerContributionsPaise: 0 },
  );
  const label = monthLabel(month);
  if (terms.model === 'RETAINER') {
    const quote = staffingFee(terms, totals.headcount, totals);
    if (!quote) return null;
    serviceFeePaise = quote.feePaise;
    if (quote.feePaise > 0) {
      lines.push({
        lineKind: 'STAFFING_FEE',
        title: 'Staffing services',
        description: feeDescription(terms, month, totals.headcount),
        site: null,
        headcount: totals.headcount,
        amountPaise: quote.feePaise,
      });
    }
  } else {
    for (const g of groups) {
      const quote = staffingFee(terms, g.headcount, g);
      if (!quote) return null;
      basePaise += quote.basePaise;
      serviceFeePaise += quote.feePaise;
      passThroughPaise += quote.passThroughPaise;
      if (quote.passThroughPaise > 0) {
        lines.push({
          lineKind: 'STAFFING_COST',
          title: g.site,
          description: `${label}: payroll cost, ${people(g.headcount)}`,
          site: g.site,
          headcount: g.headcount,
          amountPaise: quote.passThroughPaise,
        });
      }
      if (quote.feePaise > 0) {
        lines.push({
          lineKind: 'STAFFING_FEE',
          title: g.site,
          description: feeDescription(terms, month, g.headcount),
          site: g.site,
          headcount: g.headcount,
          amountPaise: quote.feePaise,
        });
      }
    }
  }
  let adjustmentsPaise = 0;
  for (const a of adjustments) {
    adjustmentsPaise += a.amountPaise;
    lines.push({
      lineKind: 'ADJUSTMENT',
      title: 'Adjustment',
      description: a.description,
      site: null,
      headcount: null,
      amountPaise: a.amountPaise,
    });
  }
  const subtotalPaise = serviceFeePaise + passThroughPaise + adjustmentsPaise;
  if (!Number.isSafeInteger(subtotalPaise)) return null;
  return {
    lines,
    ...totals,
    basePaise,
    serviceFeePaise,
    passThroughPaise,
    adjustmentsPaise,
    subtotalPaise,
  };
}
