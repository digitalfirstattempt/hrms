import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  ACCOUNTING_EXPORT_MAX_DAYS,
  ACCOUNTING_EXPORT_MAX_ROWS,
  AGREEMENT_SERVICE_TYPES,
  INVOICE_KIND_SERVICE_TYPE,
  CLIENT_NOT_APPROVED_MESSAGE,
  INVOICE_NOT_ELIGIBLE,
  MAX_INVOICE_PAISE,
  REPLACEMENT_ALREADY_BILLED,
  accountingExportFileName,
  canOverrideEligibility,
  placeOfSupplyOf,
  siteKeyOf,
  taxRateFor,
  taxStatementOf,
  type CommercialTerms,
} from '@fa/shared';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  billableJoiningScope,
  billableSubmissionScope,
  invoiceClientScope,
  invoiceScope,
  paymentScope,
} from '../common/data-scope.js';
import {
  addDays,
  daysBetween,
  fromDbDate,
  indiaDay,
  sentenceDay,
  toDbDate,
} from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import { isUniqueViolationOn } from '../common/prisma-errors.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { Prisma, type InvoiceKind } from '../generated/prisma/client.js';
import { FeeRevisionsService } from '../clients/fee-revisions.service.js';
import { UNPAID_DEBIT_NOTE } from '../invoice-notes/unpaid-debit-note.js';
import { priceRevenuePayouts } from '../vendor-payouts/payout-sync.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { requirementFee } from './selection-fee.js';
import {
  disputeBase,
  disputesRecordedBetween,
} from '../billing-disputes/dispute-totals.js';
import type {
  BillableJoiningPage,
  BillableJoiningResponse,
} from './dto/billable-joining.response.js';
import type {
  BillingDuePage,
  BillingDueResponse,
} from './dto/billing-due.response.js';
import type { CheckEligibilityDto } from './dto/check-eligibility.dto.js';
import type { CreateInvoiceDto } from './dto/create-invoice.dto.js';
import type { InvoiceEligibilityResponse } from './dto/invoice-eligibility.response.js';
import type {
  InvoiceOverriddenFailure,
  InvoicePage,
  InvoiceResponse,
  InvoiceSummary,
} from './dto/invoice.response.js';
import type { ListBillableJoiningsQuery } from './dto/list-billable-joinings.query.js';
import type { ListBillingDueQuery } from './dto/list-billing-due.query.js';
import type { ListInvoicesQuery } from './dto/list-invoices.query.js';
import type { ListReceivablesAgingQuery } from './dto/list-receivables-aging.query.js';
import type { ReceivablesAgingPage } from './dto/receivables-aging.response.js';
import { financialYearOf, invoiceNumber } from './invoice-number.js';
import {
  type EligibilityFailure,
  evaluateEligibility,
} from './invoice-eligibility.js';
import {
  type BillableRef,
  billablePage,
  billableSelectionTotal,
  DROPPED_BILLABLE_JOINING,
} from './billable-page.js';
import { billingDueIds, billingDuePage } from './billing-due-page.js';
import {
  creditDaysFor,
  expectedAmount,
  expectedInvoice,
  type FeeInput,
  JOINING_FEE_SELECT,
  joiningFeeInput,
  missingFeeInputMessage,
  REQUIREMENT_FEE_SELECT,
} from './expected-invoice.js';
import { overrideApproved } from './rate-snapshot.js';
import { heldFeeReason } from '../requirements/requirement-commercial.js';
import {
  findReplacementBilling,
  type ReplacementBilling,
} from './replacement-billing.js';
import {
  findOpenReplacementCases,
  type OpenReplacementCase,
} from './open-replacement-case.js';
import { receivablesAgingPage } from './receivables-aging.js';
import type { AccountingExportQuery } from './dto/accounting-export.query.js';
import { accountingCsv } from './accounting-export.js';
import { daysToMaturity, maturesOn, maturityStatus } from './maturity.js';
import {
  owingWhere,
  standingWhere,
  totalsArgs,
  totalsOf,
} from './invoice-totals.js';
import {
  defaultDueDate,
  gstRateFromSetting,
  gstSplit,
  gstinStateCode,
  isInterState,
  outstandingOf,
  standingOf,
} from './gst.js';
import {
  COMPANY_STATUTORY_SELECT,
  STATUTORY_SELECT,
  statutoryDetails,
  toStatutory,
} from './statutory.js';
import { toStaffingBasis } from './staffing-basis.js';
import type { ServiceTypeReportQuery } from './dto/service-type-report.query.js';
import type { ServiceTypeReport } from './dto/service-type-report.response.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

const NOT_FOUND = 'This invoice was not found.';

/** `INV-0001`, `inv 12`, `0001` or `12` → the internal code number; anything else → `null`. */
function codeFromSearch(q: string): number | null {
  const match = /^(?:INV[-\s]?)?(\d{1,9})$/i.exec(q);
  return match?.[1] ? Number(match[1]) : null;
}

const SUMMARY_SELECT = {
  id: true,
  code: true,
  number: true,
  clientId: true,
  clientName: true,
  invoiceDate: true,
  dueDate: true,
  subtotalPaise: true,
  exemptPaise: true,
  cgstPaise: true,
  sgstPaise: true,
  igstPaise: true,
  totalPaise: true,
  settledPaise: true,
  status: true,
  kind: true,
  billingMonth: true,
  supplementary: true,
  site: true,
  costCentre: true,
  taxTreatment: true,
  createdAt: true,
  _count: { select: { lines: true } },
  lines: {
    take: 1,
    orderBy: [
      { joiningDate: 'asc' },
      { selectedOn: 'asc' },
      { candidateName: 'asc' },
      { id: 'asc' },
    ],
    select: { candidateName: true, requirementTitle: true },
  },
} satisfies Prisma.InvoiceSelect;

type SummaryRow = Prisma.InvoiceGetPayload<{ select: typeof SUMMARY_SELECT }>;

/** At most `MAX_INVOICE_LINES` lines (checked when the invoice is raised). */
const DETAIL_SELECT = {
  ...SUMMARY_SELECT,
  clientGstin: true,
  companyGstin: true,
  interState: true,
  gstRatePercent: true,
  notes: true,
  ...STATUTORY_SELECT,
  createdBy: { select: PERSON_SELECT },
  lines: {
    // Staffing lines (T-901): by site, the cost then the fee, adjustments last; placement lines have no site.
    orderBy: [
      { joiningDate: 'asc' },
      { selectedOn: 'asc' },
      { site: { sort: 'asc', nulls: 'last' } },
      { lineKind: 'asc' },
      { candidateName: 'asc' },
      { id: 'asc' },
    ],
    select: {
      id: true,
      joiningId: true,
      submissionId: true,
      candidateName: true,
      requirementTitle: true,
      joiningDate: true,
      selectedOn: true,
      feePaise: true,
      lineKind: true,
      site: true,
      headcount: true,
      costPaise: true,
      markupBasisPoints: true,
      pureAgent: true,
      sacCode: true,
      replacesBilledLine: {
        select: { candidateName: true, invoice: { select: { number: true } } },
      },
    },
  },
  feeRevisionId: true,
  staffingBasis: true,
  voided: {
    select: {
      reason: true,
      createdAt: true,
      voidedBy: { select: PERSON_SELECT },
    },
  },
  eligibilityOverride: {
    select: {
      reason: true,
      failures: true,
      createdAt: true,
      overriddenBy: { select: PERSON_SELECT },
    },
  },
} satisfies Prisma.InvoiceSelect;

type DetailRow = Prisma.InvoiceGetPayload<{ select: typeof DETAIL_SELECT }>;

/** Cash received and TDS withheld over an invoice's live payments, and the unpaid debit notes on it (D-972). */
export type PaymentTotals = {
  receivedPaise: number;
  tdsPaise: number;
  debitOwedPaise: number;
};

