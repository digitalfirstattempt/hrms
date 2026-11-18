import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { formatRupees } from '../payments/rupees.js';
import {
  ignoredMinimumNote,
  NO_BILLING_MINIMUM,
  isQuarterEndMonth,
  quarterStartMonth,
  MAX_INVOICE_LINES,
  MAX_STAFFING_ADJUSTMENTS,
  isStaffingFeeModel,
  monthSettledBy,
  siteBillingError,
  siteKeyOf,
  staffingExtraMarkup,
  taxRateFor,
  taxStatementOf,
  type CommercialTerms,
  type SiteBillingMode,
  type SiteRate,
} from '@fa/shared';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import { offsetAdvancesAgainstInvoice } from '../client-deposits/advance-offset.js';
import {
  ClientBillingMinimumService,
  type MinimumForMonth,
} from '../clients/client-billing-minimum.service.js';
import {
  ClientSiteBillingService,
  type SiteDetails,
} from '../clients/client-site-billing.service.js';
import { lockClient } from '../clients/lock-client.js';
import {
  FeeRevisionsService,
  MODEL_CHANGE_IN_MONTH,
} from '../clients/fee-revisions.service.js';
import {
  indiaDay,
  monthLabel,
  sentenceDay,
  toDbDate,
} from '../common/date-only.js';
import { payrollCtes, type Caller } from '../cost-sheet/cost-sheet-sql.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { InvoiceResponse } from './dto/invoice.response.js';
import type {
  StaffingInvoiceDto,
  StaffingSitesQuery,
} from './dto/staffing-invoice.dto.js';
import type {
  StaffingInvoicePreview,
  StaffingPreviewExtra,
  StaffingSites,
} from './dto/staffing-invoice.response.js';
import { gstSplit, isInterState } from './gst.js';
import { InvoicesService } from './invoices.service.js';
import { StaffingExtrasService } from './staffing-extras.service.js';
import {
  carriedNoteAmount,
  planStaffingLines,
  type SiteSplit,
  type StaffingExtraInput,
  type StaffingAdjustment,
  type StaffingGroup,
  type QuarterCommitment,
  type StaffingPlan,
} from './staffing-invoice.js';
import { toStaffingBasis, type StaffingBasis } from './staffing-basis.js';

/** A note as the preview offers it: `amountPaise` is signed taxable paise (credit negative). */
interface CarryableNote {
  id: string;
  number: string;
  kind: 'CREDIT' | 'DEBIT';
  invoiceNumber: string;
  amountPaise: number;
}
type CarriedNote = CarryableNote & { description: string };

/** The month after `YYYY-MM`. */
function nextMonth(month: string): string {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

/** The figures a month's invoice was built from: the same standing figures and the same live exception, or it is stale. */
function sameMinimum(a: MinimumForMonth, b: MinimumForMonth): boolean {
  return (
    a.effective.minMonthlyPaise === b.effective.minMonthlyPaise &&
    a.effective.minHeadcount === b.effective.minHeadcount &&
    (a.effective.retainerPaise ?? null) ===
      (b.effective.retainerPaise ?? null) &&
    a.quarterlyPaise === b.quarterlyPaise &&
    (a.exception?.kind ?? null) === (b.exception?.kind ?? null)
  );
}

/** What one other site's live invoice of a split month already billed (D-406), read from the basis it stored. */
interface Sibling {
  siteKey: string;
  site: string;
  number: string;
  /** The people that invoice billed (`staffingBasis.billedUserIds`; none on an invoice raised before T-910's review). */
  userIds: string[];
  headcount: number;
  serviceFeePaise: number;
  commitmentPaise: number;
  topUpPaise: number;
}

/** The live staffing invoices of a month: the one that blocks this raise, and the other sites' shares of a split month. */
interface MonthState {
  blocking: { id: string; number: string; site: string | null } | null;
  siblings: Sibling[];
}

/** One site of the month from the cost sheet's rule: everyone deployed there, and the ones an invoice may bill. */
interface SiteRow {
  key: string;
  site: string;
  headcount: number;
  excluded: number;
  userIds: string[];
  billedUserIds: string[];
}

/** Which approved extras a site's invoice may take (D-406): its own people's, and client-level ones only when it completes the month. */
interface ExtraScope {
  siteUserIds: Set<string>;
  monthUserIds: Set<string>;
  settles: boolean;
}

/** How the month is split and what the invoice carries from the site (D-405 to D-407); site '' = every site on one invoice. */
interface SplitContext {
  mode: SiteBillingMode;
  site: string | null;
  siteKey: string;
  costCentre: string | null;
  details: SiteDetails | null;
  state: MonthState;
  sitesLeft: number;
  /** The people this invoice bills, stored in its basis so a sibling can never bill them again (D-406). */
  billedUserIds: string[];
  /** Per-site invoices only: which extras this site may take; null = every one (one invoice for every site). */
  extraScope: ExtraScope | null;
  /** The client as the invoice states it: the site's GSTIN and address replace the client's where the site has them. */
  client: {
    id: string;
    name: string;
    gstin: string | null;
    address: string | null;
  };
}

/** The `billedUserIds` kept next to the basis (not part of its response shape); none when absent. */
function billedUserIdsOf(value: Prisma.JsonValue | null): string[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return [];
  }
  const ids = value.billedUserIds;
  return Array.isArray(ids)
    ? ids.filter((x): x is string => typeof x === 'string').sort()
    : [];
}

const sameSiblings = (a: Sibling[], b: Sibling[]) =>
  JSON.stringify(a) === JSON.stringify(b);

