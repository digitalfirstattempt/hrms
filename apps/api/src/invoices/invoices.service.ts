import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  GST_RATE_PERCENT,
  MAX_INVOICE_PAISE,
  type InvoiceStanding,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  billableJoiningScope,
  billableSubmissionScope,
  invoiceClientScope,
  invoiceScope,
} from '../common/data-scope.js';
import {
  addDays,
  fromDbDate,
  indiaDay,
  indiaDayRange,
  toDbDate,
} from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  BillableJoiningPage,
  BillableJoiningResponse,
} from './dto/billable-joining.response.js';
import type { CreateInvoiceDto } from './dto/create-invoice.dto.js';
import type {
  InvoicePage,
  InvoiceResponse,
  InvoiceSummary,
} from './dto/invoice.response.js';
import type { ListBillableJoiningsQuery } from './dto/list-billable-joinings.query.js';
import type { ListInvoicesQuery } from './dto/list-invoices.query.js';
import { invoiceCode } from './invoice-pdf.js';
import {
  defaultDueDate,
  gstSplit,
  isInterState,
  outstandingOf,
  standingOf,
} from './gst.js';

type Caller = Pick<SessionUser, 'id' | 'role'>;

const NOT_FOUND = 'This invoice was not found.';

/** `INV-0001`, `inv 12`, `0001` or `12` → the code number; anything else → `null`. */
function codeFromSearch(q: string): number | null {
  const match = /^(?:INV[-\s]?)?(\d{1,9})$/i.exec(q);
  return match?.[1] ? Number(match[1]) : null;
}

const DAY = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

/** `YYYY-MM-DD` as "12 Nov 2026" for a sentence. */
function sentenceDay(day: string): string {
  return DAY.format(toDbDate(day));
}

const SUMMARY_SELECT = {
  id: true,
  code: true,
  clientId: true,
  clientName: true,
  invoiceDate: true,
  dueDate: true,
  subtotalPaise: true,
  cgstPaise: true,
  sgstPaise: true,
  igstPaise: true,
  totalPaise: true,
  settledPaise: true,
  status: true,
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
  createdBy: { select: PERSON_SELECT },
  lines: {
    orderBy: [
      { joiningDate: 'asc' },
      { selectedOn: 'asc' },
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
    },
  },
  voided: {
    select: {
      reason: true,
      createdAt: true,
      voidedBy: { select: PERSON_SELECT },
    },
  },
} satisfies Prisma.InvoiceSelect;

type DetailRow = Prisma.InvoiceGetPayload<{ select: typeof DETAIL_SELECT }>;

/** Cash received and TDS withheld over an invoice's live payments. */
export type PaymentTotals = { receivedPaise: number; tdsPaise: number };

function toSummary(row: SummaryRow, today: string): InvoiceSummary {
  const invoiceDate = fromDbDate(row.invoiceDate) as string;
  const dueDate = fromDbDate(row.dueDate) as string;
  return {
    id: row.id,
    code: row.code,
    client: { id: row.clientId, name: row.clientName },
    invoiceDate,
    dueDate,
    subtotalPaise: row.subtotalPaise,
    cgstPaise: row.cgstPaise,
    sgstPaise: row.sgstPaise,
    igstPaise: row.igstPaise,
    totalPaise: row.totalPaise,
    settledPaise: row.settledPaise,
    outstandingPaise: outstandingOf(row),
    status: row.status,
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
    clientGstin: row.clientGstin,
    companyGstin: row.companyGstin,
    interState: row.interState,
    gstRatePercent: row.gstRatePercent,
    notes: row.notes,
    createdBy: row.createdBy,
    lines: row.lines.map((line) => ({
      ...line,
      joiningDate: fromDbDate(line.joiningDate),
      selectedOn: fromDbDate(line.selectedOn),
    })),
    voided: row.voided
      ? {
          reason: row.voided.reason,
          voidedBy: row.voided.voidedBy,
          voidedAt: row.voided.createdAt.toISOString(),
        }
      : null,
  };
}

