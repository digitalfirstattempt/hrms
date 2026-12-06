import {
  applyBillingMinimum,
  isStaffingFeeModel,
  NO_BILLING_MINIMUM,
  quarterTrueUpPaise,
  type BillingMinimum,
  type MinimumResult,
  staffingFeeParts,
  type StaffingFeePart,
  type CommercialTerms,
  type InvoiceLineKind,
  STAFFING_EXTRA_KIND_LABEL,
  staffingExtraMarkup,
  type StaffingExtraKind,
  type StaffingExtraTreatment,
  STAFFING_FEE_BASE_LABEL,
  type SiteRate,
  siteTerms,
} from '@fa/shared';
import {
  daysBetween,
  monthEndOf,
  monthLabel,
  sentenceDay,
} from '../common/date-only.js';
import { formatRupees } from '../payments/rupees.js';

/** One cost-sheet group that counts: the people at a site with a client-approved timesheet and a payslip for the month. */
export interface StaffingGroup {
  site: string;
  headcount: number;
  grossPaise: number;
  employerContributionsPaise: number;
  /** The site's own rate (T-2074, D-2231), replacing the contract price for these people; absent or null = the contract's. */
  rate?: SiteRate | null;
}

/** A site billed at its own rate on an invoice, as the basis records it (T-2074, D-2231). */
export interface AppliedSiteRate {
  site: string;
  ratePaise: number | null;
  rateBasisPoints: number | null;
}

/** An approved overtime, incentive or reimbursement to bill, with the treatment it was recorded under (D-387, D-388). */
export interface StaffingExtraInput {
  id: string;
  kind: StaffingExtraKind;
  description: string;
  employeeName: string | null;
  costPaise: number;
  treatment: StaffingExtraTreatment;
  markupBasisPoints: number | null;
  /** Billed at cost as a pure agent: outside GST value (D-1135). */
  pureAgent: boolean;
}

/**
 * One site's invoice of a split month (T-910, D-406): what the other sites' live invoices of the month already billed,
 * and whether this invoice is the one that completes the month. Only that invoice bills the client's minimum, on the
 * month's whole head count and fee, less what the others billed of it.
 */
export interface SiteSplit {
  otherHeadcount: number;
  otherFeePaise: number;
  billedCommitmentPaise: number;
  billedTopUpPaise: number;
  settles: boolean;
}

/**
 * A quarterly commitment due at this invoice (T-1150, D-1133): the commitment, the service fee (with commitment and top-up)
 * the quarter's other live invoices billed, and a true-up already billed on another invoice of this month.
 */
export interface QuarterCommitment {
  commitmentPaise: number;
  billedFeePaise: number;
  alreadyTrueUpPaise: number;
}

export interface StaffingAdjustment {
  description: string;
  amountPaise: number;
  /** The credit or debit note this line carries (T-1073, D-1160); absent on a typed-in adjustment. */
  noteId?: string;
}

/**
 * The taxable amount a note puts on the next staffing invoice (T-1073, D-1160). A debit note carries its taxable value. A
 * credit note carries only its excess (D-981): the rest already settled on its own invoice, so carrying it again would
 * change that invoice's balance twice. The excess is gross, so it is scaled back to taxable value by the note's own GST
 * share, then taxed again with the rest of this invoice. Credits are negative; never zero.
 */
export function carriedNoteAmount(note: {
  kind: 'CREDIT' | 'DEBIT';
  subtotalPaise: number;
  totalPaise: number;
  excessPaise: number;
}): number {
  if (note.kind === 'DEBIT') return note.subtotalPaise;
  // A note with no total has no GST share to scale by: it carries the minimum, never NaN.
  const taxable =
    note.totalPaise > 0
      ? Math.round((note.excessPaise * note.subtotalPaise) / note.totalPaise)
      : 0;
  return -Math.max(1, taxable);
}