function toSummary(row: SummaryRow, today: string): InvoiceSummary {
  const invoiceDate = fromDbDate(row.invoiceDate) as string;
  const dueDate = fromDbDate(row.dueDate) as string;
  return {
    id: row.id,
    code: row.code,
    number: row.number,
    client: { id: row.clientId, name: row.clientName },
    invoiceDate,
    dueDate,
    subtotalPaise: row.subtotalPaise,
    exemptPaise: row.exemptPaise,
    cgstPaise: row.cgstPaise,
    sgstPaise: row.sgstPaise,
    igstPaise: row.igstPaise,
    totalPaise: row.totalPaise,
    settledPaise: row.settledPaise,
    outstandingPaise: outstandingOf(row),
    status: row.status,
    kind: row.kind,
    billingMonth: fromDbDate(row.billingMonth),
    supplementary: row.supplementary,
    site: row.site,
    costCentre: row.costCentre,
    taxTreatment: row.taxTreatment,
    taxStatement: taxStatementOf(row.taxTreatment),
    standing: standingOf({ ...row, dueDate }, today),
    lineCount: row._count.lines,
    firstLine: row.lines[0] ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

function toResponse(
  row: DetailRow,
  today: string,
  totals: PaymentTotals,
): InvoiceResponse {
  return {
    ...toSummary(row, today),
    ...totals,
    debitOwedPaise: row.status === 'ISSUED' ? totals.debitOwedPaise : 0,
    clientGstin: row.clientGstin,
    companyGstin: row.companyGstin,
    interState: row.interState,
    gstRatePercent: row.gstRatePercent,
    notes: row.notes,
    feeRevisionId: row.feeRevisionId,
    staffingBasis: toStaffingBasis(row.staffingBasis),
    statutory: toStatutory(row),
    createdBy: row.createdBy,
    lines: row.lines.map(({ replacesBilledLine, ...line }) => ({
      ...line,
      joiningDate: fromDbDate(line.joiningDate),
      selectedOn: fromDbDate(line.selectedOn),
      replacementBilling: replacesBilledLine
        ? {
            originalCandidateName: replacesBilledLine.candidateName,
            invoiceNumber: replacesBilledLine.invoice.number,
          }
        : null,
    })),
    voided: row.voided
      ? {
          reason: row.voided.reason,
          voidedBy: row.voided.voidedBy,
          voidedAt: row.voided.createdAt.toISOString(),
        }
      : null,
    eligibilityOverride: row.eligibilityOverride
      ? {
          reason: row.eligibilityOverride.reason,
          overriddenBy: row.eligibilityOverride.overriddenBy,
          overriddenAt: row.eligibilityOverride.createdAt.toISOString(),
          failures: storedFailures(row.eligibilityOverride.failures),
        }
      : null,
  };
}

/** The overridden failures as stored (`[{ code, message }]`), read back with their shape checked. */
function storedFailures(value: Prisma.JsonValue): InvoiceOverriddenFailure[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      return [];
    }
    const { code, message } = entry;
    return typeof code === 'string' && typeof message === 'string'
      ? [{ code, message }]
      : [];
  });
}

/** The job and the client with what billing needs, on a joining and on a selected submission. */
const BILLING_REQUIREMENT_SELECT = {
  id: true,
  title: true,
  ...REQUIREMENT_FEE_SELECT,
  clientId: true,
  client: {
    select: {
      id: true,
      name: true,
      gstin: true,
      status: true,
      feeModel: true,
      feePaise: true,
      serviceType: true,
      sourcingFeePaise: true,
      sourcingFeeBasisPoints: true,
      sourcingFeeCtcBasis: true,
      feeCtcBasis: true,
      billingDays: true,
      creditDays: true,
    },
  },
} satisfies Prisma.RequirementSelect;

/** The invoice a joining or submission is on, if any (at most one live line: partial unique index). */
const LIVE_LINE_SELECT = {
  where: { archivedAt: null },
  select: { invoice: { select: { number: true } } },
} as const;

/** What billing a joining needs, with the client and job it was placed for. */
const JOINING_SELECT = {
  id: true,
  submissionId: true,
  joiningDate: true,
  billingDays: true,
  ...JOINING_FEE_SELECT,
  submission: {
    select: {
      stage: true,
      archivedAt: true,
      candidate: { select: { id: true, name: true } },
      requirement: { select: BILLING_REQUIREMENT_SELECT },
      // A candidate already billed per selection (D-052) is not billed again on joining.
      invoiceLines: LIVE_LINE_SELECT,
    },
  },
  invoiceLines: LIVE_LINE_SELECT,
} satisfies Prisma.JoiningSelect;

type JoiningRow = Prisma.JoiningGetPayload<{ select: typeof JOINING_SELECT }>;

/**
 * What billing a selected candidate needs (D-052): the submission with its latest move to
 * Selected from the stage log, and the live lines that would make it billed already, on its own
 * or on its joining.
 */
const SELECTION_SELECT = {
  id: true,
  stage: true,
  archivedAt: true,
  candidate: { select: { id: true, name: true } },
  requirement: { select: BILLING_REQUIREMENT_SELECT },
  stageChanges: {
    where: { toStage: 'SELECTED' },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 1,
    select: { createdAt: true },
  },
  invoiceLines: LIVE_LINE_SELECT,
  joining: { select: { id: true, invoiceLines: LIVE_LINE_SELECT } },
} satisfies Prisma.SubmissionSelect;

type SelectionRow = Prisma.SubmissionGetPayload<{
  select: typeof SELECTION_SELECT;
}>;

type BillingRequirement = JoiningRow['submission']['requirement'];

/**
 * The payment terms of a per-selection line's JD (T-2151, D-2451): its own while its override is approved, else null.
 */
function selectionPaymentTerms(requirement: BillingRequirement): number | null {
  return overrideApproved(requirement) ? requirement.paymentTermsDays : null;
}

/**
 * The days a raised invoice with no due date is due after (T-2151, D-2451): the JDs' payment terms when every line
 * names the same, else the client's credit days (null: the caller falls back to the default due days).
 */
export function invoicePaymentTerms(
  lineTerms: (number | null)[],
  clientCreditDays: number | null,
): number | null {
  const first = lineTerms[0];
  if (
    first !== undefined &&
    first !== null &&
    lineTerms.every((days) => days === first)
  ) {
    return first;
  }
  return clientCreditDays;
}

/** The fee a joining is billed at: the requirement's own, else the client's (D-038). */
export function feeFor(row: JoiningRow): number | null {
  return requirementFee(row.submission.requirement);
}

/** The India day a submission was last moved to Selected, or null when it never was (D-052). */
export function selectedOn(row: SelectionRow): string | null {
  const change = row.stageChanges[0];
  return change ? indiaDay(change.createdAt) : null;
}

/** The day a selection becomes billable: the selection day plus the client's billing days (none = 0). */
export function selectionBillableFrom(
  row: SelectionRow,
  selected: string,
): string {
  return addDays(selected, row.requirement.client.billingDays ?? 0);
}

/** The day a joining becomes billable: its maturity day, the joining date plus the joining's billing days (T-802). */
export function billableFrom(row: JoiningRow): string {
  return maturesOn(row.joiningDate, row.billingDays);
}

/** Why a candidate cannot be invoiced for lack of a fee or the client's GSTIN, or null. */
function blockedReason(
  requirement: BillingRequirement,
  fee: number | null,
  missing: FeeInput | null,
  snapshotted: boolean,
): string | null {
  const { client } = requirement;
  if (fee === null && missing !== null) return missingFeeInputMessage(missing);
  if (fee === null) {
    // A fee the job names but may not bill yet (T-2508) is not "no fee agreed".
    return (
      heldFeeReason(requirement, snapshotted) ??
      'No fee is agreed. Set one on the requirement or the client.'
    );
  }
  if (fee <= 0) return 'The agreed fee is zero.';
  if (!client.gstin) return `Add ${client.name}'s GSTIN on the client.`;
  return null;
}

/** The fields both kinds of billable item share. */
function billableCommon(
  candidate: { id: string; name: string },
  requirement: BillingRequirement,
  fee: number | null = requirementFee(requirement),
  missing: FeeInput | null = null,
  /** The commercial was copied at Joined (`rateSnapshotAt`), so a later approval does not reprice it (D-2453). */
  snapshotted = false,
) {
  return {
    candidate,
    requirement: { id: requirement.id, title: requirement.title },
    client: {
      id: requirement.client.id,
      name: requirement.client.name,
      billingDays: requirement.client.billingDays,
      creditDays: requirement.client.creditDays,
    },
    feePaise: fee,
    blockedReason: blockedReason(requirement, fee, missing, snapshotted),
  };
}

/** The mark of a billable item that replaces a placement already billed (T-2506), or null. */
function replacementMark(billing: ReplacementBilling | undefined) {
  if (!billing) return null;
  const { originalCandidateName, invoiceNumber: number } = billing;
  return { originalCandidateName, invoiceNumber: number };
}

function toBillable(
  row: JoiningRow,
  terms: ClientTerms,
  replaces: ReplacementBilling | undefined,
  openCase: OpenReplacementCase | undefined,
): BillableJoiningResponse {
  const price = joiningPrice(row, terms);
  const { candidate, requirement } = row.submission;
  return {
    feeModel: 'PER_JOINING',
    submissionId: row.submissionId,
    joiningId: row.id,
    joiningDate: fromDbDate(row.joiningDate),
    selectedOn: null,
    billableFrom: billableFrom(row),
    ...billableCommon(
      candidate,
      requirement,
      price.amountPaise,
      price.missing,
      row.rateSnapshotAt !== null,
    ),
    replacementBilling: replacementMark(replaces),
    openReplacementCase: openCase ?? null,
  };
}