/** The job and the client with what billing needs, on a joining and on a selected submission. */
const BILLING_REQUIREMENT_SELECT = {
  id: true,
  title: true,
  feePaise: true,
  clientId: true,
  client: {
    select: {
      id: true,
      name: true,
      gstin: true,
      feeModel: true,
      feePaise: true,
      billingDays: true,
    },
  },
} satisfies Prisma.RequirementSelect;

/** The invoice a joining or submission is on, if any (at most one live line: partial unique index). */
const LIVE_LINE_SELECT = {
  where: { archivedAt: null },
  select: { invoice: { select: { code: true } } },
} as const;

/** What billing a joining needs, with the client and job it was placed for. */
const JOINING_SELECT = {
  id: true,
  submissionId: true,
  joiningDate: true,
  submission: {
    select: {
      stage: true,
      archivedAt: true,
      candidate: { select: { id: true, name: true } },
      requirement: { select: BILLING_REQUIREMENT_SELECT },
      // A candidate already billed per selection (D-047) is not billed again on joining.
      invoiceLines: LIVE_LINE_SELECT,
    },
  },
  invoiceLines: LIVE_LINE_SELECT,
} satisfies Prisma.JoiningSelect;

type JoiningRow = Prisma.JoiningGetPayload<{ select: typeof JOINING_SELECT }>;

/**
 * What billing a selected candidate needs (D-047): the submission with its latest move to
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
  joining: { select: { invoiceLines: LIVE_LINE_SELECT } },
} satisfies Prisma.SubmissionSelect;

type SelectionRow = Prisma.SubmissionGetPayload<{
  select: typeof SELECTION_SELECT;
}>;

type BillingRequirement = JoiningRow['submission']['requirement'];

/** The fee a requirement is billed at: its own, else the client's (D-038). */
function requirementFee(requirement: BillingRequirement): number | null {
  return requirement.feePaise ?? requirement.client.feePaise;
}

/** The fee a joining is billed at: the requirement's own, else the client's (D-038). */
export function feeFor(row: JoiningRow): number | null {
  return requirementFee(row.submission.requirement);
}

/** The India day a submission was last moved to Selected, or null when it never was (D-047). */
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

/** The day a joining becomes billable: the joining date plus the client's billing days (none = 0). */
export function billableFrom(row: JoiningRow): string {
  return addDays(
    fromDbDate(row.joiningDate) as string,
    row.submission.requirement.client.billingDays ?? 0,
  );
}

/** Why a candidate cannot be invoiced for lack of a fee or the client's GSTIN, or null. */
function blockedReason(requirement: BillingRequirement): string | null {
  const { client } = requirement;
  const fee = requirementFee(requirement);
  if (fee === null) {
    return 'No fee is agreed. Set one on the requirement or the client.';
  }
  if (fee <= 0) return 'The agreed fee is zero.';
  if (!client.gstin) return `Add ${client.name}'s GSTIN on the client.`;
  return null;
}

/** The fields both kinds of billable item share. */
function billableCommon(
  candidate: { id: string; name: string },
  requirement: BillingRequirement,
) {
  return {
    candidate,
    requirement: { id: requirement.id, title: requirement.title },
    client: {
      id: requirement.client.id,
      name: requirement.client.name,
      billingDays: requirement.client.billingDays,
    },
    feePaise: requirementFee(requirement),
    blockedReason: blockedReason(requirement),
  };
}

function toBillable(row: JoiningRow): BillableJoiningResponse {
  const { candidate, requirement } = row.submission;
  return {
    feeModel: 'PER_JOINING',
    submissionId: row.submissionId,
    joiningId: row.id,
    joiningDate: fromDbDate(row.joiningDate),
    selectedOn: null,
    billableFrom: billableFrom(row),
    ...billableCommon(candidate, requirement),
  };
}

/** A listed selection has a stage-log row (the list needs one), so `selected` is never the fallback. */
function toBillableSelection(
  row: SelectionRow,
  today: string,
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
};

