import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import {
  ignoredMinimumNote,
  MAX_INVOICE_LINES,
  isStaffingFeeModel,
  staffingExtraMarkup,
  type CommercialTerms,
} from '@fa/shared';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import {
  ClientBillingMinimumService,
  type MinimumForMonth,
} from '../clients/client-billing-minimum.service.js';
import { lockClient } from '../clients/lock-client.js';
import { FeeRevisionsService } from '../clients/fee-revisions.service.js';
import {
  indiaDay,
  monthEndOf,
  monthLabel,
  sentenceDay,
  toDbDate,
} from '../common/date-only.js';
import { payrollCtes, type Caller } from '../cost-sheet/cost-sheet-sql.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { InvoiceResponse } from './dto/invoice.response.js';
import type { StaffingInvoiceDto } from './dto/staffing-invoice.dto.js';
import type {
  StaffingInvoicePreview,
  StaffingPreviewExtra,
} from './dto/staffing-invoice.response.js';
import { gstSplit, isInterState } from './gst.js';
import { InvoicesService } from './invoices.service.js';
import { StaffingExtrasService } from './staffing-extras.service.js';
import {
  planStaffingLines,
  type StaffingExtraInput,
  type StaffingGroup,
  type StaffingPlan,
} from './staffing-invoice.js';
import type { StaffingBasis } from './staffing-basis.js';

/** The figures a month's invoice was built from: the same standing figures and the same live exception, or it is stale. */
function sameMinimum(a: MinimumForMonth, b: MinimumForMonth): boolean {
  return (
    a.effective.minMonthlyPaise === b.effective.minMonthlyPaise &&
    a.effective.minHeadcount === b.effective.minHeadcount &&
    (a.exception?.kind ?? null) === (b.exception?.kind ?? null)
  );
}