/** A line as the invoice will store it: `title` and `description` are the two print lines. */
export interface StaffingLine {
  lineKind: InvoiceLineKind;
  title: string;
  description: string;
  site: string | null;
  headcount: number | null;
  amountPaise: number;
  /** STAFFING_EXTRA only: the cost and the markup (basis points, 0 at cost) that made `amountPaise`. */
  costPaise?: number;
  markupBasisPoints?: number;
  /** STAFFING_EXTRA only: a pure-agent reimbursement, outside GST value (D-1135). */
  pureAgent?: boolean;
  /** ADJUSTMENT only: the note this line carries (T-1073). */
  noteId?: string;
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
  /** The extras billed: their cost and the markup on it, both 0 when none (D-388). */
  extrasCostPaise: number;
  extrasMarkupPaise: number;
  /** What the head count commitment added (PER_HEAD) and what the monthly minimum topped up, both 0 when none applied. */
  commitmentPaise: number;
  minimumTopUpPaise: number;
  /** The quarterly shortfall billed on this invoice (0 when none). */
  quarterTrueUpPaise: number;
  /** The minimum figures that applied to the month (after any exception); null when the terms take none. */
  minimum: MinimumResult | null;
  /** A site's invoice that is not the last of its month: the minimum waits for the invoice that completes it (D-406). */
  minimumDeferred: boolean;
  /**
   * A site invoice that completes a month whose minimum earlier invoices already billed (a site turned billable late,
   * T-1273): what they billed of the minimum beyond what the larger month owes. The minimum never goes down on this
   * invoice (D-406); the amount is only reported so the warning can name it. 0 otherwise.
   */
  minimumOverbilledPaise: number;
  subtotalPaise: number;
  /** The part of `subtotalPaise` outside GST value: the pure-agent reimbursements (D-1135). */
  exemptPaise: number;
  /** The sites priced at their own rate instead of the contract's (T-2074); empty when none. */
  siteRates: AppliedSiteRate[];
}

/** 1250 basis points → "12.5%", 500 → "5%". */
export function percentText(basisPoints: number): string {
  return `${Number((basisPoints / 100).toFixed(2))}%`;
}

/** The PDF prints Latin-1 only, so the rupee sign is spelled out on a line. */
const inr = (paise: number) => formatRupees(paise).replace('₹', 'INR ');

const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;

function extraDescription(
  e: StaffingExtraInput,
  label: string,
  markupPaise: number,
): string {
  const who = e.employeeName ? `, ${e.employeeName}` : '';
  const how =
    e.treatment === 'MARKUP' && e.markupBasisPoints !== null
      ? `cost ${inr(e.costPaise)} plus ${percentText(e.markupBasisPoints)} markup ${inr(markupPaise)}`
      : e.pureAgent
        ? 'at cost, as a pure agent, no GST'
        : 'at cost';
  return `${label}: ${e.description}${who}, ${how}`;
}

function feeDescription(
  terms: CommercialTerms,
  month: string,
  headcount: number,
  parts: StaffingFeePart[] = [],
): string {
  const text = feeText(terms, month, headcount);
  const later = parts.slice(1).map((p) => sentenceDay(p.from));
  return later.length === 0
    ? text
    : `${text}; rate changed from ${later.join(', ')}, priced by days`;
}