/** One comparable text for every saved site rate (T-2074), so a raise can tell that none moved since it was built. */
const rateKey = (rates: Map<string, SiteRate>) =>
  JSON.stringify(
    [...rates.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );

const sameDetails = (a: SiteDetails | null, b: SiteDetails | null) =>
  (a?.costCentre ?? null) === (b?.costCentre ?? null) &&
  (a?.gstin ?? null) === (b?.gstin ?? null) &&
  (a?.address ?? null) === (b?.address ?? null) &&
  (a?.taxTreatment ?? 'STANDARD') === (b?.taxTreatment ?? 'STANDARD');

interface RawGroup {
  site: string;
  userIds: string[] | null;
  billedUserIds: string[] | null;
  headcount: number | bigint;
  excluded: number | bigint;
  grossPaise: number | bigint;
  employerContributionsPaise: number | bigint;
}

/**
 * Monthly payroll staffing invoice (T-901, F-168, D-348 to D-350). The API builds it from the cost sheet's rule (D-316: one
 * main deployment per person, the live monthly payslip), counting only people whose deployment has a CLIENT_APPROVED
 * timesheet for the month (D-310), priced on the fee terms in force on that month (`FeeRevisionsService.inForce`, D-337)
 * and written by `InvoicesService.issue`, the same path as a placement invoice: gapless number, GST, statutory snapshot, PDF.
 * `preview` and `raise` share `build`, so what the screen shows is what is raised.
 */
@Injectable()
export class StaffingInvoicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly invoices: InvoicesService,
    private readonly revisions: FeeRevisionsService,
    private readonly minimums: ClientBillingMinimumService,
    private readonly settings: AppSettingsService,
    private readonly extras: StaffingExtrasService,
    private readonly siteBilling: ClientSiteBillingService,
  ) {}

  async preview(
    caller: Caller,
    dto: StaffingInvoiceDto,
    now: Date = new Date(),
  ): Promise<StaffingInvoicePreview> {
    const built = await this.build(caller, dto, now);
    return built.preview;
  }

  /**
   * Checks a draft's client, month and site the way a raise does (scope, terms in force, approved costs, a figure above
   * zero) without writing: a draft that could never be issued is refused at once (T-1070, D-1134).
   */
  async assertDraftable(
    caller: Caller,
    dto: StaffingInvoiceDto,
    now: Date = new Date(),
  ): Promise<void> {
    const { preview } = await this.build(caller, dto, now);
    if (preview.existingInvoice) throw this.alreadyBilled(preview);
  }

  /**
   * Raises the invoice the preview shows. With the Owner setting `invoices.requireApproval` on, only an approved draft
   * raises (T-1070, D-1134): `fromDraft` is the draft's own step, run in the raise's transaction after the invoice row
   * exists; without it the raise is refused.
   */
  async raise(
    caller: Caller,
    dto: StaffingInvoiceDto,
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
    const {
      preview,
      client,
      company,
      basis,
      revisionId,
      plan,
      minimum,
      quarter,
      billedExtras,
      carriedNotes,
      split,
      supplementary,
      siteRates,
    } = await this.build(caller, dto, now, true);
    if (preview.existingInvoice) throw this.alreadyBilled(preview);
    return this.invoices.issue(
      caller,
      {
        client: split.client,
        company,
        today: indiaDay(now),
        invoiceDate: preview.invoiceDate,
        dueDate: preview.dueDate,
        notes:
          dto.notes ??
          (supplementary
            ? `Supplementary invoice for ${monthLabel(dto.month)}: amounts approved after the month was invoiced.`
            : null),
        conflict: this.alreadyBilled(preview).message,
        // An exception added or cancelled since the preview must not be missed: under the client lock (which every exception
        // write takes) the month's figures are read again and must be the ones the lines were built from (D-374).
        beforeWrite: async (tx) => {
          await lockClient(tx, client.id);
          if (supplementary) {
            await this.assertMonthInvoiced(client, dto.month, tx);
            return;
          }
          const now = await this.minimums.forMonth(client.id, dto.month, tx);
          if (!sameMinimum(minimum, now)) {
            throw new ConflictException(
              'The minimum billing for this month changed while the invoice was being raised. Refresh and try again.',
            );
          }
          await this.assertNotesCarryable(caller, client.id, carriedNotes, tx);
          await this.assertSplitUnchanged(client.id, dto.month, split, tx);
          if (
            rateKey(await this.siteRates(client.id, tx)) !== rateKey(siteRates)
          ) {
            throw new ConflictException(
              'A site rate changed while the invoice was being raised. Refresh and try again.',
            );
          }
          if (quarter) {
            const again = await this.quarterBilled(client.id, dto.month, tx);
            if (
              again.billedFeePaise !== quarter.billedFeePaise ||
              again.alreadyTrueUpPaise !== quarter.alreadyTrueUpPaise
            ) {
              throw new ConflictException(
                'Another invoice of this quarter changed while the invoice was being raised. Refresh and try again.',
              );
            }
          }
        },
        lines: plan.lines.map((line) => ({
          candidateName: line.title,
          requirementTitle: line.description,
          feePaise: line.amountPaise,
          lineKind: line.lineKind,
          site: line.site,
          headcount: line.headcount,
          costPaise: line.costPaise ?? null,
          markupBasisPoints: line.markupBasisPoints ?? null,
          pureAgent: line.pureAgent ?? false,
          noteId: line.noteId ?? null,
        })),
        extra: {
          kind: 'STAFFING',
          billingMonth: toDbDate(preview.billingMonth),
          feeRevisionId: revisionId,
          staffingBasis: {
            ...basis,
            billedUserIds: split.billedUserIds,
          } as unknown as Prisma.InputJsonObject,
          site: split.site,
          siteKey: split.siteKey,
          supplementary,
          costCentre: split.costCentre,
          taxTreatment: split.details?.taxTreatment ?? 'STANDARD',
        },
      },
      async (tx, invoiceId) => {
        // Mark what the lines bill, in the invoice's own transaction: an amount cancelled or billed elsewhere since the
        // preview matches no row, and the whole raise rolls back (D-387).
        await fromDraft?.(tx, invoiceId);
        // An advance the client paid with automatic offset on is used against this invoice, oldest first (T-1154, D-1142).
        await offsetAdvancesAgainstInvoice(tx, {
          clientId: client.id,
          invoiceId,
          invoiceDay: preview.invoiceDate,
          userId: caller.id,
        });
        if (billedExtras.length === 0) return;
        const ids = billedExtras.map((e) => e.id);
        const done = await tx.staffingExtra.updateMany({
          where: {
            id: { in: ids },
            clientId: client.id,
            status: 'CLIENT_APPROVED',
            invoiceId: null,
          },
          data: { invoiceId },
        });
        if (done.count !== ids.length) {
          throw new ConflictException(
            'An overtime, incentive or reimbursement was cancelled or billed while the invoice was being raised. Refresh and try again.',
          );
        }
        await tx.staffingExtraChange.createMany({
          data: ids.map((extraId) => ({
            extraId,
            clientId: client.id,
            action: 'BILLED' as const,
            note: preview.billingMonth.slice(0, 7),
            changedById: caller.id,
          })),
        });
      },
    );
  }

  private alreadyBilled(
    preview: Pick<
      StaffingInvoicePreview,
      'client' | 'billingMonth' | 'existingInvoice'
    >,
    site: string | null = null,
  ): ConflictException {
    const existing = preview.existingInvoice;
    const what = site ? ` (${site})` : '';
    return new ConflictException(
      existing
        ? `${preview.client.name} already has staffing invoice ${existing.number} for ${monthLabel(preview.billingMonth.slice(0, 7))}${what}. Void it first to raise another.`
        : `${preview.client.name} was just invoiced for ${monthLabel(preview.billingMonth.slice(0, 7))}${what}. Refresh and try again.`,
    );
  }

  /**
   * The month's live staffing invoices for a client: the one that stops this raise (any invoice stops the one for every
   * site; a site's invoice is stopped by the one for every site or by its own) and, for a split month, the other
   * sites' shares of it, read from the basis each stored (D-405, D-406). One read, so the preview and the check under
   * the lock agree.
   */
  private async monthState(
    clientId: string,
    monthFirst: string,
    siteKey: string,
    db: Pick<Prisma.TransactionClient, 'invoice'>,
  ): Promise<MonthState> {
    const rows = await db.invoice.findMany({
      where: {
        clientId,
        kind: 'STAFFING',
        status: 'ISSUED',
        supplementary: false,
        billingMonth: toDbDate(monthFirst),
      },
      select: {
        id: true,
        number: true,
        site: true,
        siteKey: true,
        staffingBasis: true,
      },
      orderBy: [{ siteKey: 'asc' }, { number: 'asc' }],
    });
    const blocking =
      rows.find(
        (r) => siteKey === '' || r.siteKey === '' || r.siteKey === siteKey,
      ) ?? null;
    const siblings = rows
      .filter((r) => r.siteKey !== '' && r.siteKey !== siteKey)
      .map((r) => {
        const basis = toStaffingBasis(r.staffingBasis);
        return {
          siteKey: r.siteKey,
          site: r.site ?? r.siteKey,
          number: r.number,
          userIds: billedUserIdsOf(r.staffingBasis),
          headcount: basis?.headcount ?? 0,
          serviceFeePaise: basis?.serviceFeePaise ?? 0,
          commitmentPaise: basis?.minimum?.commitmentPaise ?? 0,
          topUpPaise: basis?.minimum?.topUpPaise ?? 0,
        };
      });
    return {
      blocking: blocking && {
        id: blocking.id,
        number: blocking.number,
        site: blocking.site,
      },
      siblings,
    };
  }

  /** A supplementary invoice needs the month's own invoice first (T-1203): 400 naming the way out when there is none. */
  private async assertMonthInvoiced(
    client: { id: string; name: string },
    month: string,
    db: Pick<Prisma.TransactionClient, 'invoice'>,
  ): Promise<void> {
    const live = await db.invoice.findFirst({
      where: {
        clientId: client.id,
        kind: 'STAFFING',
        status: 'ISSUED',
        supplementary: false,
        billingMonth: toDbDate(`${month}-01`),
      },
      select: { id: true },
    });
    if (!live) {
      throw new BadRequestException(
        `${client.name} has no staffing invoice for ${monthLabel(month)} yet. Raise that invoice instead: it bills the approved amounts.`,
      );
    }
  }

  /** The split of a supplementary invoice: the whole client, no site, nobody billed again, every approved amount on offer. */
  private async supplementarySplit(
    client: {
      id: string;
      name: string;
      gstin: string | null;
      address: string | null;
    },
    monthFirst: string,
  ): Promise<{
    groups: StaffingGroup[];
    siteKey: string;
    siteSplit: SiteSplit | null;
    context: SplitContext;
  }> {
    await this.assertMonthInvoiced(client, monthFirst.slice(0, 7), this.prisma);
    return {
      groups: [],
      siteKey: '',
      siteSplit: null,
      context: {
        mode: await this.siteBilling.modeOf(client.id),
        site: null,
        siteKey: '',
        costCentre: null,
        details: null,
        state: { blocking: null, siblings: [] },
        sitesLeft: 0,
        billedUserIds: [],
        extraScope: null,
        client: {
          id: client.id,
          name: client.name,
          gstin: client.gstin,
          address: client.address,
        },
      },
    };
  }

  /**
   * Under the client lock: the mode, the site's details and the month's other invoices are what the lines were built
   * from, and nothing now blocks the raise. Another site raised or voided in between would change who settles the
   * minimum (D-406), so it is a 409 to refresh rather than a wrong total.
   */
  private async assertSplitUnchanged(
    clientId: string,
    month: string,
    split: SplitContext,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const mode = await this.siteBilling.modeOf(clientId, tx);
    const details =
      split.siteKey === ''
        ? null
        : await this.siteBilling.detailsFor(clientId, split.siteKey, tx);
    const state = await this.monthState(
      clientId,
      `${month}-01`,
      split.siteKey,
      tx,
    );
    if (state.blocking) {
      throw this.alreadyBilled(
        {
          client: { id: clientId, name: split.client.name },
          billingMonth: `${month}-01`,
          existingInvoice: state.blocking,
        },
        state.blocking.site,
      );
    }
    if (
      mode !== split.mode ||
      !sameDetails(details, split.details) ||
      !sameSiblings(state.siblings, split.state.siblings)
    ) {
      throw new ConflictException(
        'How this client is billed, the site details or another site’s invoice changed while the invoice was being raised. Refresh and try again.',
      );
    }
  }

  private async build(
    caller: Caller,
    dto: StaffingInvoiceDto,
    now: Date,
    raising = false,
  ) {
    const today = indiaDay(now);
    if (dto.month > today.slice(0, 7)) {
      throw new BadRequestException(
        "A month that has not started can't be invoiced.",
      );
    }
    const company = await this.invoices.companyForRaise(caller);
    const client = await this.invoices.clientForBilling(caller, dto.clientId);
    if (!client.gstin) {
      throw new BadRequestException(
        `Add ${client.name}'s GSTIN on the client before raising an invoice.`,
      );
    }
    const { invoiceDate, dueDate } = await this.invoices.datesFor(
      caller,
      client,
      dto,
      today,
    );

    const monthFirst = `${dto.month}-01`;
    const priced = await this.revisions.partsOf(client.id, dto.month);
    if (!priced) {
      throw new BadRequestException(
        'No fee terms were in force in that month.',
      );
    }
    if (priced.modelChanges) {
      throw new BadRequestException(MODEL_CHANGE_IN_MONTH);
    }
    const found = priced.first;
    const rateParts = priced.parts.map((p) => ({ ...p }));
    if (!rateParts.every((p) => isStaffingFeeModel(p.terms.model))) {
      throw new BadRequestException(
        `Set a payroll staffing fee model for ${client.name} first.`,
      );
    }
    const { terms } = found;

    const supplementary = dto.supplementary === true;
    if (supplementary && (dto.site || (dto.adjustments ?? []).length > 0)) {
      throw new BadRequestException(
        'A supplementary invoice bills approved amounts only: leave the site and the adjustments out.',
      );
    }
    const {
      groups: monthGroups,
      excluded,
      all,
    } = supplementary
      ? {
          groups: [] as StaffingGroup[],
          excluded: new Map<string, number>(),
          all: [] as SiteRow[],
        }
      : await this.groups(client.id, dto.month);
    if (!supplementary && monthGroups.length === 0) {
      throw new BadRequestException(
        `${client.name} has no approved cost for ${monthLabel(dto.month)}: nobody has both a client-approved timesheet and a payslip.`,
      );
    }
    const split = supplementary
      ? await this.supplementarySplit(client, monthFirst)
      : await this.splitFor(client, terms, dto, monthFirst, monthGroups, all);
    // Each site's own rate, if it has one, replaces the contract price for its people (T-2074, D-2231).
    const rates = supplementary
      ? new Map<string, SiteRate>()
      : await this.siteRates(client.id, this.prisma);
    const groups = split.groups.map((g) => ({
      ...g,
      rate: rates.get(siteKeyOf(g.site)) ?? null,
    }));
    const excludedHeadcount = split.siteKey
      ? (excluded.get(split.siteKey) ?? 0)
      : [...excluded.values()].reduce((n, v) => n + v, 0);
    // A raise on a month (or site) that is already invoiced is 409 naming the invoice, before the chosen amounts are
    // checked (they are billed on that invoice, so they would otherwise read as unavailable).
    if (raising && split.context.state.blocking) {
      throw this.alreadyBilled(
        {
          client: { id: client.id, name: client.name },
          billingMonth: monthFirst,
          existingInvoice: split.context.state.blocking,
        },
        split.context.state.blocking.site,
      );
    }
    if (supplementary && (dto.noteIds ?? []).length > 0) {
      throw new BadRequestException(
        'A supplementary invoice carries no credit or debit notes: leave the notes out.',
      );
    }
    const { available: availableNotes, chosen: carriedNotes } =
      await this.pickNotes(caller, client.id, dto.noteIds ?? [], this.prisma);
    const adjustments: StaffingAdjustment[] = [
      ...(dto.adjustments ?? []),
      ...carriedNotes.map((n) => ({
        description: n.description,
        amountPaise: n.amountPaise,
        noteId: n.id,
      })),
    ];
    const { available, billed: billedExtras } = await this.pickExtras(
      client.id,
      dto,
      raising,
      split.context.extraScope,
    );
    if (supplementary && billedExtras.length === 0) {
      throw new BadRequestException(
        `${client.name} has no client-approved amount waiting to be billed for ${monthLabel(dto.month)}.`,
      );
    }
    // Minimum billing is the client's, for this month, with any exception (D-372 to D-374); the figures are copied into the basis below.
    const minimum = await this.minimums.forMonth(client.id, dto.month);
    // A quarterly commitment is trued up on the invoice of the quarter's last month (T-1150, D-1133). A supplementary
    // invoice carries neither the minimum nor the true-up: the month's own invoice did.
    const quarter: (QuarterCommitment & { commitmentPaise: number }) | null =
      !supplementary &&
      minimum.quarterlyPaise !== null &&
      isQuarterEndMonth(dto.month)
        ? {
            commitmentPaise: minimum.quarterlyPaise,
            ...(await this.quarterBilled(client.id, dto.month, this.prisma)),
          }
        : null;
    if (raising && quarter) {
      await this.assertQuarterInvoiced(client.id, dto.month);
    }
    const plan = planStaffingLines(
      terms,
      dto.month,
      groups,
      adjustments,
      supplementary ? NO_BILLING_MINIMUM : minimum.effective,
      billedExtras,
      split.siteSplit,
      quarter,
      rateParts,
      supplementary,
    );
    if (!plan) {
      throw new BadRequestException('These terms cannot price this month.');
    }
    if (plan.lines.length > MAX_INVOICE_LINES) {
      throw new BadRequestException(
        `This invoice would have over ${MAX_INVOICE_LINES} lines. Group the sites on the deployments first.`,
      );
    }
    if (plan.subtotalPaise <= 0) {
      throw new BadRequestException(
        'The invoice total must be above zero after the adjustments.',
      );
    }

    if (plan.subtotalPaise < plan.exemptPaise) {
      throw new BadRequestException(
        'The adjustments take the invoice below its pure-agent reimbursement. Reduce the negative adjustment.',
      );
    }

    // A site's tax treatment other than STANDARD charges no GST (D-1115); the one invoice for every site is always STANDARD.
    const taxTreatment = split.context.details?.taxTreatment ?? 'STANDARD';
    const gstRatePercent = taxRateFor(
      taxTreatment,
      Number(
        await this.settings.get('invoices.gstRatePercent', caller.agencyId),
      ),
    );
    // The tax place is the site's own GSTIN when it has one, else the client's (D-407).
    const taxGstin = split.context.client.gstin ?? client.gstin;
    const interState = isInterState(company.gstin, taxGstin);
    const gst = gstSplit(
      plan.subtotalPaise,
      gstRatePercent,
      interState,
      plan.exemptPaise,
    );
    const existing = split.context.state.blocking && {
      id: split.context.state.blocking.id,
      number: split.context.state.blocking.number,
    };
    const basis = this.basisOf(
      dto.month,
      terms,
      found.effectiveFrom,
      plan,
      excludedHeadcount,
      minimum,
      priced.parts,
    );
    const includedIds = new Set(billedExtras.map((e) => e.id));
    const preview: StaffingInvoicePreview = {
      client: { id: client.id, name: client.name },
      billingMonth: monthFirst,
      invoiceDate,
      dueDate,
      basis,
      lines: plan.lines,
      availableNotes: availableNotes.map((n) => ({
        ...n,
        included: carriedNotes.some((c) => c.id === n.id),
      })),
      availableExtras: available.map((e) => ({
        ...e,
        employeeName: e.employeeName,
        billedPaise: e.costPaise + staffingExtraMarkup(e.costPaise, e),
        included: includedIds.has(e.id),
      })),
      subtotalPaise: plan.subtotalPaise,
      exemptPaise: plan.exemptPaise,
      gstRatePercent,
      interState,
      cgstPaise: gst.cgstPaise,
      sgstPaise: gst.sgstPaise,
      igstPaise: gst.igstPaise,
      totalPaise: gst.totalPaise,
      existingInvoice: existing,
      minimumException: minimum.exception && {
        kind: minimum.exception.kind,
        reason: minimum.exception.reason,
      },
      siteBilling:
        split.context.site === null
          ? null
          : {
              site: split.context.site,
              costCentre: split.context.costCentre,
              gstin: taxGstin,
              taxTreatment,
              taxStatement: taxStatementOf(taxTreatment),
              sitesLeft: split.context.sitesLeft,
            },
      warning:
        [
          supplementary
            ? `Supplementary invoice: bills only the approved amounts not yet billed for ${monthLabel(dto.month)}, with no fee and no minimum.`
            : null,
          supplementary ? null : this.revisionWarning(rateParts),
          ignoredMinimumNote(terms.model, minimum.standing),
          plan.minimumDeferred
            ? `The client's minimum billing is charged on the invoice that completes the month, once every site with people deployed is invoiced (${split.context.sitesLeft} site${split.context.sitesLeft === 1 ? '' : 's'} left).`
            : null,
          plan.minimumOverbilledPaise > 0
            ? `The month's minimum was already billed on this client's other site invoices. With this site the month is larger and owes ${formatRupees(plan.minimumOverbilledPaise)} less of it; the minimum is not re-opened or credited here (raise a credit note if the client should get it back).`
            : null,
        ]
          .filter(Boolean)
          .join(' ') || null,
    };
    return {
      preview,
      client,
      company,
      basis,
      revisionId: found.revisionId,
      plan,
      minimum,
      quarter,
      billedExtras,
      carriedNotes,
      supplementary,
      split: split.context,
      siteRates: rates,
    };
  }

  /** Every site of the client with its own rate, by site key (T-2074, D-2231). Unscoped, like `allDetails`. */
  private async siteRates(
    clientId: string,
    db: Prisma.TransactionClient | PrismaService,
  ): Promise<Map<string, SiteRate>> {
    const all = await this.siteBilling.allDetails(clientId, db);
    return new Map(
      all
        .filter((d) => d.ratePaise !== null || d.rateBasisPoints !== null)
        .map((d) => [
          d.siteKey,
          { ratePaise: d.ratePaise, rateBasisPoints: d.rateBasisPoints },
        ]),
    );
  }

  /** Notes of a client that can still be carried (T-1073, D-1160): an unpaid debit note, or a credit note's held excess, on an issued invoice, with no live carrying line. */
  private carryableNotes(
    caller: Caller,
    clientId: string,
    db: Pick<Prisma.TransactionClient, 'invoiceNote'>,
    ids?: string[],
  ) {
    return db.invoiceNote.findMany({
      where: {
        agencyId: caller.agencyId,
        ...(ids ? { id: { in: ids } } : {}),
        invoice: { clientId, status: 'ISSUED' },
        carriedLines: { none: { archivedAt: null } },
        OR: [
          { kind: 'DEBIT', paidAt: null },
          { kind: 'CREDIT', excessMode: 'HELD', excessPaise: { gt: 0 } },
        ],
      },
      select: {
        id: true,
        number: true,
        kind: true,
        subtotalPaise: true,
        totalPaise: true,
        excessPaise: true,
        invoice: { select: { number: true } },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: MAX_STAFFING_ADJUSTMENTS * 2,
    });
  }

  /** The notes waiting to be carried and the ones this invoice carries, in the order chosen. A chosen note must still be carryable (400). */
  private async pickNotes(
    caller: Caller,
    clientId: string,
    noteIds: string[],
    db: Pick<Prisma.TransactionClient, 'invoiceNote'>,
  ): Promise<{ available: CarryableNote[]; chosen: CarriedNote[] }> {
    const toNote = (n: {
      id: string;
      number: string;
      kind: 'CREDIT' | 'DEBIT';
      subtotalPaise: number;
      totalPaise: number;
      excessPaise: number;
      invoice: { number: string };
    }): CarriedNote => {
      const amountPaise = carriedNoteAmount(n);
      return {
        id: n.id,
        number: n.number,
        kind: n.kind,
        invoiceNumber: n.invoice.number,
        amountPaise,
        description: `${n.kind === 'CREDIT' ? 'Credit' : 'Debit'} note ${n.number} carried from invoice ${n.invoice.number}`,
      };
    };
    const available = (await this.carryableNotes(caller, clientId, db)).map(
      toNote,
    );
    if (noteIds.length === 0) return { available, chosen: [] };
    const rows = await this.carryableNotes(caller, clientId, db, noteIds);
    if (rows.length !== noteIds.length) {
      throw new BadRequestException(
        "One of the chosen notes is not this client's, is already carried, is a debit note already paid, or has no held credit left to carry.",
      );
    }
    const order = new Map(noteIds.map((id, i) => [id, i]));
    const chosen = rows
      .map(toNote)
      .sort((x, y) => (order.get(x.id) ?? 0) - (order.get(y.id) ?? 0));
    return { available, chosen };
  }

  /**
   * Under the client lock, the chosen notes are looked at again and touched (a guarded `updateMany` takes their row
   * locks): one that was carried, paid or voided since the preview is 409 and the raise rolls back. The partial unique
   * index on `invoice_lines.noteId` is the last backstop, so a note is never carried twice.
   */
  private async assertNotesCarryable(
    caller: Caller,
    clientId: string,
    chosen: CarriedNote[],
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    if (chosen.length === 0) return;
    const ids = chosen.map((n) => n.id);
    const again = await this.carryableNotes(caller, clientId, tx, ids);
    const touched = await tx.invoiceNote.updateMany({
      where: {
        id: { in: ids },
        agencyId: caller.agencyId,
        // Same predicate as `carryableNotes`, so a note paid since is not touched and the count mismatch is a 409.
        OR: [
          { kind: 'DEBIT', paidAt: null },
          { kind: 'CREDIT', excessMode: 'HELD' },
        ],
      },
      data: { updatedAt: new Date() },
    });
    if (again.length !== ids.length || touched.count !== ids.length) {
      throw new ConflictException(
        'A credit or debit note was carried, paid or changed while the invoice was being raised. Refresh and try again.',
      );
    }
  }

  /**
   * The month's client-approved, unbilled extras (D-387) and the ones this invoice bills. A preview leaves `extraIds` out to
   * tick every available amount; a raise must name them (400 when amounts are available and it does not), so it bills exactly
   * what its preview showed and never one approved since. Chosen ids are looked up directly, each must still be available.
   */
  private async pickExtras(
    clientId: string,
    dto: StaffingInvoiceDto,
    raising: boolean,
    scope: ExtraScope | null,
  ): Promise<{
    available: (StaffingExtraInput & StaffingPreviewExtra)[];
    billed: StaffingExtraInput[];
  }> {
    type Row = Awaited<ReturnType<StaffingExtrasService['billable']>>[number];
    // A site's invoice takes its own people's amounts; an amount for nobody at this client this month, or for no one in
    // particular, goes on the invoice that completes the month (D-406).
    const offered = (r: Row) => {
      if (!scope) return true;
      if (r.employeeId && scope.siteUserIds.has(r.employeeId)) return true;
      const ofAnotherSite =
        r.employeeId && scope.monthUserIds.has(r.employeeId);
      return !ofAnotherSite && scope.settles;
    };
    const toInput = (r: Row) => ({
      id: r.id,
      kind: r.kind,
      description: r.description,
      employeeName: r.employee?.name ?? null,
      costPaise: r.costPaise,
      treatment: r.treatment,
      markupBasisPoints: r.markupBasisPoints,
      pureAgent: r.pureAgent,
      billedPaise: 0,
      included: false,
    });
    const available = (
      await this.extras.billable(
        clientId,
        dto.month,
        this.prisma,
        scope ? undefined : MAX_INVOICE_LINES,
      )
    )
      .filter(offered)
      .slice(0, MAX_INVOICE_LINES)
      .map(toInput);
    if (!dto.extraIds) {
      if (raising && available.length > 0) {
        throw new BadRequestException(
          'Say which approved amounts to bill (extraIds), as the preview shows them.',
        );
      }
      return { available, billed: available };
    }
    const rows = await this.extras.billable(
      clientId,
      dto.month,
      this.prisma,
      undefined,
      dto.extraIds,
    );
    if (rows.length !== dto.extraIds.length) {
      throw new BadRequestException(
        'One of the chosen amounts is not approved by the client for this month, or is already billed.',
      );
    }
    const stray = rows.find((r) => !offered(r));
    if (stray) {
      throw new BadRequestException(
        `"${stray.description}" belongs to another site, or is not for one person and goes on the invoice that completes the month. Take it off this invoice.`,
      );
    }
    const chosen = rows.map(toInput);
    const order = new Map(dto.extraIds.map((id, i) => [id, i]));
    chosen.sort((x, y) => (order.get(x.id) ?? 0) - (order.get(y.id) ?? 0));
    return { available, billed: chosen };
  }

  /** The whole month is priced on the first day's terms (D-349, T-1017): say so when a revision starts inside the month. */
  private revisionWarning(
    parts: { from: string; days: number }[],
  ): string | null {
    if (parts.length < 2) return null;
    const later = parts.slice(1).map((p) => sentenceDay(p.from));
    return `The fee terms changed during this month. Each part of the month is priced on the terms in force on its days; the new terms start ${later.join(', ')}.`;
  }

  /**
   * What the quarter's live staffing invoices up to and including `month` already billed of the service fee (fee, head
   * count commitment and monthly top-up, never the pass-through), and of a quarterly true-up, read from the basis each
   * stored (D-1133). One read for the preview and for the check under the lock.
   */
  private async quarterBilled(
    clientId: string,
    month: string,
    db: Pick<Prisma.TransactionClient, 'invoice'>,
  ): Promise<{
    billedFeePaise: number;
    alreadyTrueUpPaise: number;
    unreadable: string[];
  }> {
    const rows = await db.invoice.findMany({
      where: {
        clientId,
        kind: 'STAFFING',
        status: 'ISSUED',
        supplementary: false,
        billingMonth: {
          gte: toDbDate(`${quarterStartMonth(month)}-01`),
          lte: toDbDate(`${month}-01`),
        },
      },
      select: { number: true, staffingBasis: true },
    });
    let billedFeePaise = 0;
    let alreadyTrueUpPaise = 0;
    const unreadable: string[] = [];
    for (const r of rows) {
      const basis = toStaffingBasis(r.staffingBasis);
      if (!basis) {
        unreadable.push(r.number);
        continue;
      }
      billedFeePaise +=
        basis.serviceFeePaise +
        (basis.minimum?.commitmentPaise ?? 0) +
        (basis.minimum?.topUpPaise ?? 0);
      alreadyTrueUpPaise += basis.quarterTrueUpPaise;
    }
    return { billedFeePaise, alreadyTrueUpPaise, unreadable };
  }

  /**
   * The true-up counts only what the quarter's live invoices billed, so the quarter-end raise waits until every earlier
   * month that has approved cost is invoiced (every billable site, for a client billed per site) and until every
   * invoice of the quarter has a readable basis. Otherwise a month raised afterwards would bill on top of the true-up.
   */
  private async assertQuarterInvoiced(
    clientId: string,
    month: string,
  ): Promise<void> {
    const billed = await this.quarterBilled(clientId, month, this.prisma);
    if (billed.unreadable.length > 0) {
      throw new ConflictException(
        `${billed.unreadable.join(', ')} ${billed.unreadable.length === 1 ? 'has' : 'have'} no readable billing basis, so this quarter's true-up can't be worked out. Void and re-raise ${billed.unreadable.length === 1 ? 'it' : 'them'} first.`,
      );
    }
    const mode = await this.siteBilling.modeOf(clientId);
    const live = await this.prisma.invoice.findMany({
      where: {
        clientId,
        kind: 'STAFFING',
        status: 'ISSUED',
        supplementary: false,
        billingMonth: {
          gte: toDbDate(`${quarterStartMonth(month)}-01`),
          lt: toDbDate(`${month}-01`),
        },
      },
      select: { billingMonth: true, siteKey: true },
    });
    const first = quarterStartMonth(month);
    for (let m = first; m < month; m = nextMonth(m)) {
      const { groups } = await this.groups(clientId, m);
      if (groups.length === 0) continue;
      const rows = live.filter(
        (r) => r.billingMonth?.toISOString().slice(0, 7) === m,
      );
      if (rows.some((r) => r.siteKey === '')) continue;
      if (mode === 'CONSOLIDATED') {
        if (rows.length === 0) {
          throw new ConflictException(
            `${monthLabel(m)} has approved cost but no invoice. Raise it before the quarter-end invoice, so the quarterly true-up counts it.`,
          );
        }
        continue;
      }
      const missing = groups
        .map((g) => g.site)
        .filter((site) => !rows.some((r) => r.siteKey === siteKeyOf(site)));
      if (missing.length > 0) {
        throw new ConflictException(
          `${monthLabel(m)} has no invoice for ${missing.join(', ')}. Raise it before the quarter-end invoice, so the quarterly true-up counts it.`,
        );
      }
    }
  }

  private basisOf(
    month: string,
    terms: CommercialTerms,
    effectiveFrom: string | null,
    plan: StaffingPlan,
    excludedHeadcount: number,
    minimum: MinimumForMonth,
    parts: { from: string; days: number; revisionId: string | null }[],
  ): StaffingBasis {
    const percent = terms.model === 'MARKUP' || terms.model === 'COST_PLUS';
    return {
      month,
      model: terms.model,
      ratePaise: percent ? null : terms.feePaise,
      rateBasisPoints: percent ? terms.feeBasisPoints : null,
      feeBase: terms.feeBase,
      effectiveFrom,
      headcount: plan.headcount,
      excludedHeadcount,
      grossPaise: plan.grossPaise,
      employerContributionsPaise: plan.employerContributionsPaise,
      basePaise: plan.basePaise,
      serviceFeePaise: plan.serviceFeePaise,
      passThroughPaise: plan.passThroughPaise,
      adjustmentsPaise: plan.adjustmentsPaise,
      extrasCostPaise: plan.extrasCostPaise,
      extrasMarkupPaise: plan.extrasMarkupPaise,
      quarterTrueUpPaise: plan.quarterTrueUpPaise,
      // The sites priced at their own rate, as they were when raised (T-2074, D-2231).
      ...(plan.siteRates.length > 0 ? { siteRates: plan.siteRates } : {}),
      // A month split by a revision names every revision that priced a stretch of it (T-1017, D-1141).
      ...(parts.length > 1
        ? {
            rateParts: parts.map((p) => ({
              from: p.from,
              days: p.days,
              revisionId: p.revisionId,
            })),
          }
        : {}),
      minimum: plan.minimum && {
        minMonthlyPaise: plan.minimum.minMonthlyPaise,
        minHeadcount: plan.minimum.minHeadcount,
        commitmentHeads: plan.minimum.commitmentHeads,
        commitmentPaise: plan.minimum.commitmentPaise,
        topUpPaise: plan.minimum.topUpPaise,
        retainerPaise: plan.minimum.retainerPaise,
        exception: minimum.exception?.kind ?? null,
      },
    };
  }

  /**
   * Which people this invoice bills and how the month is split (D-405, D-406). A client billed one invoice for every
   * site bills every site; one billed per site names the site (400 without it or for a site nobody is billable at) and
   * gets the other sites' billed shares, so that only the invoice completing the month bills the minimum.
   */
  private async splitFor(
    client: {
      id: string;
      name: string;
      gstin: string | null;
      address: string | null;
    },
    terms: CommercialTerms,
    dto: StaffingInvoiceDto,
    monthFirst: string,
    monthGroups: StaffingGroup[],
    all: SiteRow[],
  ): Promise<{
    groups: StaffingGroup[];
    siteKey: string;
    siteSplit: SiteSplit | null;
    context: SplitContext;
  }> {
    const mode = await this.siteBilling.modeOf(client.id);
    const error = siteBillingError(terms.model, mode);
    if (error) throw new BadRequestException(error);
    const who = {
      id: client.id,
      name: client.name,
      gstin: client.gstin,
      address: client.address,
    };
    if (mode === 'CONSOLIDATED') {
      if (dto.site) {
        throw new BadRequestException(
          `${client.name} is billed one invoice for every site. Leave the site out.`,
        );
      }
      const state = await this.monthState(
        client.id,
        monthFirst,
        '',
        this.prisma,
      );
      return {
        groups: monthGroups,
        siteKey: '',
        siteSplit: null,
        context: {
          mode,
          site: null,
          siteKey: '',
          costCentre: null,
          details: null,
          state,
          sitesLeft: 0,
          billedUserIds: all.flatMap((r) => r.billedUserIds).sort(),
          extraScope: null,
          client: who,
        },
      };
    }
    if (!dto.site) {
      throw new BadRequestException('Choose the site to invoice.');
    }
    const siteKey = siteKeyOf(dto.site);
    const mine = monthGroups.find((g) => siteKeyOf(g.site) === siteKey);
    if (!mine) {
      throw new BadRequestException(
        `${client.name} has nobody to bill at ${dto.site} for ${monthLabel(monthFirst.slice(0, 7))}: nobody there has both a client-approved timesheet and a payslip.`,
      );
    }
    const [details, state] = await Promise.all([
      this.siteBilling.detailsFor(client.id, siteKey),
      this.monthState(client.id, monthFirst, siteKey, this.prisma),
    ]);
    // Everyone deployed this month counts, approved or not: a site whose people are not billable yet keeps the month
    // open, or the minimum would be billed on the first site and could never be given back (D-406).
    const { settles, sitesLeft } = monthSettledBy(
      siteKey,
      all.map((r) => r.key),
      state.siblings.map((x) => x.siteKey),
    );
    const mineRow = all.find((r) => r.key === siteKey);
    const billedUserIds = [...(mineRow?.billedUserIds ?? [])].sort();
    // A person on a live invoice of another site can not be billed again: a deployment's site text changed, or the
    // person moved, after that invoice was raised (D-406).
    for (const sibling of state.siblings) {
      const clash = billedUserIds.some((id) => sibling.userIds.includes(id));
      if (clash) {
        throw new ConflictException(
          `${dto.site} includes someone already billed on ${sibling.number} (${sibling.site}) for ${monthLabel(monthFirst.slice(0, 7))}. Void that invoice first, or correct the deployment sites.`,
        );
      }
    }
    const sum = (pick: (x: Sibling) => number) =>
      state.siblings.reduce((n, x) => n + pick(x), 0);
    return {
      groups: [mine],
      siteKey,
      siteSplit: {
        otherHeadcount: sum((x) => x.headcount),
        otherFeePaise: sum((x) => x.serviceFeePaise),
        billedCommitmentPaise: sum((x) => x.commitmentPaise),
        billedTopUpPaise: sum((x) => x.topUpPaise),
        settles,
      },
      context: {
        mode,
        site: mine.site,
        siteKey,
        costCentre: details?.costCentre ?? null,
        details,
        state,
        sitesLeft,
        billedUserIds,
        extraScope: {
          siteUserIds: new Set(mineRow?.userIds ?? []),
          monthUserIds: new Set(all.flatMap((r) => r.userIds)),
          settles,
        },
        client: {
          ...who,
          gstin: details?.gstin ?? client.gstin,
          address: details?.address ?? client.address,
        },
      },
    };
  }

  /** The month's sites, how the client is billed and which invoice already bills each (T-910, D-405). */
  async sites(
    caller: Caller,
    query: StaffingSitesQuery,
  ): Promise<StaffingSites> {
    const client = await this.invoices.clientForBilling(caller, query.clientId);
    const [mode, { all }, saved, live] = await Promise.all([
      this.siteBilling.modeOf(client.id),
      this.groups(client.id, query.month),
      this.siteBilling.allDetails(client.id),
      this.prisma.invoice.findMany({
        where: {
          clientId: client.id,
          kind: 'STAFFING',
          status: 'ISSUED',
          supplementary: false,
          billingMonth: toDbDate(`${query.month}-01`),
        },
        select: { id: true, number: true, site: true, siteKey: true },
      }),
    ]);
    const consolidated = live.find((r) => r.siteKey === '') ?? null;
    const rows = new Map(all.map((r) => [r.key, r]));
    // A site that was invoiced and has no one billable now still shows, with its invoice.
    for (const r of live) {
      if (r.siteKey !== '' && r.site && !rows.has(r.siteKey)) {
        rows.set(r.siteKey, {
          key: r.siteKey,
          site: r.site,
          headcount: 0,
          excluded: 0,
          userIds: [],
          billedUserIds: [],
        });
      }
    }
    const brief = (r: { id: string; number: string } | null | undefined) =>
      r ? { id: r.id, number: r.number } : null;
    return {
      mode,
      consolidatedInvoice: brief(consolidated),
      sites: [...rows.values()].map((r) => {
        const own = saved.find((d) => d.siteKey === r.key);
        return {
          site: r.site,
          headcount: r.headcount,
          excludedHeadcount: r.excluded,
          costCentre: own?.costCentre ?? null,
          gstin: own?.gstin ?? null,
          invoice: brief(consolidated ?? live.find((l) => l.siteKey === r.key)),
        };
      }),
    };
  }

  /**
   * The month's people on one client, by site, from the cost sheet's CTEs (D-316). A person counts when their main
   * deployment has a CLIENT_APPROVED timesheet for the month and they have a live monthly payslip; the rest are only counted
   * (`excluded`, by site key). Gross is salary plus benefits and adjustments, as the cost sheet adds them (D-307). Two
   * spellings of one site (`siteKeyOf`) are one group, so the sites of a split month add up to the one invoice's.
   */
  private async groups(
    clientId: string,
    month: string,
  ): Promise<{
    groups: StaffingGroup[];
    excluded: Map<string, number>;
    all: SiteRow[];
  }> {
    const first = toDbDate(`${month}-01`);
    const rows = await this.prisma.$queryRaw<RawGroup[]>(Prisma.sql`
      ${payrollCtes(month)},
      per AS (
        SELECT COALESCE(NULLIF(btrim(m."site"), ''), 'No site') AS "site",
          m."userId" AS "userId",
          (t."id" IS NOT NULL AND pay."userId" IS NOT NULL) AS "billable",
          COALESCE(pay."grossPaise" + pay."earningsPaise" - pay."unpaidLeavePaise", 0) AS "gross",
          COALESCE(pay."employerContributionsPaise", 0) AS "employer"
        FROM main m
        LEFT JOIN pay ON pay."userId" = m."userId"
        LEFT JOIN "deployment_timesheets" t
          ON t."deploymentId" = m."id" AND t."month" = ${first}::date AND t."status" = 'CLIENT_APPROVED'
        WHERE m."clientId" = ${clientId}
      )
      -- The shown spelling of a site written two ways is the lowest in byte order, not the database's
      -- collation, so every database shows the same one ("Pune" before "pune").
      SELECT MIN("site" COLLATE "C") AS "site",
        (COUNT(*) FILTER (WHERE "billable"))::int AS "headcount",
        (COUNT(*) FILTER (WHERE NOT "billable"))::int AS "excluded",
        COALESCE(array_agg("userId"::text), '{}')::text[] AS "userIds",
        COALESCE(array_agg("userId"::text) FILTER (WHERE "billable"), '{}')::text[] AS "billedUserIds",
        COALESCE(SUM("gross") FILTER (WHERE "billable"), 0)::bigint AS "grossPaise",
        COALESCE(SUM("employer") FILTER (WHERE "billable"), 0)::bigint AS "employerContributionsPaise"
      FROM per
      GROUP BY lower("site")
      ORDER BY lower("site")`);
    const merged = new Map<
      string,
      StaffingGroup & {
        key: string;
        excluded: number;
        userIds: string[];
        billedUserIds: string[];
      }
    >();
    for (const r of rows) {
      const key = siteKeyOf(r.site);
      const at = merged.get(key) ?? {
        key,
        site: r.site,
        headcount: 0,
        grossPaise: 0,
        employerContributionsPaise: 0,
        excluded: 0,
        userIds: [],
        billedUserIds: [],
      };
      at.headcount += Number(r.headcount);
      at.excluded += Number(r.excluded);
      at.userIds.push(...(r.userIds ?? []));
      at.billedUserIds.push(...(r.billedUserIds ?? []));
      at.grossPaise += Number(r.grossPaise);
      at.employerContributionsPaise += Number(r.employerContributionsPaise);
      merged.set(key, at);
    }
    const all = [...merged.values()];
    return {
      groups: all
        .filter((g) => g.headcount > 0)
        .map(({ site, headcount, grossPaise, employerContributionsPaise }) => ({
          site,
          headcount,
          grossPaise,
          employerContributionsPaise,
        })),
      excluded: new Map(all.map((g) => [g.key, g.excluded])),
      all: all.map(
        ({ key, site, headcount, excluded, userIds, billedUserIds }) => ({
          key,
          site,
          headcount,
          excluded,
          userIds,
          billedUserIds,
        }),
      ),
    };
  }
}