interface RawGroup {
  site: string;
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
  ) {}

  async preview(
    caller: Caller,
    dto: StaffingInvoiceDto,
    now: Date = new Date(),
  ): Promise<StaffingInvoicePreview> {
    const built = await this.build(caller, dto, now);
    return built.preview;
  }

  async raise(
    caller: Caller,
    dto: StaffingInvoiceDto,
    now: Date = new Date(),
  ): Promise<InvoiceResponse> {
    if (await this.settings.get('invoices.requireApproval')) {
      throw new ConflictException(
        'Invoices need approval before they are issued, and a staffing invoice can not go through a draft yet.',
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
      billedExtras,
    } = await this.build(caller, dto, now, true);
    if (preview.existingInvoice) throw this.alreadyBilled(preview);
    return this.invoices.issue(
      caller,
      {
        client,
        company,
        today: indiaDay(now),
        invoiceDate: preview.invoiceDate,
        dueDate: preview.dueDate,
        notes: dto.notes ?? null,
        conflict: this.alreadyBilled(preview).message,
        // An exception added or cancelled since the preview must not be missed: under the client lock (which every exception
        // write takes) the month's figures are read again and must be the ones the lines were built from (D-374).
        beforeWrite: async (tx) => {
          await lockClient(tx, client.id);
          const now = await this.minimums.forMonth(client.id, dto.month, tx);
          if (!sameMinimum(minimum, now)) {
            throw new ConflictException(
              'The minimum billing for this month changed while the invoice was being raised. Refresh and try again.',
            );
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
        })),
        extra: {
          kind: 'STAFFING',
          billingMonth: toDbDate(preview.billingMonth),
          feeRevisionId: revisionId,
          staffingBasis: basis as unknown as Prisma.InputJsonObject,
        },
      },
      async (tx, invoiceId) => {
        // Mark what the lines bill, in the invoice's own transaction: an amount cancelled or billed elsewhere since the
        // preview matches no row, and the whole raise rolls back (D-387).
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
  ): ConflictException {
    const existing = preview.existingInvoice;
    return new ConflictException(
      existing
        ? `${preview.client.name} already has staffing invoice ${existing.number} for ${monthLabel(preview.billingMonth.slice(0, 7))}. Void it first to raise another.`
        : `${preview.client.name} was just invoiced for ${monthLabel(preview.billingMonth.slice(0, 7))}. Refresh and try again.`,
    );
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
    const company = await this.invoices.companyForRaise();
    const client = await this.invoices.clientForBilling(caller, dto.clientId);
    if (!client.gstin) {
      throw new BadRequestException(
        `Add ${client.name}'s GSTIN on the client before raising an invoice.`,
      );
    }
    const { invoiceDate, dueDate } = await this.invoices.datesFor(
      client,
      dto,
      today,
    );

    const monthFirst = `${dto.month}-01`;
    const atFirst = await this.revisions.inForce(client.id, monthFirst);
    const atLast = await this.revisions.inForce(
      client.id,
      monthEndOf(monthFirst),
    );
    const found = atFirst ?? atLast;
    if (!found) {
      throw new BadRequestException(
        'No fee terms were in force in that month.',
      );
    }
    const { terms } = found;
    if (!isStaffingFeeModel(terms.model)) {
      throw new BadRequestException(
        `Set a payroll staffing fee model for ${client.name} first.`,
      );
    }

    const { groups, excludedHeadcount } = await this.groups(
      client.id,
      dto.month,
    );
    if (groups.length === 0) {
      throw new BadRequestException(
        `${client.name} has no approved cost for ${monthLabel(dto.month)}: nobody has both a client-approved timesheet and a payslip.`,
      );
    }
    // A raise on a month that already has its invoice is 409 naming it, before the chosen amounts are checked (they are
    // billed on that invoice, so they would otherwise read as unavailable).
    if (raising) {
      const live = await this.prisma.invoice.findFirst({
        where: {
          clientId: client.id,
          kind: 'STAFFING',
          status: 'ISSUED',
          billingMonth: toDbDate(monthFirst),
        },
        select: { id: true, number: true },
      });
      if (live) {
        throw this.alreadyBilled({
          client: { id: client.id, name: client.name },
          billingMonth: monthFirst,
          existingInvoice: live,
        });
      }
    }
    const adjustments = dto.adjustments ?? [];
    const { available, billed: billedExtras } = await this.pickExtras(
      client.id,
      dto,
      raising,
    );
    // Minimum billing is the client's, for this month, with any exception (D-372 to D-374); the figures are copied into the basis below.
    const minimum = await this.minimums.forMonth(client.id, dto.month);
    const plan = planStaffingLines(
      terms,
      dto.month,
      groups,
      adjustments,
      minimum.effective,
      billedExtras,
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

    const gstRatePercent = Number(
      await this.settings.get('invoices.gstRatePercent'),
    );
    const interState = isInterState(company.gstin, client.gstin);
    const gst = gstSplit(plan.subtotalPaise, gstRatePercent, interState);
    const existing = await this.prisma.invoice.findFirst({
      where: {
        clientId: client.id,
        kind: 'STAFFING',
        status: 'ISSUED',
        billingMonth: toDbDate(monthFirst),
      },
      select: { id: true, number: true },
    });
    const basis = this.basisOf(
      dto.month,
      terms,
      found.effectiveFrom,
      plan,
      excludedHeadcount,
      minimum,
    );
    const includedIds = new Set(billedExtras.map((e) => e.id));
    const preview: StaffingInvoicePreview = {
      client: { id: client.id, name: client.name },
      billingMonth: monthFirst,
      invoiceDate,
      dueDate,
      basis,
      lines: plan.lines,
      availableExtras: available.map((e) => ({
        ...e,
        employeeName: e.employeeName,
        billedPaise: e.costPaise + staffingExtraMarkup(e.costPaise, e),
        included: includedIds.has(e.id),
      })),
      subtotalPaise: plan.subtotalPaise,
      gstRatePercent,
      interState,
      cgstPaise: gst.cgstPaise,
      sgstPaise: gst.sgstPaise,
      igstPaise: gst.igstPaise,
      totalPaise: gst.totalPaise,
      existingInvoice: existing,
      warning:
        [
          this.revisionWarning(atFirst, atLast),
          ignoredMinimumNote(terms.model, minimum.standing),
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
      billedExtras,
    };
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
  ): Promise<{
    available: (StaffingExtraInput & StaffingPreviewExtra)[];
    billed: StaffingExtraInput[];
  }> {
    const toInput = (
      r: Awaited<ReturnType<StaffingExtrasService['billable']>>[number],
    ) => ({
      id: r.id,
      kind: r.kind,
      description: r.description,
      employeeName: r.employee?.name ?? null,
      costPaise: r.costPaise,
      treatment: r.treatment,
      markupBasisPoints: r.markupBasisPoints,
      billedPaise: 0,
      included: false,
    });
    const available = (
      await this.extras.billable(
        clientId,
        dto.month,
        this.prisma,
        MAX_INVOICE_LINES,
      )
    ).map(toInput);
    if (!dto.extraIds) {
      if (raising && available.length > 0) {
        throw new BadRequestException(
          'Say which approved amounts to bill (extraIds), as the preview shows them.',
        );
      }
      return { available, billed: available };
    }
    const chosen = (
      await this.extras.billable(
        clientId,
        dto.month,
        this.prisma,
        undefined,
        dto.extraIds,
      )
    ).map(toInput);
    if (chosen.length !== dto.extraIds.length) {
      throw new BadRequestException(
        'One of the chosen amounts is not approved by the client for this month, or is already billed.',
      );
    }
    const order = new Map(dto.extraIds.map((id, i) => [id, i]));
    chosen.sort((x, y) => (order.get(x.id) ?? 0) - (order.get(y.id) ?? 0));
    return { available, billed: chosen };
  }

  /** The whole month is priced on the first day's terms (D-349, T-1017): say so when a revision starts inside the month. */
  private revisionWarning(
    atFirst: { revisionId: string | null; effectiveFrom: string | null } | null,
    atLast: { revisionId: string | null; effectiveFrom: string | null } | null,
  ): string | null {
    if (!atFirst || !atLast || atFirst.revisionId === atLast.revisionId) {
      return null;
    }
    const day = (d: string | null) => (d ? sentenceDay(d) : 'the start');
    return `The fee terms changed during this month (in force from ${day(atFirst.effectiveFrom)}, then from ${day(atLast.effectiveFrom)}). The whole month is priced on the first set.`;
  }

  private basisOf(
    month: string,
    terms: CommercialTerms,
    effectiveFrom: string | null,
    plan: StaffingPlan,
    excludedHeadcount: number,
    minimum: MinimumForMonth,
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
      minimum: plan.minimum && {
        minMonthlyPaise: plan.minimum.minMonthlyPaise,
        minHeadcount: plan.minimum.minHeadcount,
        commitmentHeads: plan.minimum.commitmentHeads,
        commitmentPaise: plan.minimum.commitmentPaise,
        topUpPaise: plan.minimum.topUpPaise,
        exception: minimum.exception?.kind ?? null,
      },
    };
  }

  /**
   * The month's people on one client, by site, from the cost sheet's CTEs (D-316). A person counts when their main
   * deployment has a CLIENT_APPROVED timesheet for the month and they have a live monthly payslip; the rest are only counted
   * (`excludedHeadcount`). Gross is salary plus benefits and adjustments, as the cost sheet adds them (D-307).
   */
  private async groups(
    clientId: string,
    month: string,
  ): Promise<{ groups: StaffingGroup[]; excludedHeadcount: number }> {
    const first = toDbDate(`${month}-01`);
    const rows = await this.prisma.$queryRaw<RawGroup[]>(Prisma.sql`
      ${payrollCtes(month)},
      per AS (
        SELECT COALESCE(NULLIF(btrim(m."site"), ''), 'No site') AS "site",
          (t."id" IS NOT NULL AND pay."userId" IS NOT NULL) AS "billable",
          COALESCE(pay."grossPaise" + pay."earningsPaise" - pay."unpaidLeavePaise", 0) AS "gross",
          COALESCE(pay."employerContributionsPaise", 0) AS "employer"
        FROM main m
        LEFT JOIN pay ON pay."userId" = m."userId"
        LEFT JOIN "deployment_timesheets" t
          ON t."deploymentId" = m."id" AND t."month" = ${first}::date AND t."status" = 'CLIENT_APPROVED'
        WHERE m."clientId" = ${clientId}
      )
      SELECT MIN("site") AS "site",
        (COUNT(*) FILTER (WHERE "billable"))::int AS "headcount",
        (COUNT(*) FILTER (WHERE NOT "billable"))::int AS "excluded",
        COALESCE(SUM("gross") FILTER (WHERE "billable"), 0)::bigint AS "grossPaise",
        COALESCE(SUM("employer") FILTER (WHERE "billable"), 0)::bigint AS "employerContributionsPaise"
      FROM per
      GROUP BY lower("site")
      ORDER BY lower("site")`);
    return {
      groups: rows
        .filter((r) => Number(r.headcount) > 0)
        .map((r) => ({
          site: r.site,
          headcount: Number(r.headcount),
          grossPaise: Number(r.grossPaise),
          employerContributionsPaise: Number(r.employerContributionsPaise),
        })),
      excludedHeadcount: rows.reduce((n, r) => n + Number(r.excluded), 0),
    };
  }
}