function feeText(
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
  minimum: BillingMinimum = NO_BILLING_MINIMUM,
  extras: StaffingExtraInput[] = [],
  split: SiteSplit | null = null,
  quarter: QuarterCommitment | null = null,
  rateParts: StaffingFeePart[] = [],
  supplementary = false,
): StaffingPlan | null {
  if (!isStaffingFeeModel(terms.model)) return null;
  // A revision that changes the fee model inside the month cannot be priced as one (T-1017).
  if (rateParts.some((p) => p.terms.model !== terms.model)) return null;
  // A revision that starts inside the month splits it: each stretch is priced on its own terms (T-1017, D-1141).
  const monthDays = daysBetween(`${month}-01`, monthEndOf(`${month}-01`)) + 1;
  const parts: StaffingFeePart[] =
    rateParts.length > 1
      ? rateParts
      : [{ terms, days: monthDays, from: `${month}-01` }];
  const priceOf = (
    headcount: number,
    costs: { grossPaise: number; employerContributionsPaise: number },
    rate: SiteRate | null = null,
  ) =>
    staffingFeeParts(
      // A site's own rate replaces the contract price in every stretch of the month (T-2074, D-2231).
      rate
        ? parts.map((p) => ({ ...p, terms: siteTerms(p.terms, rate) }))
        : parts,
      monthDays,
      headcount,
      costs,
    );
  const siteRates: AppliedSiteRate[] = [];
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
  // A supplementary invoice (T-1203) carries only extras: no groups, so no fee, and no retainer line.
  if (terms.model === 'RETAINER' && !supplementary) {
    const quote = priceOf(totals.headcount, totals);
    if (!quote) return null;
    serviceFeePaise = quote.feePaise;
    if (quote.feePaise > 0) {
      lines.push({
        lineKind: 'STAFFING_FEE',
        title: 'Staffing services',
        description: feeDescription(terms, month, totals.headcount, parts),
        site: null,
        headcount: totals.headcount,
        amountPaise: quote.feePaise,
      });
    }
  } else {
    for (const g of groups) {
      const rate = g.rate ?? null;
      const own = siteTerms(terms, rate) !== terms;
      const quote = priceOf(g.headcount, g, own ? rate : null);
      if (!quote) return null;
      if (own && rate) {
        siteRates.push({
          site: g.site,
          ratePaise: rate.ratePaise,
          rateBasisPoints: rate.rateBasisPoints,
        });
      }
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
          description: own
            ? `${feeText(siteTerms(terms, rate), month, g.headcount)}, site rate`
            : feeDescription(terms, month, g.headcount, parts),
          site: g.site,
          headcount: g.headcount,
          amountPaise: quote.feePaise,
        });
      }
    }
  }
  // The minimums are the client's, applied once over every site (D-372): the head count commitment first, then the monthly
  // minimum on the fee with it. The pass-through of COST_PLUS is never part of what the minimum compares.
  // On a site's invoice of a split month (D-406) the minimum is read over the month: this site and the others' billed
  // figures, once, on the invoice that completes the month, less what an earlier invoice of the month already billed of it.
  const whole = applyBillingMinimum(
    terms,
    minimum,
    totals.headcount + (split?.otherHeadcount ?? 0),
    serviceFeePaise + (split?.otherFeePaise ?? 0),
  );
  if (!whole) return null;
  // Nothing waits when the client has no minimum that applies to its fee model.
  const deferred =
    split !== null &&
    !split.settles &&
    (whole.minMonthlyPaise !== null || whole.minHeadcount !== null);
  const applied = deferred
    ? {
        ...whole,
        commitmentHeads: 0,
        commitmentPaise: 0,
        topUpPaise: 0,
      }
    : {
        ...whole,
        commitmentPaise: Math.max(
          0,
          whole.commitmentPaise - (split?.billedCommitmentPaise ?? 0),
        ),
        topUpPaise: Math.max(
          0,
          whole.topUpPaise - (split?.billedTopUpPaise ?? 0),
        ),
      };
  if (applied.commitmentPaise > 0) {
    lines.push({
      lineKind: 'STAFFING_MINIMUM',
      title: 'Committed head count',
      description: `${label}: ${people(applied.commitmentHeads)} short of the committed ${applied.minHeadcount ?? 0}, at ${inr(terms.feePaise ?? 0)} each`,
      site: null,
      headcount: applied.commitmentHeads,
      amountPaise: applied.commitmentPaise,
    });
  }
  if (applied.topUpPaise > 0) {
    lines.push({
      lineKind: 'STAFFING_MINIMUM',
      title: 'Minimum monthly charge',
      description: `${label}: top-up to the minimum of ${inr(applied.minMonthlyPaise ?? 0)}${applied.retainerPaise > 0 ? `, less the retainer of ${inr(applied.retainerPaise)}` : ''}`,
      site: null,
      headcount: null,
      amountPaise: applied.topUpPaise,
    });
  }
  // The quarterly commitment is trued up once, on the invoice that completes the quarter's last month (a site's invoice
  // of a split month waits for the one that completes it).
  const trueUpPaise =
    quarter !== null && !(split !== null && !split.settles)
      ? quarterTrueUpPaise(
          quarter.commitmentPaise,
          quarter.billedFeePaise +
            serviceFeePaise +
            applied.commitmentPaise +
            applied.topUpPaise,
          quarter.alreadyTrueUpPaise,
        )
      : 0;
  if (trueUpPaise > 0 && quarter !== null) {
    lines.push({
      lineKind: 'STAFFING_MINIMUM',
      title: 'Quarterly minimum true-up',
      description: `${label}: shortfall of the quarter against the committed ${inr(quarter.commitmentPaise)}, billed once at the quarter end`,
      site: null,
      headcount: null,
      amountPaise: trueUpPaise,
    });
  }
  // Overtime, incentives and reimbursements follow the minimum: they are never part of the service fee it compares (D-388).
  let extrasCostPaise = 0;
  let extrasMarkupPaise = 0;
  let exemptPaise = 0;
  for (const e of extras) {
    const markupPaise = staffingExtraMarkup(e.costPaise, e);
    extrasCostPaise += e.costPaise;
    extrasMarkupPaise += markupPaise;
    lines.push({
      lineKind: 'STAFFING_EXTRA',
      title: STAFFING_EXTRA_KIND_LABEL[e.kind],
      description: extraDescription(e, label, markupPaise),
      site: null,
      headcount: null,
      amountPaise: e.costPaise + markupPaise,
      costPaise: e.costPaise,
      markupBasisPoints: e.markupBasisPoints ?? 0,
      pureAgent: e.pureAgent,
    });
    if (e.pureAgent) exemptPaise += e.costPaise;
  }
  let adjustmentsPaise = 0;
  for (const a of adjustments) {
    adjustmentsPaise += a.amountPaise;
    lines.push({
      lineKind: 'ADJUSTMENT',
      title: a.noteId ? 'Note carried' : 'Adjustment',
      description: a.description,
      site: null,
      headcount: null,
      amountPaise: a.amountPaise,
      ...(a.noteId ? { noteId: a.noteId } : {}),
    });
  }
  const subtotalPaise =
    serviceFeePaise +
    applied.commitmentPaise +
    applied.topUpPaise +
    trueUpPaise +
    passThroughPaise +
    extrasCostPaise +
    extrasMarkupPaise +
    adjustmentsPaise;
  if (!Number.isSafeInteger(subtotalPaise)) return null;
  return {
    lines,
    ...totals,
    basePaise,
    serviceFeePaise,
    passThroughPaise,
    adjustmentsPaise,
    extrasCostPaise,
    extrasMarkupPaise,
    commitmentPaise: applied.commitmentPaise,
    minimumTopUpPaise: applied.topUpPaise,
    quarterTrueUpPaise: trueUpPaise,
    minimum:
      deferred ||
      (applied.minHeadcount === null && applied.minMonthlyPaise === null)
        ? null
        : applied,
    minimumDeferred: deferred,
    minimumOverbilledPaise:
      split !== null && !deferred
        ? Math.max(
            0,
            split.billedCommitmentPaise +
              split.billedTopUpPaise -
              whole.commitmentPaise -
              whole.topUpPaise,
          )
        : 0,
    subtotalPaise,
    exemptPaise,
    siteRates,
  };
}