@Injectable()
export class InvoicesService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The `where` for each standing, the same order as `standingOf`: void; paid (settled = total);
   * overdue (not paid, due before today); part paid (some settled, not overdue); open (none settled,
   * not overdue). Settled is compared with the total column through Prisma's field references.
   */
  private standingWhere(
    standing: InvoiceStanding,
    today: string,
  ): Prisma.InvoiceWhereInput {
    const day = toDbDate(today);
    const total = this.prisma.invoice.fields.totalPaise;
    switch (standing) {
      case 'VOID':
        return { status: 'VOID' };
      case 'PAID':
        return { status: 'ISSUED', settledPaise: { equals: total } };
      case 'OVERDUE':
        return {
          status: 'ISSUED',
          settledPaise: { lt: total },
          dueDate: { lt: day },
        };
      case 'PART_PAID':
        return {
          status: 'ISSUED',
          settledPaise: { gt: 0, lt: total },
          dueDate: { gte: day },
        };
      case 'OPEN':
        return { status: 'ISSUED', settledPaise: 0, dueDate: { gte: day } };
    }
  }

  /** Cash received and TDS withheld over an invoice's live payments. */
  private async paymentTotals(invoiceId: string): Promise<PaymentTotals> {
    const sum = await this.prisma.payment.aggregate({
      where: { invoiceId, archivedAt: null },
      _sum: { amountPaise: true, tdsPaise: true },
    });
    return {
      receivedPaise: sum._sum.amountPaise ?? 0,
      tdsPaise: sum._sum.tdsPaise ?? 0,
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
    if (query.standing) {
      filters.push(this.standingWhere(query.standing, today));
    }
    if (query.outstanding) {
      filters.push({
        status: 'ISSUED',
        settledPaise: { lt: this.prisma.invoice.fields.totalPaise },
      });
    }
    if (query.from)
      filters.push({ invoiceDate: { gte: toDbDate(query.from) } });
    if (query.to) filters.push({ invoiceDate: { lte: toDbDate(query.to) } });
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      const code = codeFromSearch(query.q);
      filters.push({
        OR: [
          { clientName: contains },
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
    const issued: Prisma.InvoiceWhereInput = {
      AND: [where, { status: 'ISSUED' }],
    };
    const [rows, total, sum] = await this.prisma.$transaction([
      this.prisma.invoice.findMany({
        where,
        select: SUMMARY_SELECT,
        orderBy: [{ invoiceDate: 'desc' }, { code: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.invoice.count({ where }),
      this.prisma.invoice.aggregate({
        where: issued,
        _sum: { totalPaise: true, settledPaise: true },
      }),
    ]);
    const invoicedPaise = sum._sum.totalPaise ?? 0;
    return {
      items: rows.map((row) => toSummary(row, today)),
      total,
      page: query.page,
      pageSize: query.pageSize,
      invoicedPaise,
      outstandingPaise: invoicedPaise - (sum._sum.settledPaise ?? 0),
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
   * Candidates ready to be invoiced (D-038, D-047), never on a live invoice, and never billed one
   * way after the other (a submission on a live joining or selection line is left out of both).
   * - Per joining: stage Joined, the client billed per joining, joining date plus the client's
   *   billing days not after today (India; no billing days = at once).
   * - Per selection: stage Selected or Joined (a dropped candidate is not billed), the client billed
   *   per selection, and the India day of the latest move to Selected in the stage log plus the
   *   billing days not after today.
   * A finance view over `billableJoiningScope` and `billableSubmissionScope`; `joiningScope` and
   * `submissionScope` are untouched. The two kinds are never mixed on one invoice, so the list
   * shows the per-joining items first (oldest joining first) and then the per-selection ones
   * (longest unchanged first, which is the selection order since nothing else moves a selected
   * submission), and a page is cut across the two.
   */
  async billable(
    caller: Caller,
    query: ListBillableJoiningsQuery,
    now: Date = new Date(),
  ): Promise<BillableJoiningPage> {
    const today = indiaDay(now);
    // Prisma can't add a column to a date, so the maturity test is one clause per distinct value
    // of `billingDays` (at most 3,651: the DTO caps it at 3650).
    const periods = await this.prisma.client.groupBy({
      by: ['billingDays'],
      where: { billingDays: { not: null } },
    });
    const days = periods.flatMap(({ billingDays }) =>
      billingDays === null ? [] : [billingDays],
    );
    const joiningMatured: Prisma.JoiningWhereInput[] = [
      {
        joiningDate: { lte: toDbDate(today) },
        submission: { requirement: { client: { billingDays: null } } },
      },
      ...days.map((billingDays): Prisma.JoiningWhereInput => ({
        joiningDate: { lte: toDbDate(addDays(today, -billingDays)) },
        submission: { requirement: { client: { billingDays } } },
      })),
    ];
    // The latest move to Selected must be on or before the cutoff day: one such row, none later.
    const selectionMatured = [null, ...days].map(
      (billingDays): Prisma.SubmissionWhereInput => {
        const before = indiaDayRange(addDays(today, -(billingDays ?? 0))).lt;
        return {
          requirement: { client: { billingDays } },
          AND: [
            {
              stageChanges: {
                some: { toStage: 'SELECTED', createdAt: { lt: before } },
              },
            },
            {
              stageChanges: {
                none: { toStage: 'SELECTED', createdAt: { gte: before } },
              },
            },
          ],
        };
      },
    );
    const live = { archivedAt: null };
    const joiningFilters: Prisma.JoiningWhereInput[] = [
      billableJoiningScope(caller),
      {
        submission: {
          stage: 'JOINED',
          archivedAt: null,
          requirement: { client: { feeModel: 'PER_JOINING' } },
          invoiceLines: { none: live },
        },
      },
      { invoiceLines: { none: live } },
      { OR: joiningMatured },
    ];
    const selectionFilters: Prisma.SubmissionWhereInput[] = [
      billableSubmissionScope(caller),
      {
        archivedAt: null,
        stage: { in: ['SELECTED', 'JOINED'] },
        requirement: { client: { feeModel: 'PER_SELECTION' } },
      },
      { invoiceLines: { none: live } },
      {
        OR: [
          { joining: { is: null } },
          { joining: { invoiceLines: { none: live } } },
        ],
      },
      { OR: selectionMatured },
    ];
    if (query.clientId) {
      joiningFilters.push({
        submission: { requirement: { clientId: query.clientId } },
      });
      selectionFilters.push({ requirement: { clientId: query.clientId } });
    }
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      joiningFilters.push({
        OR: [
          { submission: { candidate: { name: contains } } },
          { submission: { requirement: { title: contains } } },
          { submission: { requirement: { client: { name: contains } } } },
        ],
      });
      selectionFilters.push({
        OR: [
          { candidate: { name: contains } },
          { requirement: { title: contains } },
          { requirement: { client: { name: contains } } },
        ],
      });
    }
    const joiningWhere: Prisma.JoiningWhereInput = { AND: joiningFilters };
    const selectionWhere: Prisma.SubmissionWhereInput = {
      AND: selectionFilters,
    };
    const { skip, take } = pageArgs(query);
    const page = await this.prisma.$transaction(async (tx) => {
      const joiningTotal = await tx.joining.count({ where: joiningWhere });
      const selectionTotal = await tx.submission.count({
        where: selectionWhere,
      });
      const joinings =
        skip < joiningTotal
          ? await tx.joining.findMany({
              where: joiningWhere,
              select: JOINING_SELECT,
              orderBy: [{ joiningDate: 'asc' }, { id: 'asc' }],
              skip,
              take,
            })
          : [];
      const room = take - joinings.length;
      const selections =
        room > 0 && selectionTotal > 0
          ? await tx.submission.findMany({
              where: selectionWhere,
              select: SELECTION_SELECT,
              orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
              skip: Math.max(0, skip - joiningTotal),
              take: room,
            })
          : [];
      return { joinings, selections, total: joiningTotal + selectionTotal };
    });
    return {
      items: [
        ...page.joinings.map(toBillable),
        ...page.selections.map((row) => toBillableSelection(row, today)),
      ],
      total: page.total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * The lines for joinings (D-038): every joining must have joined, be past its billing period, be
   * on no live invoice (nor its candidate on a live selection invoice) and have an agreed fee.
   */
  private async joiningLines(
    caller: Caller,
    client: { id: string },
    joiningIds: string[],
    today: string,
  ): Promise<RaiseLine[]> {
    const found = await this.prisma.joining.findMany({
      where: {
        AND: [{ id: { in: joiningIds } }, billableJoiningScope(caller)],
      },
      select: JOINING_SELECT,
    });
    const byId = new Map(found.map((row) => [row.id, row]));
    const rows = joiningIds.map((id) => {
      const row = byId.get(id);
      if (!row) throw new NotFoundException('A joining was not found.');
      return row;
    });

    return rows.map((row) => {
      const { candidate, requirement, stage, archivedAt } = row.submission;
      const name = candidate.name;
      if (requirement.clientId !== client.id) {
        throw new BadRequestException(
          `${name} was placed with another client. One invoice bills one client.`,
        );
      }
      if (stage !== 'JOINED' || archivedAt) {
        throw new BadRequestException(
          `${name} has not joined. Move them to Joined in the pipeline first.`,
        );
      }
      const from = billableFrom(row);
      if (from > today) {
        throw new BadRequestException(
          `${name} can be billed from ${sentenceDay(from)}, when the billing period ends.`,
        );
      }
      const fee = feeFor(row);
      if (fee === null) {
        throw new BadRequestException(
          `No fee is agreed for ${name}. Set one on the requirement or the client first.`,
        );
      }
      if (fee <= 0) {
        throw new BadRequestException(`The agreed fee for ${name} is zero.`);
      }
      const liveLine = row.invoiceLines[0] ?? row.submission.invoiceLines[0];
      if (liveLine) {
        throw new ConflictException(
          `${name} is already billed on ${invoiceCode(liveLine.invoice.code)}.`,
        );
      }
      return {
        joiningId: row.id,
        submissionId: null,
        candidateName: name,
        requirementTitle: requirement.title,
        joiningDate: row.joiningDate,
        selectedOn: null,
        feePaise: fee,
      };
    });
  }

  /**
   * The lines for selected candidates (D-047): every submission must be at Selected (or Joined
   * since), not archived, with a move to Selected in the stage log, be past its billing period
   * counted from the day of the latest such move, be on no live invoice (nor its joining) and have
   * an agreed fee.
   */
  private async selectionLines(
    caller: Caller,
    client: { id: string },
    submissionIds: string[],
    today: string,
  ): Promise<RaiseLine[]> {
    const found = await this.prisma.submission.findMany({
      where: {
        AND: [{ id: { in: submissionIds } }, billableSubmissionScope(caller)],
      },
      select: SELECTION_SELECT,
    });
    const byId = new Map(found.map((row) => [row.id, row]));
    const rows = submissionIds.map((id) => {
      const row = byId.get(id);
      if (!row) throw new NotFoundException('A candidate was not found.');
      return row;
    });

    return rows.map((row) => {
      const { candidate, requirement } = row;
      const name = candidate.name;
      if (requirement.clientId !== client.id) {
        throw new BadRequestException(
          `${name} was placed with another client. One invoice bills one client.`,
        );
      }
      const selected = selectedOn(row);
      if (
        selected === null ||
        row.archivedAt ||
        (row.stage !== 'SELECTED' && row.stage !== 'JOINED')
      ) {
        throw new BadRequestException(
          `${name} is not selected. Move them to Selected in the pipeline first.`,
        );
      }
      const from = selectionBillableFrom(row, selected);
      if (from > today) {
        throw new BadRequestException(
          `${name} can be billed from ${sentenceDay(from)}, when the billing period ends.`,
        );
      }
      const fee = requirementFee(requirement);
      if (fee === null) {
        throw new BadRequestException(
          `No fee is agreed for ${name}. Set one on the requirement or the client first.`,
        );
      }
      if (fee <= 0) {
        throw new BadRequestException(`The agreed fee for ${name} is zero.`);
      }
      const liveLine =
        row.invoiceLines[0] ?? row.joining?.invoiceLines[0] ?? undefined;
      if (liveLine) {
        throw new ConflictException(
          `${name} is already billed on ${invoiceCode(liveLine.invoice.code)}.`,
        );
      }
      return {
        joiningId: null,
        submissionId: row.id,
        candidateName: name,
        requirementTitle: requirement.title,
        joiningDate: null,
        selectedOn: toDbDate(selected),
        feePaise: fee,
      };
    });
  }

  /**
   * Raises an invoice for the given joinings (client billed per joining, D-038) or selected
   * candidates (client billed per selection, D-047) of one client. Every one must have reached its
   * stage, be past its billing period, be on no live invoice and have an agreed fee. The fee per
   * line is copied now (requirement fee, else client fee), GST is 18% on the subtotal, split
   * CGST + SGST within the client's state and IGST between states (first two digits of the GSTINs).
   * The invoice and its lines are written together; the partial unique indexes on live lines settle
   * a race (409).
   */
  async raise(
    caller: Caller,
    dto: CreateInvoiceDto,
    now: Date = new Date(),
  ): Promise<InvoiceResponse> {
    const today = indiaDay(now);
    const company = await this.prisma.companySettings.findFirst({
      select: { gstin: true },
    });
    if (!company) {
      throw new BadRequestException(
        "Set First Attempt's GSTIN and state before raising an invoice. The Owner can do this on the Invoices page.",
      );
    }
    const client = await this.prisma.client.findFirst({
      where: { AND: [{ id: dto.clientId }, invoiceClientScope(caller)] },
      select: { id: true, name: true, gstin: true, feeModel: true },
    });
    if (!client) throw new NotFoundException('This client was not found.');
    if (!client.gstin) {
      throw new BadRequestException(
        `Add ${client.name}'s GSTIN on the client before raising an invoice.`,
      );
    }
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

    const invoiceDate = dto.invoiceDate ?? today;
    if (invoiceDate > today) {
      throw new BadRequestException("The invoice date can't be in the future.");
    }
    const dueDate = dto.dueDate ?? defaultDueDate(invoiceDate);
    if (dueDate < invoiceDate) {
      throw new BadRequestException(
        "The due date can't be before the invoice date.",
      );
    }

    const lines =
      client.feeModel === 'PER_JOINING'
        ? await this.joiningLines(caller, client, joiningIds, today)
        : await this.selectionLines(caller, client, submissionIds, today);

    const subtotalPaise = lines.reduce((sum, line) => sum + line.feePaise, 0);
    const interState = isInterState(company.gstin, client.gstin);
    const gst = gstSplit(subtotalPaise, GST_RATE_PERCENT, interState);
    if (gst.totalPaise > MAX_INVOICE_PAISE) {
      throw new BadRequestException(
        'This invoice would be over ₹2.14 crore. Split the candidates over two invoices.',
      );
    }

    try {
      const row = await this.prisma.invoice.create({
        data: {
          clientId: client.id,
          clientName: client.name,
          clientGstin: client.gstin,
          companyGstin: company.gstin,
          interState,
          invoiceDate: toDbDate(invoiceDate),
          dueDate: toDbDate(dueDate),
          subtotalPaise,
          gstRatePercent: GST_RATE_PERCENT,
          cgstPaise: gst.cgstPaise,
          sgstPaise: gst.sgstPaise,
          igstPaise: gst.igstPaise,
          totalPaise: gst.totalPaise,
          notes: dto.notes ?? null,
          createdById: caller.id,
          lines: { create: lines },
        },
        select: DETAIL_SELECT,
      });
      return toResponse(row, today, { receivedPaise: 0, tdsPaise: 0 });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(
          'One of these candidates was just billed on another invoice. Refresh and try again.',
        );
      }
      throw error;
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
      select: { status: true },
    });
    if (!current) throw new NotFoundException(NOT_FOUND);
    if (current.status === 'VOID') {
      throw new ConflictException('This invoice is already void.');
    }
    await this.prisma.$transaction(async (tx) => {
      const at = new Date();
      // Row lock: Prisma can't express FOR UPDATE. Payments lock the same row (T-502).
      const [locked] = await tx.$queryRaw<{ settledPaise: number }[]>`
        SELECT "settledPaise" FROM "invoices" WHERE "id" = ${id} FOR UPDATE`;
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
    });
    return this.findOne(caller, id, now);
  }
}