/**
 * The expected invoice of a joining (T-1736, D-1737): the commercial copied at Joined when there is one (T-1798, D-1745),
 * else the live approved JD. The billing-due list and the raise both read it, so they cannot differ (T-1796).
 */
function expectedFor(
  row: JoiningRow,
  terms: ClientTerms,
  today: string,
  defaultDueDays: number,
): ReturnType<typeof expectedInvoice> {
  const { requirement } = row.submission;
  const input = joiningFeeInput(row, terms);
  return expectedInvoice({
    ...input,
    joiningDate: fromDbDate(row.joiningDate) as string,
    maturesOn: maturesOn(row.joiningDate, row.billingDays),
    creditDays: creditDaysFor(
      input.paymentTermsDays,
      requirement.client.creditDays,
      defaultDueDays,
    ),
    today,
  });
}

/** The client's commercial terms in force on the day (`FeeRevisionsService.applyInForce`); null = none (T-1797). */
type ClientTerms = CommercialTerms | null;

/**
 * The price of a joining (`expectedAmount`): the amount the billable list, billing due and the raise all use, and the
 * joining value it waits for when there is none.
 */
function joiningPrice(row: JoiningRow, terms: ClientTerms) {
  return expectedAmount(joiningFeeInput(row, terms));
}

/** The fee a joining is billed at: the expected invoice amount (`expectedAmount`, T-1796, T-1797). */
export function joiningFee(row: JoiningRow, terms: ClientTerms): number | null {
  return joiningPrice(row, terms).amountPaise;
}

function toBillingDue(
  row: JoiningRow,
  terms: ClientTerms,
  today: string,
  defaultDueDays: number,
): BillingDueResponse {
  const { candidate, requirement } = row.submission;
  const matures = maturesOn(row.joiningDate, row.billingDays);
  const price = joiningPrice(row, terms);
  return {
    expected: expectedFor(row, terms, today, defaultDueDays),
    joiningId: row.id,
    submissionId: row.submissionId,
    joiningDate: fromDbDate(row.joiningDate) as string,
    billingDays: row.billingDays,
    maturesOn: matures,
    status: maturityStatus(matures, today),
    daysToMaturity: daysToMaturity(matures, today),
    ...billableCommon(
      candidate,
      requirement,
      price.amountPaise,
      price.missing,
      row.rateSnapshotAt !== null,
    ),
  };
}

/** A listed selection has a stage-log row (the list needs one), so `selected` is never the fallback. */
function toBillableSelection(
  row: SelectionRow,
  today: string,
  replaces: ReplacementBilling | undefined,
  openCase: OpenReplacementCase | undefined,
): BillableJoiningResponse {
  const selected = selectedOn(row) ?? today;
  return {
    feeModel: 'PER_SELECTION',
    submissionId: row.id,
    joiningId: null,
    joiningDate: null,
    selectedOn: selected,
    billableFrom: selectionBillableFrom(row, selected),
    ...billableCommon(row.candidate, row.requirement),
    replacementBilling: replacementMark(replaces),
    openReplacementCase: openCase ?? null,
  };
}

/** One line of an invoice about to be written. */
type RaiseLine = {
  joiningId: string | null;
  submissionId: string | null;
  candidateName: string;
  requirementTitle: string;
  joiningDate: Date | null;
  selectedOn: Date | null;
  feePaise: number;
  /** Set only when the raiser confirmed billing a replacement whose original is billed already (T-2506). */
  replacesBilledLineId?: string;
};

/** A candidate's invoice line with the eligibility checks it failed (T-855). */
type Assessed = {
  submissionId: string;
  /** The placement, also on a per-selection line once it has one: what a replacement case hangs on (T-2506). */
  placementId: string | null;
  candidateName: string;
  line: RaiseLine;
  failures: EligibilityFailure[];
  /** The line's JD payment terms (T-2151, D-2451); null = none. */
  paymentTermsDays: number | null;
};

@Injectable()
export class InvoicesService {
  private readonly logger = new Logger(InvoicesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AppSettingsService,
    private readonly revisions: FeeRevisionsService,
  ) {}

  /** Puts the client's fee in force on `today` on the loaded rows: the `clients` column can lag a later-dated revision (D-337). */
  /** Sets each client's fee in force on `today` and answers the terms in force by client id (T-1797). */
  private async applyFees(
    requirements: BillingRequirement[],
    today: string,
  ): Promise<Map<string, CommercialTerms | null>> {
    return this.revisions.applyInForce(
      requirements.map((r) => r.client),
      today,
    );
  }

  /** Cash received and TDS withheld over an invoice's live payments. */
  private async paymentTotals(invoiceId: string): Promise<PaymentTotals> {
    const [sum, debit] = await Promise.all([
      this.prisma.payment.aggregate({
        where: { invoiceId, archivedAt: null },
        _sum: { amountPaise: true, tdsPaise: true },
      }),
      this.prisma.invoiceNote.aggregate({
        where: { invoiceId, ...UNPAID_DEBIT_NOTE },
        _sum: { totalPaise: true },
      }),
    ]);
    return {
      receivedPaise: sum._sum.amountPaise ?? 0,
      tdsPaise: sum._sum.tdsPaise ?? 0,
      debitOwedPaise: debit._sum.totalPaise ?? 0,
    };
  }

  async list(
    caller: Caller,
    query: ListInvoicesQuery,
    now: Date = new Date(),
  ): Promise<InvoicePage> {
    const today = indiaDay(now);
    const filters: Prisma.InvoiceWhereInput[] = [invoiceScope(caller)];
    if (query.clientId) filters.push({ clientId: query.clientId });
    if (query.kind) filters.push({ kind: query.kind });
    if (query.standing) {
      filters.push(
        standingWhere(query.standing, today, this.prisma.invoice.fields),
      );
    }
    if (query.outstanding) {
      filters.push(owingWhere(this.prisma.invoice.fields));
    }
    if (query.from)
      filters.push({ invoiceDate: { gte: toDbDate(query.from) } });
    if (query.to) filters.push({ invoiceDate: { lte: toDbDate(query.to) } });
    if (query.costCentre) {
      filters.push({
        costCentre: { equals: query.costCentre, mode: 'insensitive' },
      });
    }
    if (query.site) {
      // A site invoice carries its site's key; the one invoice for every site is found by the sites on its lines (T-1272, D-630).
      filters.push({
        OR: [
          { siteKey: siteKeyOf(query.site) },
          {
            lines: {
              some: {
                site: { equals: query.site, mode: 'insensitive' },
              },
            },
          },
        ],
      });
    }
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      const code = codeFromSearch(query.q);
      filters.push({
        OR: [
          { clientName: contains },
          { number: contains },
          { site: contains },
          { costCentre: contains },
          {
            lines: {
              some: {
                OR: [
                  { candidateName: contains },
                  { requirementTitle: contains },
                ],
              },
            },
          },
          ...(code === null ? [] : [{ code }]),
        ],
      });
    }
    const where: Prisma.InvoiceWhereInput = { AND: filters };
    const [rows, total, sum] = await this.prisma.$transaction([
      this.prisma.invoice.findMany({
        where,
        select: SUMMARY_SELECT,
        orderBy: [{ invoiceDate: 'desc' }, { code: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.invoice.count({ where }),
      this.prisma.invoice.aggregate(totalsArgs(where)),
    ]);
    return {
      items: rows.map((row) => toSummary(row, today)),
      total,
      page: query.page,
      pageSize: query.pageSize,
      ...totalsOf(sum._sum),
    };
  }

  async findOne(
    caller: Caller,
    id: string,
    now: Date = new Date(),
  ): Promise<InvoiceResponse> {
    const row = await this.prisma.invoice.findFirst({
      where: { AND: [{ id }, invoiceScope(caller)] },
      select: DETAIL_SELECT,
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return toResponse(row, indiaDay(now), await this.paymentTotals(id));
  }

  /**
   * Candidates ready to be invoiced (D-038, D-052), never on a live invoice, and never billed one
   * way after the other (a submission on a live joining or selection line is left out of both).
   * - Per joining: stage Joined, the client billed per joining, joining date plus the client's
   *   billing days not after today (India; no billing days = at once).
   * - Per selection: stage Selected or Joined (a dropped candidate is not billed), the client billed
   *   per selection, and the India day of the latest move to Selected in the stage log plus the
   *   billing days not after today.
   * Both kinds are one list ordered by that day, the joining date or the selection day, oldest
   * first, then by id (T-519, D-070). Prisma cannot order across the two, so `billablePage` finds
   * the page in SQL; the rows are then read with Prisma under `billableJoiningScope` and
   * `billableSubmissionScope`, in the same repeatable-read snapshot. `joiningScope` and
   * `submissionScope` are untouched. A row that replaces a placement already billed is marked, never hidden
   * (`replacementBilling`, T-2506, D-22506), and a joined one that could answer an open replacement case of the client
   * carries a warning (`openReplacementCase`, T-2525).
   */
  async billable(
    caller: Caller,
    query: ListBillableJoiningsQuery,
    now: Date = new Date(),
  ): Promise<BillableJoiningPage> {
    const today = indiaDay(now);
    const { skip, take } = pageArgs(query);
    const page = await this.prisma.$transaction(async (tx) => {
      const { refs, total } = await billablePage(tx, caller, {
        clientId: query.clientId,
        q: query.q,
        skip,
        take,
        today,
      });
      const idsOf = (kind: BillableRef['kind']) =>
        refs.filter((ref) => ref.kind === kind).map((ref) => ref.id);
      const joiningIds = idsOf('JOINING');
      const submissionIds = idsOf('SELECTION');
      const joinings = joiningIds.length
        ? await tx.joining.findMany({
            where: {
              AND: [{ id: { in: joiningIds } }, billableJoiningScope(caller)],
            },
            select: JOINING_SELECT,
          })
        : [];
      const selections = submissionIds.length
        ? await tx.submission.findMany({
            where: {
              AND: [
                { id: { in: submissionIds } },
                billableSubmissionScope(caller),
              ],
            },
            select: SELECTION_SELECT,
          })
        : [];
      const replaced = await findReplacementBilling(tx, [
        ...joinings.map((row) => row.id),
        ...selections.flatMap((row) => (row.joining ? [row.joining.id] : [])),
      ]);
      // Only a joining at Joined can be linked to a case.
      const openCases = await findOpenReplacementCases(tx, [
        ...joinings.flatMap(({ id: joiningId, submission }) =>
          submission.stage === 'JOINED'
            ? [
                {
                  joiningId,
                  candidateId: submission.candidate.id,
                  clientId: submission.requirement.clientId,
                },
              ]
            : [],
        ),
        ...selections.flatMap((row) =>
          row.joining && row.stage === 'JOINED'
            ? [
                {
                  joiningId: row.joining.id,
                  candidateId: row.candidate.id,
                  clientId: row.requirement.clientId,
                },
              ]
            : [],
        ),
      ]);
      return { refs, joinings, selections, total, replaced, openCases };
    }, READ_TRANSACTION);
    const terms = await this.applyFees(
      [
        ...page.joinings.map((r) => r.submission.requirement),
        ...page.selections.map((r) => r.requirement),
      ],
      today,
    );
    const joinings = new Map(page.joinings.map((row) => [row.id, row]));
    const selections = new Map(page.selections.map((row) => [row.id, row]));
    const items = page.refs.flatMap((ref): BillableJoiningResponse[] => {
      if (ref.kind === 'JOINING') {
        const row = joinings.get(ref.id);
        return row
          ? [
              toBillable(
                row,
                terms.get(row.submission.requirement.clientId) ?? null,
                page.replaced.get(row.id),
                page.openCases.get(row.id),
              ),
            ]
          : [];
      }
      const row = selections.get(ref.id);
      return row
        ? [
            toBillableSelection(
              row,
              today,
              row.joining ? page.replaced.get(row.joining.id) : undefined,
              row.joining ? page.openCases.get(row.joining.id) : undefined,
            ),
          ]
        : [];
    });
    return {
      items,
      total: page.total,
      page: query.page,
      pageSize: query.pageSize,
      defaultDueDays: await this.settings.get(
        'invoices.defaultDueDays',
        caller.agencyId,
      ),
      gstRatePercent: Number(
        await this.settings.get('invoices.gstRatePercent', caller.agencyId),
      ),
    };
  }

  /**
   * Placements still to bill, with when each matures (T-802, D-137): joined candidates of clients
   * billed per joining on no live invoice, soonest maturity first. `DUE` ones are the billable
   * list's per-joining rows. `billingDuePage` finds the page in SQL under `invoiceClientSql`, the
   * rows are read with Prisma under `billableJoiningScope`, in one repeatable-read snapshot.
   */
  async billingDue(
    caller: Caller,
    query: ListBillingDueQuery,
    now: Date = new Date(),
  ): Promise<BillingDuePage> {
    const today = indiaDay(now);
    const { skip, take } = pageArgs(query);
    const found = await this.prisma.$transaction(async (tx) => {
      const { ids, total, counts } = await billingDuePage(tx, caller, {
        clientId: query.clientId,
        q: query.q,
        status: query.status,
        skip,
        take,
        today,
      });
      const rows = ids.length
        ? await tx.joining.findMany({
            where: { AND: [{ id: { in: ids } }, billableJoiningScope(caller)] },
            select: JOINING_SELECT,
          })
        : [];
      const filters = { clientId: query.clientId, q: query.q, today };
      const selectionCount = await billableSelectionTotal(tx, caller, filters);
      const dueIds = counts.DUE ? await billingDueIds(tx, caller, filters) : [];
      const due = dueIds?.length
        ? await tx.joining.findMany({
            where: {
              AND: [{ id: { in: dueIds } }, billableJoiningScope(caller)],
            },
            select: JOINING_SELECT,
          })
        : [];
      return {
        ids,
        rows,
        total,
        counts,
        selectionCount,
        due: dueIds && due,
      };
    }, READ_TRANSACTION);
    const terms = await this.applyFees(
      [...found.rows, ...(found.due ?? [])].map(
        (r) => r.submission.requirement,
      ),
      today,
    );
    const blocked = found.due?.filter((row) => {
      const { requirement } = row.submission;
      const price = joiningPrice(row, terms.get(requirement.clientId) ?? null);
      return blockedReason(
        requirement,
        price.amountPaise,
        price.missing,
        row.rateSnapshotAt !== null,
      );
    });
    const defaultDueDays = await this.settings.get(
      'invoices.defaultDueDays',
      caller.agencyId,
    );
    const byId = new Map(found.rows.map((row) => [row.id, row]));
    return {
      items: found.ids.flatMap((id) => {
        const row = byId.get(id);
        return row
          ? [
              toBillingDue(
                row,
                terms.get(row.submission.requirement.clientId) ?? null,
                today,
                defaultDueDays,
              ),
            ]
          : [];
      }),
      total: found.total,
      page: query.page,
      pageSize: query.pageSize,
      dueCount: found.counts.DUE,
      upcomingCount: found.counts.UPCOMING,
      blockedCount: blocked?.length ?? null,
      selectionCount: found.selectionCount,
    };
  }

  /**
   * Issued invoices split by service type (T-1913, D-1913): placement invoices are recruitment, staffing invoices payroll
   * staffing (`INVOICE_KIND_SERVICE_TYPE`). Under `invoiceScope`; void invoices are left out. Two rows, so no page.
   */
  async serviceTypeReport(
    caller: Caller,
    query: ServiceTypeReportQuery,
  ): Promise<ServiceTypeReport> {
    const filters: Prisma.InvoiceWhereInput[] = [
      invoiceScope(caller),
      { status: 'ISSUED' },
    ];
    if (query.clientId) filters.push({ clientId: query.clientId });
    if (query.from)
      filters.push({ invoiceDate: { gte: toDbDate(query.from) } });
    if (query.to) filters.push({ invoiceDate: { lte: toDbDate(query.to) } });
    const groups = await this.prisma.invoice.groupBy({
      by: ['kind'],
      where: { AND: filters },
      _count: { _all: true },
      _sum: { subtotalPaise: true, totalPaise: true },
    });
    const items = AGREEMENT_SERVICE_TYPES.map((serviceType) => {
      const row = groups.find(
        (g) => INVOICE_KIND_SERVICE_TYPE[g.kind] === serviceType,
      );
      return {
        serviceType,
        invoiceCount: row?._count._all ?? 0,
        subtotalPaise: row?._sum.subtotalPaise ?? 0,
        totalPaise: row?._sum.totalPaise ?? 0,
      };
    });
    return { items };
  }

  /**
   * Receivables aging (T-860, D-158): clients' unpaid issued invoices in 0-30, 31-60, 61-90 and 90+
   * day buckets by invoice age, one page of clients plus the bucket totals. `receivablesAgingPage`
   * is SQL under `invoiceClientSql`, the twin of the `invoiceScope` the list uses.
   */
  async receivablesAging(
    caller: Caller,
    query: ListReceivablesAgingQuery,
    now: Date = new Date(),
  ): Promise<ReceivablesAgingPage> {
    const { skip, take } = pageArgs(query);
    const found = await this.prisma.$transaction(
      (tx) =>
        receivablesAgingPage(tx, caller, {
          clientId: query.clientId,
          q: query.q,
          skip,
          take,
          today: indiaDay(now),
        }),
      READ_TRANSACTION,
    );
    return {
      items: found.rows,
      total: found.total,
      page: query.page,
      pageSize: query.pageSize,
      buckets: found.buckets,
      outstandingPaise: found.outstandingPaise,
    };
  }

  /**
   * Accounting export (T-863, D-165): the invoices (SALES) or live payments (RECEIPTS) of a date
   * range as a CSV laid out for Tally or Zoho Books. At most `ACCOUNTING_EXPORT_MAX_DAYS` days and
   * `ACCOUNTING_EXPORT_MAX_ROWS` rows: a bigger range is refused with a sentence, never cut short.
   * Reads under `invoiceScope` / `paymentScope` like the lists.
   */
  async accountingExport(
    caller: Caller,
    query: AccountingExportQuery,
  ): Promise<{ fileName: string; csv: string; rowCount: number }> {
    const { from, to } = query;
    if (to < from) {
      throw new BadRequestException(
        'The to date cannot be before the from date.',
      );
    }
    if (daysBetween(from, to) + 1 > ACCOUNTING_EXPORT_MAX_DAYS) {
      throw new BadRequestException(
        `Choose at most ${ACCOUNTING_EXPORT_MAX_DAYS} days for one export.`,
      );
    }
    const tooMany = () =>
      new BadRequestException(
        `This range has more than ${ACCOUNTING_EXPORT_MAX_ROWS} rows and an export holds at most that many. Choose a shorter range, then export again.`,
      );
    this.logger.log(
      `Accounting export ${query.kind} ${query.target} ${from} to ${to} by ${caller.id}`,
    );
    const range = { gte: toDbDate(from), lte: toDbDate(to) };
    const take = ACCOUNTING_EXPORT_MAX_ROWS + 1;
    const day = (value: Date) => fromDbDate(value) as string;
    let csv: string;
    let rowCount: number;
    if (query.kind === 'SALES') {
      const found = await this.prisma.invoice.findMany({
        where: { AND: [{ invoiceDate: range }, invoiceScope(caller)] },
        select: {
          number: true,
          code: true,
          invoiceDate: true,
          dueDate: true,
          clientName: true,
          clientGstin: true,
          placeOfSupply: true,
          sacCode: true,
          costCentre: true,
          taxTreatment: true,
          subtotalPaise: true,
          exemptPaise: true,
          cgstPaise: true,
          sgstPaise: true,
          igstPaise: true,
          totalPaise: true,
          status: true,
        },
        orderBy: [
          { invoiceDate: 'asc' },
          { financialYear: 'asc' },
          { seq: 'asc' },
        ],
        take,
      });
      if (found.length > ACCOUNTING_EXPORT_MAX_ROWS) throw tooMany();
      rowCount = found.length;
      csv = accountingCsv(
        'SALES',
        query.target,
        found.map(({ status, ...row }) => ({
          ...row,
          invoiceDate: day(row.invoiceDate),
          dueDate: day(row.dueDate),
          void: status === 'VOID',
        })),
      );
    } else if (query.kind === 'RECEIPTS') {
      const found = await this.prisma.payment.findMany({
        where: {
          AND: [
            { receivedOn: range },
            { archivedAt: null },
            paymentScope(caller),
          ],
        },
        select: {
          code: true,
          receivedOn: true,
          reference: true,
          method: true,
          amountPaise: true,
          tdsPaise: true,
          invoice: { select: { number: true, clientName: true } },
        },
        orderBy: [{ receivedOn: 'asc' }, { code: 'asc' }],
        take,
      });
      if (found.length > ACCOUNTING_EXPORT_MAX_ROWS) throw tooMany();
      rowCount = found.length;
      csv = accountingCsv(
        'RECEIPTS',
        query.target,
        found.map(({ invoice, ...row }) => ({
          ...row,
          receivedOn: day(row.receivedOn),
          invoiceNumber: invoice.number,
          clientName: invoice.clientName,
        })),
      );
    } else if (query.kind === 'DISPUTES') {
      // Disputes (T-1170, D-530): the same scope and filter `GET /billing-disputes` totals, so the columns add up to its totals.
      const found = await this.prisma.billingDispute.findMany({
        where: {
          AND: [
            disputeBase(caller, {}),
            disputesRecordedBetween(from, to),
            { status: { not: 'WITHDRAWN' } },
          ],
        },
        select: {
          createdAt: true,
          kind: true,
          reason: true,
          status: true,
          amountPaise: true,
          invoice: { select: { number: true, clientName: true } },
          note: {
            select: {
              number: true,
              kind: true,
              subtotalPaise: true,
              totalPaise: true,
            },
          },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take,
      });
      if (found.length > ACCOUNTING_EXPORT_MAX_ROWS) throw tooMany();
      rowCount = found.length;
      csv = accountingCsv(
        'DISPUTES',
        query.target,
        found.map(({ invoice, createdAt, amountPaise, ...row }) => ({
          ...row,
          recordedOn: indiaDay(createdAt),
          invoiceNumber: invoice.number,
          clientName: invoice.clientName,
          contestedPaise: amountPaise,
        })),
      );
    } else if (query.kind === 'NOTES') {
      // Credit and debit notes (T-9858, D-960): dated by note date, read under the invoice scope like the notes list.
      const found = await this.prisma.invoiceNote.findMany({
        where: {
          AND: [{ noteDate: range }, { invoice: invoiceScope(caller) }],
        },
        select: {
          number: true,
          kind: true,
          noteDate: true,
          subtotalPaise: true,
          exemptPaise: true,
          cgstPaise: true,
          sgstPaise: true,
          igstPaise: true,
          totalPaise: true,
          invoice: { select: { number: true, clientName: true } },
        },
        orderBy: [{ noteDate: 'asc' }, { kind: 'asc' }, { seq: 'asc' }],
        take,
      });
      if (found.length > ACCOUNTING_EXPORT_MAX_ROWS) throw tooMany();
      rowCount = found.length;
      csv = accountingCsv(
        'NOTES',
        query.target,
        found.map(({ invoice, noteDate, ...row }) => ({
          ...row,
          noteDate: day(noteDate),
          invoiceNumber: invoice.number,
          clientName: invoice.clientName,
        })),
      );
    } else {
      const unknown: never = query.kind;
      throw new BadRequestException(`Unknown export kind ${String(unknown)}.`);
    }
    return {
      fileName: accountingExportFileName(query.kind, query.target, from, to),
      csv,
      rowCount,
    };
  }

  /**
   * The lines for joinings (D-038) with each one's eligibility failures (T-855, D-240): not joined,
   * inside its billing period, no agreed fee, client on hold or closed, on a live invoice (or its
   * candidate on a live selection invoice). A joining out of the caller's scope is 404. A drop whose fee is owed
   * (`DROPPED_BILLABLE_JOINING`: outside the replacement period, or inside it at a Full client) counts as joined.
   */
  private async assessJoinings(
    caller: Caller,
    client: { id: string },
    joiningIds: string[],
    today: string,
  ): Promise<Assessed[]> {
    const found = await this.prisma.joining.findMany({
      where: {
        AND: [{ id: { in: joiningIds } }, billableJoiningScope(caller)],
      },
      select: JOINING_SELECT,
    });
    // Only Dropped rows can match, so the extra read runs only when one is asked for.
    const dropped = found
      .filter((row) => row.submission.stage === 'DROPPED')
      .map((row) => row.id);
    const owedDrops = dropped.length
      ? await this.prisma.joining.findMany({
          where: {
            AND: [{ id: { in: dropped } }, DROPPED_BILLABLE_JOINING],
          },
          select: { id: true },
        })
      : [];
    const billableDrop = new Set(owedDrops.map((row) => row.id));
    const terms = await this.applyFees(
      found.map((r) => r.submission.requirement),
      today,
    );
    const byId = new Map(found.map((row) => [row.id, row]));
    const rows = joiningIds.map((id) => {
      const row = byId.get(id);
      if (!row) throw new NotFoundException('A joining was not found.');
      return row;
    });

    return rows.map((row) => {
      const { candidate, requirement, stage, archivedAt } = row.submission;
      const input = joiningFeeInput(
        row,
        terms.get(requirement.clientId) ?? null,
      );
      const price = expectedAmount(input);
      const fee = price.amountPaise;
      const joiningDate = fromDbDate(row.joiningDate);
      const liveLine = row.invoiceLines[0] ?? row.submission.invoiceLines[0];
      return {
        submissionId: row.submissionId,
        placementId: row.id,
        candidateName: candidate.name,
        paymentTermsDays: input.paymentTermsDays,
        failures: evaluateEligibility(
          {
            name: candidate.name,
            sameClient: requirement.clientId === client.id,
            confirmed:
              (stage === 'JOINED' && !archivedAt) || billableDrop.has(row.id),
            kind: 'JOINING',
            joiningDate,
            billableFrom: billableFrom(row),
            feePaise: fee,
            missingFeeInput: price.missing,
            heldFee: heldFeeReason(requirement, row.rateSnapshotAt !== null),
            clientStatus: requirement.client.status,
            invoicedOn: liveLine?.invoice.number ?? null,
          },
          today,
        ),
        line: {
          joiningId: row.id,
          submissionId: null,
          candidateName: candidate.name,
          requirementTitle: requirement.title,
          joiningDate: row.joiningDate,
          selectedOn: null,
          feePaise: fee ?? 0,
        },
      };
    });
  }

  /**
   * The lines for selected candidates (D-052) with their eligibility failures (T-855, D-240): not
   * selected (no move to Selected in the stage log, archived or at another stage), inside the billing
   * period counted from the latest move to Selected, no agreed fee, client on hold or closed, on a
   * live invoice (or its joining on one).
   */
  private async assessSelections(
    caller: Caller,
    client: { id: string },
    submissionIds: string[],
    today: string,
  ): Promise<Assessed[]> {
    const found = await this.prisma.submission.findMany({
      where: {
        AND: [{ id: { in: submissionIds } }, billableSubmissionScope(caller)],
      },
      select: SELECTION_SELECT,
    });
    await this.applyFees(
      found.map((r) => r.requirement),
      today,
    );
    const byId = new Map(found.map((row) => [row.id, row]));
    const rows = submissionIds.map((id) => {
      const row = byId.get(id);
      if (!row) throw new NotFoundException('A candidate was not found.');
      return row;
    });

    return rows.map((row) => {
      const { candidate, requirement } = row;
      const selected = selectedOn(row);
      const fee = requirementFee(requirement);
      const liveLine =
        row.invoiceLines[0] ?? row.joining?.invoiceLines[0] ?? undefined;
      return {
        submissionId: row.id,
        placementId: row.joining?.id ?? null,
        candidateName: candidate.name,
        paymentTermsDays: selectionPaymentTerms(requirement),
        failures: evaluateEligibility(
          {
            name: candidate.name,
            sameClient: requirement.clientId === client.id,
            confirmed:
              selected !== null &&
              !row.archivedAt &&
              (row.stage === 'SELECTED' || row.stage === 'JOINED'),
            kind: 'SELECTION',
            joiningDate: null,
            billableFrom:
              selected === null ? null : selectionBillableFrom(row, selected),
            feePaise: fee,
            heldFee: heldFeeReason(requirement, false),
            clientStatus: requirement.client.status,
            invoicedOn: liveLine?.invoice.number ?? null,
          },
          today,
        ),
        line: {
          joiningId: null,
          submissionId: row.id,
          candidateName: candidate.name,
          requirementTitle: requirement.title,
          joiningDate: null,
          selectedOn: selected === null ? null : toDbDate(selected),
          feePaise: fee ?? 0,
        },
      };
    });
  }

  /**
   * The invoice and due dates of a raise: today and the client's credit days (else the default due days) after it, unless sent.
   * Shared by every kind of invoice (D-348), so the future-date and due-before-invoice rules exist once.
   */
  async datesFor(
    caller: Pick<Caller, 'agencyId'>,
    client: { creditDays: number | null },
    dto: { invoiceDate?: string | null; dueDate?: string | null },
    today: string,
  ): Promise<{ invoiceDate: string; dueDate: string }> {
    const invoiceDate = dto.invoiceDate ?? today;
    if (invoiceDate > today) {
      throw new BadRequestException("The invoice date can't be in the future.");
    }
    const dueDate =
      dto.dueDate ??
      defaultDueDate(
        invoiceDate,
        client.creditDays ??
          (await this.settings.get('invoices.defaultDueDays', caller.agencyId)),
      );
    if (dueDate < invoiceDate) {
      throw new BadRequestException(
        "The due date can't be before the invoice date.",
      );
    }
    return { invoiceDate, dueDate };
  }

  /** The agency's own statutory details, or the 400 that says to set them (every raise needs them). */
  async companyForRaise(caller: Pick<Caller, 'agencyId'>) {
    const company = await this.prisma.companySettings.findFirst({
      where: { agencyId: caller.agencyId },
      select: {
        ...COMPANY_STATUTORY_SELECT,
        // The missing-details message names the agency (T-2508d).
        agency: { select: { name: true } },
      },
    });
    if (!company) {
      throw new BadRequestException(
        "Set your agency's GSTIN and state before raising an invoice. The Owner can do this on the Invoices page.",
      );
    }
    return company;
  }

  /**
   * The client an invoice is for, in the caller's scope and not archived; 404 when it is not (an archived client is
   * never billed, T-2397, D-22397). `approvalStatus` lets a preview refuse an unapproved client early (T-2399).
   */
  async clientForBilling(caller: Caller, clientId: string) {
    const client = await this.prisma.client.findFirst({
      where: {
        AND: [
          { id: clientId },
          invoiceClientScope(caller),
          { archivedAt: null },
        ],
      },
      select: {
        id: true,
        name: true,
        approvalStatus: true,
        gstin: true,
        address: true,
        feeModel: true,
        creditDays: true,
      },
    });
    if (!client) throw new NotFoundException('This client was not found.');
    return client;
  }

  /**
   * Checks the chosen candidates are the kind the client is billed by (D-052), then runs the eligibility
   * checks on each (T-855, D-240). Shared by the eligibility panel and the raise, so they cannot disagree.
   */
  private async assess(
    caller: Caller,
    client: Awaited<ReturnType<InvoicesService['clientForBilling']>>,
    dto: Pick<CheckEligibilityDto, 'joiningIds' | 'submissionIds'>,
    today: string,
  ): Promise<Assessed[]> {
    const joiningIds = dto.joiningIds ?? [];
    const submissionIds = dto.submissionIds ?? [];
    if (client.feeModel === 'PER_JOINING' && submissionIds.length > 0) {
      throw new BadRequestException(
        `${client.name} is billed per joining. Choose their joined candidates.`,
      );
    }
    if (client.feeModel === 'PER_SELECTION' && joiningIds.length > 0) {
      throw new BadRequestException(
        `${client.name} is billed per selection. Choose their selected candidates.`,
      );
    }
    if (joiningIds.length + submissionIds.length === 0) {
      throw new BadRequestException('Choose at least one candidate to bill.');
    }
    return client.feeModel === 'PER_JOINING'
      ? this.assessJoinings(caller, client, joiningIds, today)
      : this.assessSelections(caller, client, submissionIds, today);
  }

  /**
   * What would stop these candidates being billed now, for the invoice form's eligibility panel
   * (T-855, F-122). Reads only; same scope and checks as `raise`.
   */
  async checkEligibility(
    caller: Caller,
    dto: CheckEligibilityDto,
    now: Date = new Date(),
  ): Promise<InvoiceEligibilityResponse> {
    const client = await this.clientForBilling(caller, dto.clientId);
    const assessed = await this.assess(caller, client, dto, indiaDay(now));
    const failures = assessed.flatMap((item) => item.failures);
    const blocked = failures.some((failure) => failure.severity === 'HARD');
    return {
      items: assessed.map(({ submissionId, candidateName, failures: own }) => ({
        submissionId,
        candidateName,
        failures: own,
      })),
      blocked,
      needsOverride: failures.length > 0 && !blocked,
      canOverride: canOverrideEligibility(caller.role),
    };
  }

  /**
   * Lets the invoice through or refuses it (D-241). A hard failure refuses always; a soft one refuses
   * unless the Owner gave a reason. Answers with the failures that were overridden, to be audited.
   * The refusal carries every failure: `message` is the first, `code` is INVOICE_NOT_ELIGIBLE. An
   * already-billed candidate is 409 (the live-line index would say so too), the rest 400.
   */
  private settleEligibility(
    caller: Caller,
    assessed: Assessed[],
    overrideReason: string | null | undefined,
  ): EligibilityFailure[] {
    const failures = assessed.flatMap((item) => item.failures);
    if (failures.length === 0) return [];
    const hard = failures.find((failure) => failure.severity === 'HARD');
    if (!hard && overrideReason) {
      if (!canOverrideEligibility(caller.role)) {
        throw new ForbiddenException(
          'Only the Owner can bill past these checks.',
        );
      }
      return failures;
    }
    const first = hard ?? failures[0];
    const body = {
      message: first?.message,
      code: INVOICE_NOT_ELIGIBLE,
      failures,
    };
    throw first?.code === 'ALREADY_INVOICED'
      ? new ConflictException(body)
      : new BadRequestException(body);
  }

  /**
   * The lines to write, or a 409 (T-2506, D-22506): a candidate who replaces a placement already billed on an invoice in
   * force, and not credited for the replacement, is billed in full only when the raiser confirms it. The confirmed line
   * keeps the original's line id. The refusal's `code` is REPLACEMENT_ALREADY_BILLED and it lists every such candidate.
   */
  private async settleReplacements(
    assessed: Assessed[],
    confirmed: boolean,
  ): Promise<RaiseLine[]> {
    const billed = await findReplacementBilling(
      this.prisma,
      assessed.flatMap((item) => (item.placementId ? [item.placementId] : [])),
    );
    const billedFor = (item: Assessed) =>
      item.placementId === null ? undefined : billed.get(item.placementId);
    const replacements = assessed.flatMap((item) => {
      const mark = replacementMark(billedFor(item));
      return mark
        ? [
            {
              submissionId: item.submissionId,
              candidateName: item.candidateName,
              ...mark,
            },
          ]
        : [];
    });
    const first = replacements[0];
    if (first && !confirmed) {
      const others = replacements.length - 1;
      throw new ConflictException({
        message: `${first.candidateName} is a replacement for ${first.originalCandidateName}, already billed on ${first.invoiceNumber}${
          others > 0 ? ` (and ${others} more like this)` : ''
        }. Confirm to bill the full fee again.`,
        code: REPLACEMENT_ALREADY_BILLED,
        replacements,
      });
    }
    return assessed.map((item) => {
      const original = billedFor(item);
      return original
        ? { ...item.line, replacesBilledLineId: original.lineId }
        : item.line;
    });
  }

  /**
   * Checks an invoice draft's client and candidates the way a raise does (scope, fee model, every id found), without
   * the eligibility verdict: a draft can wait for a period to end, the issue settles it (T-856, D-252).
   */
  async assertDraftable(
    caller: Caller,
    dto: Pick<CheckEligibilityDto, 'clientId' | 'joiningIds' | 'submissionIds'>,
    now: Date = new Date(),
  ): Promise<void> {
    const client = await this.clientForBilling(caller, dto.clientId);
    await this.assess(caller, client, dto, indiaDay(now));
  }

  /**
   * Raises an invoice for the given joinings (client billed per joining, D-038) or selected
   * candidates (client billed per selection, D-052) of one client. Every one must have reached its
   * stage, be past its billing period, be on no live invoice and have an agreed fee. The fee per
   * line is copied now (requirement fee, else client fee), GST is 18% on the subtotal, split
   * CGST + SGST within the client's state and IGST between states (first two digits of the GSTINs).
   * The invoice and its lines are written together; the partial unique indexes on live lines settle
   * a race (409). A replacement whose original is billed already needs `confirmReplacementBilling`
   * (`settleReplacements`, T-2506); this is the only path that writes placement lines.
   *
   * With the Owner setting `invoices.requireApproval` on, only an approved draft raises (T-856, D-253):
   * `fromDraft` is the draft's own step, run inside this transaction after the invoice row exists, so
   * the number is given back if it fails. Without it the raise is refused.
   */
  async raise(
    caller: Caller,
    dto: CreateInvoiceDto,
    now: Date = new Date(),
    fromDraft?: (
      tx: Prisma.TransactionClient,
      invoiceId: string,
    ) => Promise<void>,
  ): Promise<InvoiceResponse> {
    if (
      !fromDraft &&
      (await this.settings.get('invoices.requireApproval', caller.agencyId))
    ) {
      throw new ConflictException(
        'Invoices need approval before they are issued. Make a draft, get it approved, then issue it.',
      );
    }
    const today = indiaDay(now);
    const company = await this.companyForRaise(caller);
    const client = await this.clientForBilling(caller, dto.clientId);
    if (!client.gstin) {
      throw new BadRequestException(
        `Add ${client.name}'s GSTIN on the client before raising an invoice.`,
      );
    }

    const dates = await this.datesFor(caller, client, dto, today);

    const assessed = await this.assess(caller, client, dto, today);
    // With no due date sent, the JDs' approved payment terms set it when every line names the same (T-2151, D-2451).
    const { invoiceDate, dueDate } = dto.dueDate
      ? dates
      : await this.datesFor(
          caller,
          {
            creditDays: invoicePaymentTerms(
              assessed.map((item) => item.paymentTermsDays),
              client.creditDays,
            ),
          },
          dto,
          today,
        );
    const overridden = this.settleEligibility(
      caller,
      assessed,
      dto.overrideReason,
    );
    const lines = await this.settleReplacements(
      assessed,
      dto.confirmReplacementBilling ?? false,
    );
    return this.issue(
      caller,
      {
        client,
        company,
        today,
        invoiceDate,
        dueDate,
        lines,
        notes: dto.notes ?? null,
        placeOfSupplyCode: dto.placeOfSupplyCode ?? null,
        eligibilityOverride:
          overridden.length > 0 && dto.overrideReason
            ? {
                reason: dto.overrideReason,
                failures: overridden.map(({ code, message }) => ({
                  code,
                  message,
                })),
              }
            : null,
      },
      fromDraft,
    );
  }

  /**
   * What the dates, the client and the company checks of a raise leave to do: tax, the statutory snapshot, the gapless
   * number and the write (D-097, D-098). **Every kind of invoice is written here** (placement `raise`, staffing, T-901,
   * D-348), so the series, the GST rule and the snapshot exist once. `extra` carries a kind's own columns.
   */
  async issue(
    caller: Caller,
    input: {
      client: {
        id: string;
        name: string;
        gstin: string | null;
        address: string | null;
      };
      company: Awaited<ReturnType<InvoicesService['companyForRaise']>>;
      today: string;
      invoiceDate: string;
      dueDate: string;
      lines: Prisma.InvoiceLineUncheckedCreateWithoutInvoiceInput[];
      notes: string | null;
      /** A state chosen as the place of supply (T-1908, D-1740): its GST state code. Null = the client GSTIN's state. */
      placeOfSupplyCode?: string | null;
      /** The 409 sentence when a unique index stops the write (a line or a month already billed). */
      conflict?: string;
      /** Runs first inside the write transaction, so a kind can lock and re-check what its lines were built from (T-896). */
      beforeWrite?: (tx: Prisma.TransactionClient) => Promise<void>;
      eligibilityOverride?: {
        reason: string;
        failures: { code: string; message: string }[];
      } | null;
      extra?: Pick<
        Prisma.InvoiceUncheckedCreateInput,
        | 'kind'
        | 'billingMonth'
        | 'feeRevisionId'
        | 'staffingBasis'
        | 'site'
        | 'siteKey'
        | 'costCentre'
        | 'supplementary'
        | 'taxTreatment'
      >;
    },
    fromDraft?: (
      tx: Prisma.TransactionClient,
      invoiceId: string,
    ) => Promise<void>,
  ): Promise<InvoiceResponse> {
    const { client, company, today, invoiceDate, dueDate, lines } = input;
    if (!client.gstin) {
      throw new BadRequestException(
        `Add ${client.name}'s GSTIN on the client before raising an invoice.`,
      );
    }
    const subtotalPaise = lines.reduce((sum, line) => sum + line.feePaise, 0);
    // Pure-agent reimbursements are outside GST value (D-1135): tax is on the rest of the subtotal.
    const exemptPaise = lines.reduce(
      (sum, line) => sum + (line.pureAgent ? line.feePaise : 0),
      0,
    );
    const supplyCode = input.placeOfSupplyCode ?? null;
    const interState = supplyCode
      ? gstinStateCode(company.gstin) !== supplyCode
      : isInterState(company.gstin, client.gstin);
    const gstRatePercent = taxRateFor(
      input.extra?.taxTreatment ?? 'STANDARD',
      gstRateFromSetting(
        await this.settings.get('invoices.gstRatePercent', caller.agencyId),
      ),
    );
    // Each kind counts in its own series with its own prefix (T-2336, D-22336).
    const invoiceKind = input.extra?.kind ?? 'PLACEMENT';
    const numberPrefix = await this.settings.get(
      invoiceKind === 'STAFFING'
        ? 'invoices.staffingNumberPrefix'
        : 'invoices.numberPrefix',
      caller.agencyId,
    );
    // An agency that set the placement prefix to the staffing default (or the reverse) before the difference check
    // existed would otherwise number both series alike and hit the unique number; refuse, naming the fix.
    const otherNumberPrefix = await this.settings.get(
      invoiceKind === 'STAFFING'
        ? 'invoices.numberPrefix'
        : 'invoices.staffingNumberPrefix',
      caller.agencyId,
    );
    if (otherNumberPrefix === numberPrefix) {
      throw new BadRequestException(
        'The placement and staffing invoice prefixes are the same. Change one in Settings before raising this invoice.',
      );
    }
    const gst = gstSplit(
      subtotalPaise,
      gstRatePercent,
      interState,
      exemptPaise,
    );
    if (gst.totalPaise > MAX_INVOICE_PAISE) {
      throw new BadRequestException(
        'This invoice would be over ₹2.14 crore. Split the candidates over two invoices.',
      );
    }

    const financialYear = financialYearOf(invoiceDate);
    const clientGstin = client.gstin;
    const statutory = statutoryDetails(
      company,
      { name: client.name, gstin: client.gstin, address: client.address },
      gst.totalPaise,
    );
    if (supplyCode) statutory.placeOfSupply = placeOfSupplyOf(supplyCode);
    // Every line prints the HSN/SAC code the invoice was raised with (T-1908, D-1740).
    const lineRows = lines.map((line) => ({
      ...line,
      sacCode: line.sacCode ?? statutory.sacCode,
    }));
    const override = input.eligibilityOverride ?? null;

    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await input.beforeWrite?.(tx);
        // An unapproved client is never billed, whatever the kind of invoice (T-1914, D-1914).
        const approval = await tx.client.findUnique({
          where: { id: client.id },
          select: { approvalStatus: true },
        });
        if (approval?.approvalStatus !== 'APPROVED') {
          throw new ConflictException(CLIENT_NOT_APPROVED_MESSAGE);
        }
        const seq = await this.nextSeq(
          tx,
          caller.agencyId,
          financialYear,
          invoiceKind,
        );
        await this.assertNotBackdated(
          tx,
          caller.agencyId,
          financialYear,
          invoiceKind,
          invoiceDate,
        );
        const created = await tx.invoice.create({
          data: {
            ...statutory,
            ...input.extra,
            agencyId: caller.agencyId,
            financialYear,
            seq,
            number: invoiceNumber(financialYear, seq, numberPrefix),
            clientId: client.id,
            clientName: client.name,
            clientGstin,
            companyGstin: company.gstin,
            interState,
            invoiceDate: toDbDate(invoiceDate),
            dueDate: toDbDate(dueDate),
            subtotalPaise,
            exemptPaise,
            gstRatePercent,
            cgstPaise: gst.cgstPaise,
            sgstPaise: gst.sgstPaise,
            igstPaise: gst.igstPaise,
            totalPaise: gst.totalPaise,
            notes: input.notes,
            createdById: caller.id,
            lines: { create: lineRows },
            ...(override
              ? {
                  eligibilityOverride: {
                    create: {
                      reason: override.reason,
                      failures: override.failures,
                      overriddenById: caller.id,
                    },
                  },
                }
              : {}),
          },
          select: DETAIL_SELECT,
        });
        await fromDraft?.(tx, created.id);
        // A vendor paid a percent of revenue by the job's term is priced on this invoice's line (T-2155, D-22155).
        await priceRevenuePayouts(tx, created.id, caller.id);
        return created;
      });
      return toResponse(row, today, {
        receivedPaise: 0,
        tdsPaise: 0,
        debitOwedPaise: 0,
      });
    } catch (error) {
      if (isUniqueViolationOn(error, 'invoice_lines_')) {
        throw new ConflictException(
          input.conflict ??
            'One of these candidates was just billed on another invoice. Refresh and try again.',
        );
      }
      throw error;
    }
  }

  /**
   * The next number of a financial year's series (D-097). One atomic upsert on the counter row: it
   * creates the year's row on its first invoice and otherwise adds one, and the row lock it takes is
   * held to the end of the raise transaction, so raises of one year queue behind each other and
   * a rollback (any failure after this call) gives the number back: no gap.
   */
  private async nextSeq(
    tx: Prisma.TransactionClient,
    agencyId: string,
    financialYear: string,
    kind: InvoiceKind,
  ): Promise<number> {
    const [row] = await tx.$queryRaw<{ lastSeq: number }[]>`
      INSERT INTO "invoice_series" ("agencyId", "financialYear", "kind", "lastSeq", "updatedAt")
      VALUES (${agencyId}, ${financialYear}, ${kind}::"InvoiceKind", 1, CURRENT_TIMESTAMP)
      ON CONFLICT ("agencyId", "financialYear", "kind")
      DO UPDATE SET "lastSeq" = "invoice_series"."lastSeq" + 1, "updatedAt" = CURRENT_TIMESTAMP
      RETURNING "lastSeq"`;
    if (!row) throw new Error('The invoice counter returned no number.');
    return row.lastSeq;
  }

  /**
   * Numbers and dates move together (D-097): an invoice cannot be dated before the latest invoice
   * of its financial year and series (kind), void ones included (a void keeps its number). Read after `nextSeq` has
   * the counter row locked, so a concurrent raise's invoice is already committed and visible.
   */
  private async assertNotBackdated(
    tx: Prisma.TransactionClient,
    agencyId: string,
    financialYear: string,
    kind: InvoiceKind,
    invoiceDate: string,
  ): Promise<void> {
    const latest = await tx.invoice.aggregate({
      where: { agencyId, financialYear, kind },
      _max: { invoiceDate: true },
    });
    const latestDay = fromDbDate(latest._max.invoiceDate);
    if (latestDay !== null && invoiceDate < latestDay) {
      throw new BadRequestException(
        `The invoice date can't be before ${sentenceDay(latestDay)}, the date of the latest invoice in ${financialYear}. Invoice numbers and dates go in the same order.`,
      );
    }
  }

  /**
   * Voids an invoice (D-038): status VOID, its lines archived (so the joinings can be billed
   * again) and the audit row (who, when, why), in one transaction. 404 outside the caller's
   * scope, 409 when it is already void (also when two people void it at once) or when payments
   * are still recorded against it (D-039: reverse them first). The invoice row is locked, like a
   * payment write, so a payment and a void racing each other cannot both win.
   */
  async void(
    caller: Caller,
    id: string,
    reason: string,
    now: Date = new Date(),
  ): Promise<InvoiceResponse> {
    const current = await this.prisma.invoice.findFirst({
      where: { AND: [{ id }, invoiceScope(caller)] },
      select: { status: true, clientId: true, siteKey: true },
    });
    if (!current) throw new NotFoundException(NOT_FOUND);
    if (current.status === 'VOID') {
      throw new ConflictException('This invoice is already void.');
    }
    await this.prisma.$transaction(async (tx) => {
      const at = now;
      // A site's invoice settles the month with its sibling invoices (D-406), and a raise of another site reads them under
      // this lock: take it first, as the raise does. Not `lockClient`, which refuses an archived client: a void must still work.
      if (current.siteKey) {
        await tx.$queryRaw`SELECT "id" FROM "clients" WHERE "id" = ${current.clientId} FOR UPDATE`;
      }
      // Row lock: Prisma can't express FOR UPDATE. Payments lock the same row (T-502).
      const [locked] = await tx.$queryRaw<{ settledPaise: number }[]>`
        SELECT "settledPaise" FROM "invoices" WHERE "id" = ${id} FOR UPDATE`;
      // A credit or debit note is a statutory paper against this invoice and is never deleted (T-858, D-286).
      const notes = await tx.invoiceNote.count({ where: { invoiceId: id } });
      if (notes > 0) {
        throw new ConflictException(
          'A credit or debit note is raised against this invoice, so it can not be voided.',
        );
      }
      if (locked && locked.settledPaise > 0) {
        throw new ConflictException(
          'Payments are recorded against this invoice. Reverse them before voiding it.',
        );
      }
      // Only an invoice still in force changes, so a second void racing this one gets 409.
      const { count } = await tx.invoice.updateMany({
        where: { id, status: 'ISSUED' },
        data: { status: 'VOID' },
      });
      if (count === 0) {
        throw new ConflictException(
          'Someone else just voided this invoice. Refresh to see it.',
        );
      }
      await tx.invoiceLine.updateMany({
        where: { invoiceId: id, archivedAt: null },
        data: { archivedAt: at },
      });
      await tx.invoiceVoid.create({
        data: { invoiceId: id, reason, voidedById: caller.id, createdAt: at },
        select: { id: true },
      });
      // The overtime, incentives and reimbursements it billed go back to unbilled (T-906, D-387).
      const billed = await tx.staffingExtra.findMany({
        where: { invoiceId: id },
        select: { id: true, clientId: true },
      });
      if (billed.length > 0) {
        await tx.staffingExtra.updateMany({
          where: { invoiceId: id },
          data: { invoiceId: null },
        });
        await tx.staffingExtraChange.createMany({
          data: billed.map((b) => ({
            extraId: b.id,
            clientId: b.clientId,
            action: 'RELEASED' as const,
            note: `Invoice voided: ${reason}`,
            changedById: caller.id,
          })),
        });
      }
    });
    return this.findOne(caller, id, now);
  }
}
