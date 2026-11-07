import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  PLATFORM_AGENCY_ID,
  PLATFORM_GST_RATE_PERCENT,
  PLATFORM_INVOICE_DUE_DAYS,
  panOfGstin,
  type PlatformTransactionKind,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { isPlatformOperator } from '../common/agency.js';
import {
  addDays,
  fromDbDate,
  indiaDay,
  toDbDate,
} from '../common/date-only.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { amountInWords } from '../invoices/amount-in-words.js';
import { outstandingOf, standingOf } from '../invoices/gst.js';
import { financialYearOf } from '../invoices/invoice-number.js';
import { formatRupees } from '../payments/rupees.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  ListPlatformBillingByAgencyQuery,
  ListPlatformInvoicesForPlatformQuery,
  ListPlatformInvoicesQuery,
  RecordPlatformPaymentDto,
  UpdateBillingDetailsDto,
  UpdateSellerProfileDto,
} from './dto/platform-billing.dto.js';
import type {
  BillingDetailsResponse,
  BillingSummaryResponse,
  IssuedPlatformInvoiceResponse,
  PlatformBillingAgencyPage,
  PlatformCreditNotePage,
  PlatformInvoicePage,
  PlatformInvoiceResponse,
  PlatformPaymentPage,
  PlatformPaymentResponse,
  PlatformTransactionPage,
  SellerProfileResponse,
} from './dto/platform-billing.response.js';
import {
  placeOfSupplyName,
  platformCreditNoteNumber,
  platformInvoiceNumber,
  prorate,
  platformTax,
  supplyOf,
} from './platform-billing-rules.js';
import { PlatformInvoiceNoticesService } from './platform-invoice-notices.service.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId' | 'platformAdmin'>;

const NOT_PLATFORM = 'You do not have permission to do this.';
const NO_INVOICE = 'This invoice was not found.';

const INVOICE_SELECT = {
  id: true,
  code: true,
  number: true,
  agencyId: true,
  planName: true,
  interval: true,
  periodStart: true,
  periodEnd: true,
  invoiceDate: true,
  dueDate: true,
  sellerName: true,
  sellerGstin: true,
  sellerAddress: true,
  sellerPan: true,
  sacCode: true,
  placeOfSupply: true,
  buyerName: true,
  buyerGstin: true,
  buyerAddress: true,
  interState: true,
  subtotalPaise: true,
  gstRatePercent: true,
  cgstPaise: true,
  sgstPaise: true,
  igstPaise: true,
  totalPaise: true,
  totalInWords: true,
  status: true,
  voidedAt: true,
  voidReason: true,
  createdAt: true,
  agency: { select: { name: true } },
  issuedBy: { select: { name: true } },
  payments: { where: { reversedAt: null }, select: { amountPaise: true } },
} satisfies Prisma.PlatformInvoiceSelect;

type InvoiceRow = Prisma.PlatformInvoiceGetPayload<{
  select: typeof INVOICE_SELECT;
}>;

const PAYMENT_SELECT = {
  id: true,
  code: true,
  invoiceId: true,
  agencyId: true,
  amountPaise: true,
  receivedOn: true,
  method: true,
  reference: true,
  notes: true,
  reversedAt: true,
  reversalReason: true,
  createdAt: true,
  invoice: { select: { number: true } },
  agency: { select: { name: true } },
  recordedBy: { select: { name: true } },
} satisfies Prisma.PlatformPaymentSelect;

const TRANSACTION_SELECT = {
  id: true,
  kind: true,
  agencyId: true,
  invoiceId: true,
  amountPaise: true,
  note: true,
  createdAt: true,
  agency: { select: { name: true } },
  invoice: { select: { number: true } },
  payment: { select: { code: true } },
  actor: { select: { name: true } },
} satisfies Prisma.PlatformTransactionSelect;

function toInvoice(row: InvoiceRow, today: string): PlatformInvoiceResponse {
  const paidPaise = row.payments.reduce((sum, p) => sum + p.amountPaise, 0);
  const dueDate = fromDbDate(row.dueDate);
  const base = {
    status: row.status,
    dueDate,
    totalPaise: row.totalPaise,
    settledPaise: paidPaise,
  };
  return {
    id: row.id,
    code: row.code,
    number: row.number,
    agencyId: row.agencyId,
    agencyName: row.agency.name,
    planName: row.planName,
    interval: row.interval,
    periodStart: row.periodStart.toISOString(),
    periodEnd: row.periodEnd.toISOString(),
    invoiceDate: fromDbDate(row.invoiceDate),
    dueDate,
    sellerName: row.sellerName,
    sellerGstin: row.sellerGstin,
    sellerAddress: row.sellerAddress,
    sellerPan: row.sellerPan,
    sacCode: row.sacCode,
    placeOfSupply: row.placeOfSupply,
    buyerName: row.buyerName,
    buyerGstin: row.buyerGstin,
    buyerAddress: row.buyerAddress,
    interState: row.interState,
    subtotalPaise: row.subtotalPaise,
    gstRatePercent: row.gstRatePercent,
    cgstPaise: row.cgstPaise,
    sgstPaise: row.sgstPaise,
    igstPaise: row.igstPaise,
    totalPaise: row.totalPaise,
    totalInWords: row.totalInWords,
    status: row.status,
    standing: standingOf(base, today),
    paidPaise,
    outstandingPaise: outstandingOf(base),
    voidedAt: row.voidedAt?.toISOString() ?? null,
    voidReason: row.voidReason,
    issuedAt: row.createdAt.toISOString(),
    issuedByName: row.issuedBy?.name ?? null,
  };
}

function toPayment(
  row: Prisma.PlatformPaymentGetPayload<{ select: typeof PAYMENT_SELECT }>,
): PlatformPaymentResponse {
  return {
    id: row.id,
    code: row.code,
    invoiceId: row.invoiceId,
    invoiceNumber: row.invoice.number,
    agencyId: row.agencyId,
    agencyName: row.agency.name,
    amountPaise: row.amountPaise,
    receivedOn: fromDbDate(row.receivedOn),
    method: row.method,
    reference: row.reference,
    notes: row.notes,
    recordedByName: row.recordedBy.name,
    reversedAt: row.reversedAt?.toISOString() ?? null,
    reversalReason: row.reversalReason,
    createdAt: row.createdAt.toISOString(),
  };
}

/** `where` fragment that limits to one agency; the platform's own reads pass `{}`. */
type Scope = { agencyId?: string };

function assertPlatform(caller: Caller): void {
  if (!isPlatformOperator(caller)) throw new ForbiddenException(NOT_PLATFORM);
}

/**
 * Platform billing (T-825, F-092, D-740). The platform invoices an agency for a subscription period, a platform operator
 * records the money by hand (no gateway: a gateway would call `recordPayment` the same way) and every step is kept in
 * `platform_transactions`. Reads take a `Scope`: the agency's own endpoints pass the caller's agency (never an id from the
 * request), the platform's endpoints start with `assertPlatform` (Owner of the bootstrap agency; anyone else is 403 before any
 * query) and may name an agency. Every write locks the invoice row `FOR UPDATE`, checks under the lock, and writes the row and
 * its transaction row in one transaction.
 */
@Injectable()
export class PlatformBillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notices: PlatformInvoiceNoticesService,
  ) {}

  // ---- issuing --------------------------------------------------------------------------------------------------

  /**
   * Bills the agency's current subscription period. The one place an invoice is made: the operator's action and the
   * renewal seam in `SubscriptionsService.processDue` both call it. Idempotent per (agency, period): a period with a live
   * invoice returns that invoice and `created: false`; a void one frees the period. The subscription row is locked first, so a
   * renewal and an operator acting together issue once. `issuedById` is null when the system does it.
   */
  async issueForPeriod(
    agencyId: string,
    issuedById: string | null,
    now: Date = new Date(),
  ): Promise<IssuedPlatformInvoiceResponse> {
    const today = indiaDay(now);
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "agency_subscriptions" WHERE "agencyId" = ${agencyId} FOR UPDATE`;
      const sub = await tx.agencySubscription.findFirst({
        where: { agencyId },
        select: {
          id: true,
          status: true,
          interval: true,
          pricePaise: true,
          currentPeriodStart: true,
          currentPeriodEnd: true,
          plan: { select: { name: true } },
          agency: {
            select: {
              name: true,
              billingName: true,
              billingGstin: true,
              billingAddress: true,
            },
          },
        },
      });
      if (!sub) throw new NotFoundException('This agency has no subscription.');
      const existing = await tx.platformInvoice.findFirst({
        where: {
          agencyId,
          periodStart: sub.currentPeriodStart,
          periodEnd: sub.currentPeriodEnd,
          status: 'ISSUED',
        },
        select: INVOICE_SELECT,
      });
      if (existing) {
        return { invoice: toInvoice(existing, today), created: false };
      }
      if (sub.status !== 'ACTIVE') {
        throw new ConflictException(
          sub.status === 'TRIALING'
            ? 'The agency is on its free trial, so there is nothing to bill yet.'
            : 'The subscription is not active, so there is nothing to bill.',
        );
      }
      if (sub.pricePaise <= 0) {
        throw new ConflictException(
          'This period costs nothing, so there is nothing to bill.',
        );
      }
      // The platform's own seller details are their own profile, apart from the platform agency's client-billing company
      // settings (T-1584, D-816).
      const company = await tx.platformSellerProfile.findUnique({
        where: { agencyId: PLATFORM_AGENCY_ID },
        select: {
          gstin: true,
          legalName: true,
          address: true,
          sacCode: true,
        },
      });
      if (!company) {
        throw new ConflictException(
          'Set the seller details in Platform billing before issuing platform invoices.',
        );
      }
      const supply = supplyOf(company.gstin, sub.agency.billingGstin);
      if (!supply) {
        throw new ConflictException(
          'The seller GSTIN or the agency billing GSTIN does not start with a GST state code.',
        );
      }
      const tax = platformTax(sub.pricePaise, supply.interState);
      const financialYear = financialYearOf(today);
      const seq = await this.nextSeq(tx, financialYear);
      const number = platformInvoiceNumber(financialYear, seq);
      const created = await tx.platformInvoice.create({
        data: {
          financialYear,
          seq,
          number,
          agencyId,
          subscriptionId: sub.id,
          planName: sub.plan.name,
          interval: sub.interval,
          periodStart: sub.currentPeriodStart,
          periodEnd: sub.currentPeriodEnd,
          invoiceDate: toDbDate(today),
          dueDate: toDbDate(addDays(today, PLATFORM_INVOICE_DUE_DAYS)),
          sellerName: company.legalName,
          sellerGstin: company.gstin,
          sellerAddress: company.address,
          sellerPan: panOfGstin(company.gstin),
          sacCode: company.sacCode,
          placeOfSupply: supply.placeOfSupply,
          buyerName: sub.agency.billingName ?? sub.agency.name,
          buyerGstin: sub.agency.billingGstin,
          buyerAddress: sub.agency.billingAddress,
          interState: supply.interState,
          subtotalPaise: sub.pricePaise,
          gstRatePercent: PLATFORM_GST_RATE_PERCENT,
          cgstPaise: tax.cgstPaise,
          sgstPaise: tax.sgstPaise,
          igstPaise: tax.igstPaise,
          totalPaise: tax.totalPaise,
          totalInWords: amountInWords(tax.totalPaise),
          issuedById,
        },
        select: { id: true },
      });
      await this.transaction(tx, {
        agencyId,
        kind: 'INVOICE_ISSUED',
        invoiceId: created.id,
        amountPaise: tax.totalPaise,
        actorId: issuedById,
      });
      const row = await tx.platformInvoice.findFirstOrThrow({
        where: { id: created.id },
        select: INVOICE_SELECT,
      });
      return { invoice: toInvoice(row, today), created: true };
    });
    // T-1581, D-845: tell the Owners once the invoice is committed; never fails the issue.
    if (result.created) await this.notices.issued(result.invoice);
    return result;
  }

  /** The platform operator's action: bill an agency's current period. */
  async issue(
    caller: Caller,
    agencyId: string,
    now: Date = new Date(),
  ): Promise<IssuedPlatformInvoiceResponse> {
    assertPlatform(caller);
    return this.issueForPeriod(agencyId, caller.id, now);
  }

  // ---- credit notes ---------------------------------------------------------------------------------------------

  /**
   * Credits the unused days of a billed period (T-1580, D-862). `SubscriptionsService.change` calls it inside its own
   * transaction, with the subscription row already locked, before an upgrade replaces the period. The invoice is the live
   * one of exactly that period; none (a trial, a period nobody billed), a day-less credit or an invoice already credited
   * gives no note. The tax is the invoice's own split worked out again on the credited amount, and the note takes its number
   * from its own gapless series. Returns the note's total in paise, 0 for none.
   */
  async creditUnusedIn(
    tx: Prisma.TransactionClient,
    sub: { id: string; agencyId: string; periodStart: Date; periodEnd: Date },
    createdById: string | null,
    now: Date,
  ): Promise<number> {
    const invoice = await tx.platformInvoice.findFirst({
      where: {
        agencyId: sub.agencyId,
        periodStart: sub.periodStart,
        periodEnd: sub.periodEnd,
        status: 'ISSUED',
      },
      select: {
        id: true,
        number: true,
        subtotalPaise: true,
        interState: true,
        creditNotes: { select: { id: true } },
      },
    });
    if (!invoice || invoice.creditNotes.length > 0) return 0;
    const share = prorate(
      invoice.subtotalPaise,
      sub.periodStart,
      sub.periodEnd,
      now,
    );
    if (share.creditPaise <= 0) return 0;
    const tax = platformTax(share.creditPaise, invoice.interState);
    const today = indiaDay(now);
    const financialYear = financialYearOf(today);
    const seq = await this.nextCreditSeq(tx, financialYear);
    await tx.platformCreditNote.create({
      data: {
        financialYear,
        seq,
        number: platformCreditNoteNumber(financialYear, seq),
        agencyId: sub.agencyId,
        subscriptionId: sub.id,
        invoiceId: invoice.id,
        noteDate: toDbDate(today),
        unusedDays: share.unusedDays,
        totalDays: share.totalDays,
        subtotalPaise: share.creditPaise,
        cgstPaise: tax.cgstPaise,
        sgstPaise: tax.sgstPaise,
        igstPaise: tax.igstPaise,
        totalPaise: tax.totalPaise,
        totalInWords: amountInWords(tax.totalPaise),
        reason: `Plan upgrade: ${share.unusedDays} of ${share.totalDays} days of ${invoice.number} unused.`,
        createdById,
      },
    });
    return tax.totalPaise;
  }

  async listCreditNotes(
    scope: Scope,
    query: PaginationQuery & { agencyId?: string },
  ): Promise<PlatformCreditNotePage> {
    const filters: Prisma.PlatformCreditNoteWhereInput[] = [scope];
    if (query.agencyId) filters.push({ agencyId: query.agencyId });
    const where: Prisma.PlatformCreditNoteWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction(
      async (tx) =>
        Promise.all([
          tx.platformCreditNote.findMany({
            where,
            select: {
              id: true,
              code: true,
              number: true,
              agencyId: true,
              agency: { select: { name: true } },
              invoiceId: true,
              invoice: { select: { number: true } },
              noteDate: true,
              unusedDays: true,
              totalDays: true,
              subtotalPaise: true,
              cgstPaise: true,
              sgstPaise: true,
              igstPaise: true,
              totalPaise: true,
              totalInWords: true,
              reason: true,
              createdAt: true,
            },
            orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
            ...pageArgs(query),
          }),
          tx.platformCreditNote.count({ where }),
        ]),
      READ_TRANSACTION,
    );
    return {
      items: rows.map((row) => ({
        id: row.id,
        code: `PCN-${String(row.code).padStart(4, '0')}`,
        number: row.number,
        agencyId: row.agencyId,
        agencyName: row.agency.name,
        invoiceId: row.invoiceId,
        invoiceNumber: row.invoice.number,
        noteDate: fromDbDate(row.noteDate),
        unusedDays: row.unusedDays,
        totalDays: row.totalDays,
        subtotalPaise: row.subtotalPaise,
        cgstPaise: row.cgstPaise,
        sgstPaise: row.sgstPaise,
        igstPaise: row.igstPaise,
        totalPaise: row.totalPaise,
        totalInWords: row.totalInWords,
        reason: row.reason,
        createdAt: row.createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async listAllCreditNotes(
    caller: Caller,
    query: ListPlatformBillingByAgencyQuery,
  ): Promise<PlatformCreditNotePage> {
    assertPlatform(caller);
    return this.listCreditNotes({}, query);
  }

  private async nextCreditSeq(
    tx: Prisma.TransactionClient,
    financialYear: string,
  ): Promise<number> {
    const [row] = await tx.$queryRaw<{ lastSeq: number }[]>`
      INSERT INTO "platform_credit_note_series" ("financialYear", "lastSeq", "updatedAt")
      VALUES (${financialYear}, 1, CURRENT_TIMESTAMP)
      ON CONFLICT ("financialYear")
      DO UPDATE SET "lastSeq" = "platform_credit_note_series"."lastSeq" + 1, "updatedAt" = CURRENT_TIMESTAMP
      RETURNING "lastSeq"`;
    if (!row) throw new Error('The credit note counter returned no number.');
    return row.lastSeq;
  }

  // ---- reads ----------------------------------------------------------------------------------------------------

  async listInvoices(
    scope: Scope,
    query: ListPlatformInvoicesQuery & { agencyId?: string },
    now: Date = new Date(),
  ): Promise<PlatformInvoicePage> {
    const filters: Prisma.PlatformInvoiceWhereInput[] = [scope];
    if (query.agencyId) filters.push({ agencyId: query.agencyId });
    if (query.status) filters.push({ status: query.status });
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      filters.push({
        OR: [{ number: contains }, { agency: { name: contains } }],
      });
    }
    const where: Prisma.PlatformInvoiceWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction(
      async (tx) =>
        Promise.all([
          tx.platformInvoice.findMany({
            where,
            select: INVOICE_SELECT,
            orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
            ...pageArgs(query),
          }),
          tx.platformInvoice.count({ where }),
        ]),
      READ_TRANSACTION,
    );
    const today = indiaDay(now);
    return {
      items: rows.map((row) => toInvoice(row, today)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Platform list: every agency. */
  async listAllInvoices(
    caller: Caller,
    query: ListPlatformInvoicesForPlatformQuery,
  ): Promise<PlatformInvoicePage> {
    assertPlatform(caller);
    return this.listInvoices({}, query);
  }

  async getInvoice(
    scope: Scope,
    id: string,
    now: Date = new Date(),
  ): Promise<PlatformInvoiceResponse> {
    const row = await this.prisma.platformInvoice.findFirst({
      where: { AND: [{ id }, scope] },
      select: INVOICE_SELECT,
    });
    if (!row) throw new NotFoundException(NO_INVOICE);
    return toInvoice(row, indiaDay(now));
  }

  async getAnyInvoice(
    caller: Caller,
    id: string,
  ): Promise<PlatformInvoiceResponse> {
    assertPlatform(caller);
    return this.getInvoice({}, id);
  }

  async listPayments(
    scope: Scope,
    query: PaginationQuery & { agencyId?: string },
  ): Promise<PlatformPaymentPage> {
    const filters: Prisma.PlatformPaymentWhereInput[] = [scope];
    if (query.agencyId) filters.push({ agencyId: query.agencyId });
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      filters.push({
        OR: [{ reference: contains }, { invoice: { number: contains } }],
      });
    }
    const where: Prisma.PlatformPaymentWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction(
      async (tx) =>
        Promise.all([
          tx.platformPayment.findMany({
            where,
            select: PAYMENT_SELECT,
            orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
            ...pageArgs(query),
          }),
          tx.platformPayment.count({ where }),
        ]),
      READ_TRANSACTION,
    );
    return {
      items: rows.map(toPayment),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async listAllPayments(
    caller: Caller,
    query: ListPlatformBillingByAgencyQuery,
  ): Promise<PlatformPaymentPage> {
    assertPlatform(caller);
    return this.listPayments({}, query);
  }

  async listTransactions(
    scope: Scope,
    query: PaginationQuery & { agencyId?: string },
  ): Promise<PlatformTransactionPage> {
    const filters: Prisma.PlatformTransactionWhereInput[] = [scope];
    if (query.agencyId) filters.push({ agencyId: query.agencyId });
    const where: Prisma.PlatformTransactionWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction(
      async (tx) =>
        Promise.all([
          tx.platformTransaction.findMany({
            where,
            select: TRANSACTION_SELECT,
            orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
            ...pageArgs(query),
          }),
          tx.platformTransaction.count({ where }),
        ]),
      READ_TRANSACTION,
    );
    return {
      items: rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        agencyId: row.agencyId,
        agencyName: row.agency.name,
        invoiceId: row.invoiceId,
        invoiceNumber: row.invoice.number,
        paymentCode: row.payment?.code ?? null,
        amountPaise: row.amountPaise,
        note: row.note,
        actorName: row.actor?.name ?? null,
        createdAt: row.createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async listAllTransactions(
    caller: Caller,
    query: ListPlatformBillingByAgencyQuery,
  ): Promise<PlatformTransactionPage> {
    assertPlatform(caller);
    return this.listTransactions({}, query);
  }

  /** What the agency owes, worked out in the database over its live invoices. */
  async summary(
    agencyId: string,
    now: Date = new Date(),
  ): Promise<BillingSummaryResponse> {
    const today = indiaDay(now);
    const [row] = await this.prisma.$queryRaw<
      {
        total: bigint;
        paid: bigint;
        open: number;
        overdue: bigint;
      }[]
    >`
      SELECT COALESCE(SUM(i."totalPaise"), 0)::bigint AS total,
             COALESCE(SUM(p.paid), 0)::bigint AS paid,
             COUNT(*) FILTER (WHERE i."totalPaise" > p.paid)::int AS open,
             COALESCE(SUM(CASE WHEN i."dueDate" < ${today}::date THEN i."totalPaise" - p.paid ELSE 0 END), 0)::bigint AS overdue
      FROM "platform_invoices" i
      CROSS JOIN LATERAL (
        SELECT COALESCE(SUM(x."amountPaise"), 0) AS paid
        FROM "platform_payments" x
        WHERE x."invoiceId" = i."id" AND x."reversedAt" IS NULL
      ) p
      WHERE i."agencyId" = ${agencyId} AND i."status" = 'ISSUED'`;
    const total = Number(row?.total ?? 0);
    const paid = Number(row?.paid ?? 0);
    return {
      outstandingPaise: total - paid,
      overduePaise: Number(row?.overdue ?? 0),
      openInvoices: row?.open ?? 0,
      paidPaise: paid,
    };
  }

  /** The platform's view of every agency: plan, period, whether it is billed, and what it owes. */
  async agencies(
    caller: Caller,
    query: PaginationQuery,
  ): Promise<PlatformBillingAgencyPage> {
    assertPlatform(caller);
    const where: Prisma.AgencyWhereInput = {
      archivedAt: null,
      ...(query.q ? { name: { contains: query.q, mode: 'insensitive' } } : {}),
    };
    const [rows, total] = await this.prisma.$transaction(
      async (tx) =>
        Promise.all([
          tx.agency.findMany({
            where,
            select: {
              id: true,
              code: true,
              name: true,
              subscription: {
                select: {
                  status: true,
                  pricePaise: true,
                  currentPeriodStart: true,
                  currentPeriodEnd: true,
                  plan: { select: { name: true } },
                },
              },
            },
            orderBy: [{ name: 'asc' }, { id: 'asc' }],
            ...pageArgs(query),
          }),
          tx.agency.count({ where }),
        ]),
      READ_TRANSACTION,
    );
    const ids = rows.map((r) => r.id);
    const owed = new Map<string, number>();
    const invoiced = new Set<string>();
    if (ids.length > 0) {
      const sums = await this.prisma.$queryRaw<
        { agencyId: string; outstanding: bigint }[]
      >`
        SELECT i."agencyId",
               (SUM(i."totalPaise") - COALESCE(SUM(p.paid), 0))::bigint AS outstanding
        FROM "platform_invoices" i
        CROSS JOIN LATERAL (
          SELECT COALESCE(SUM(x."amountPaise"), 0) AS paid
          FROM "platform_payments" x
          WHERE x."invoiceId" = i."id" AND x."reversedAt" IS NULL
        ) p
        WHERE i."status" = 'ISSUED' AND i."agencyId" IN (${Prisma.join(ids)})
        GROUP BY i."agencyId"`;
      for (const s of sums) owed.set(s.agencyId, Number(s.outstanding));
      const periods = rows.flatMap((r) =>
        r.subscription
          ? [
              {
                agencyId: r.id,
                periodStart: r.subscription.currentPeriodStart,
                periodEnd: r.subscription.currentPeriodEnd,
              },
            ]
          : [],
      );
      if (periods.length > 0) {
        const live = await this.prisma.platformInvoice.findMany({
          where: { status: 'ISSUED', OR: periods },
          select: { agencyId: true },
        });
        for (const l of live) invoiced.add(l.agencyId);
      }
    }
    return {
      items: rows.map((r) => ({
        id: r.id,
        code: r.code,
        name: r.name,
        planName: r.subscription?.plan.name ?? null,
        subscriptionStatus: r.subscription?.status ?? null,
        pricePaise: r.subscription?.pricePaise ?? null,
        currentPeriodEnd:
          r.subscription?.currentPeriodEnd.toISOString() ?? null,
        currentPeriodInvoiced: invoiced.has(r.id),
        outstandingPaise: owed.get(r.id) ?? 0,
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  // ---- operator writes ------------------------------------------------------------------------------------------

  async voidInvoice(
    caller: Caller,
    id: string,
    reason: string,
    now: Date = new Date(),
  ): Promise<PlatformInvoiceResponse> {
    assertPlatform(caller);
    await this.prisma.$transaction(async (tx) => {
      const inv = await this.lockInvoice(tx, id);
      if (inv.status === 'VOID') {
        throw new ConflictException('This invoice is already void.');
      }
      const live = await tx.platformPayment.count({
        where: { invoiceId: id, reversedAt: null },
      });
      if (live > 0) {
        throw new ConflictException(
          'Reverse the payments on this invoice before voiding it.',
        );
      }
      await tx.platformInvoice.update({
        where: { id },
        data: {
          status: 'VOID',
          voidedAt: now,
          voidedById: caller.id,
          voidReason: reason,
        },
      });
      await this.transaction(tx, {
        agencyId: inv.agencyId,
        kind: 'INVOICE_VOIDED',
        invoiceId: id,
        amountPaise: inv.totalPaise,
        note: reason,
        actorId: caller.id,
      });
    });
    return this.getInvoice({}, id, now);
  }

  async recordPayment(
    caller: Caller,
    invoiceId: string,
    dto: RecordPlatformPaymentDto,
    now: Date = new Date(),
  ): Promise<PlatformPaymentResponse> {
    assertPlatform(caller);
    if (dto.receivedOn > indiaDay(now)) {
      throw new BadRequestException(
        'The date received cannot be in the future.',
      );
    }
    const id = await this.prisma.$transaction(async (tx) => {
      const inv = await this.lockInvoice(tx, invoiceId);
      if (inv.status === 'VOID') {
        throw new ConflictException('This invoice is void.');
      }
      const paid = await this.livePaid(tx, invoiceId);
      const owed = inv.totalPaise - paid;
      if (owed <= 0) {
        throw new BadRequestException('This invoice is paid in full.');
      }
      if (dto.amountPaise > owed) {
        throw new BadRequestException(
          `This invoice has only ${formatRupees(owed)} left to pay.`,
        );
      }
      const payment = await tx.platformPayment.create({
        data: {
          invoiceId,
          agencyId: inv.agencyId,
          amountPaise: dto.amountPaise,
          receivedOn: toDbDate(dto.receivedOn),
          method: dto.method,
          reference: dto.reference ?? null,
          notes: dto.notes ?? null,
          recordedById: caller.id,
        },
        select: { id: true },
      });
      await this.transaction(tx, {
        agencyId: inv.agencyId,
        kind: 'PAYMENT_RECORDED',
        invoiceId,
        paymentId: payment.id,
        amountPaise: dto.amountPaise,
        actorId: caller.id,
      });
      return payment.id;
    });
    return this.paymentById(id);
  }

  async reversePayment(
    caller: Caller,
    paymentId: string,
    reason: string,
    now: Date = new Date(),
  ): Promise<PlatformPaymentResponse> {
    assertPlatform(caller);
    const found = await this.prisma.platformPayment.findFirst({
      where: { id: paymentId },
      select: { invoiceId: true },
    });
    if (!found) throw new NotFoundException('This payment was not found.');
    await this.prisma.$transaction(async (tx) => {
      await this.lockInvoice(tx, found.invoiceId);
      const payment = await tx.platformPayment.findFirstOrThrow({
        where: { id: paymentId },
        select: {
          agencyId: true,
          amountPaise: true,
          reversedAt: true,
        },
      });
      if (payment.reversedAt) {
        throw new ConflictException('This payment is already reversed.');
      }
      await tx.platformPayment.update({
        where: { id: paymentId },
        data: {
          reversedAt: now,
          reversedById: caller.id,
          reversalReason: reason,
        },
      });
      await this.transaction(tx, {
        agencyId: payment.agencyId,
        kind: 'PAYMENT_REVERSED',
        invoiceId: found.invoiceId,
        paymentId,
        amountPaise: payment.amountPaise,
        note: reason,
        actorId: caller.id,
      });
    });
    return this.paymentById(paymentId);
  }

  // ---- the agency's billing details -----------------------------------------------------------------------------

  async details(agencyId: string): Promise<BillingDetailsResponse> {
    const agency = await this.prisma.agency.findFirstOrThrow({
      where: { id: agencyId },
      select: {
        name: true,
        billingName: true,
        billingGstin: true,
        billingAddress: true,
      },
    });
    return {
      name: agency.billingName ?? agency.name,
      gstin: agency.billingGstin,
      address: agency.billingAddress,
      placeOfSupply: agency.billingGstin
        ? placeOfSupplyName(agency.billingGstin)
        : null,
    };
  }

  async updateDetails(
    agencyId: string,
    changedById: string,
    dto: UpdateBillingDetailsDto,
  ): Promise<BillingDetailsResponse> {
    if (dto.gstin && !placeOfSupplyName(dto.gstin)) {
      throw new BadRequestException(
        `The GSTIN starts with ${dto.gstin.slice(0, 2)}, which is not a GST state code. Compare it with the GST certificate.`,
      );
    }
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.agency.findFirstOrThrow({
        where: { id: agencyId },
        select: {
          billingName: true,
          billingGstin: true,
          billingAddress: true,
        },
      });
      await tx.agency.update({
        where: { id: agencyId },
        data: {
          billingName: dto.name,
          billingGstin: dto.gstin,
          billingAddress: dto.address,
        },
      });
      // T-1582: log which fields changed, never their values.
      const fields = [
        ['name', dto.name, before.billingName],
        ['gstin', dto.gstin, before.billingGstin],
        ['address', dto.address, before.billingAddress],
      ]
        .filter(([, next, prev]) => next !== undefined && next !== prev)
        .map(([f]) => f);
      if (fields.length > 0) {
        await tx.agencyBillingChange.create({
          data: { agencyId, changedById, fields: fields.join(', ') },
        });
      }
    });
    return this.details(agencyId);
  }

  // ---- platform seller profile (T-1584, D-816) -------------------------------------------------------------------

  async sellerProfile(caller: Caller): Promise<SellerProfileResponse> {
    assertPlatform(caller);
    const row = await this.prisma.platformSellerProfile.findUnique({
      where: { agencyId: PLATFORM_AGENCY_ID },
      select: { legalName: true, gstin: true, address: true, sacCode: true },
    });
    return {
      legalName: row?.legalName ?? null,
      gstin: row?.gstin ?? null,
      address: row?.address ?? null,
      sacCode: row?.sacCode ?? null,
      placeOfSupply: row ? placeOfSupplyName(row.gstin) : null,
    };
  }

  async updateSellerProfile(
    caller: Caller,
    dto: UpdateSellerProfileDto,
  ): Promise<SellerProfileResponse> {
    assertPlatform(caller);
    if (!placeOfSupplyName(dto.gstin)) {
      throw new BadRequestException(
        `The GSTIN starts with ${dto.gstin.slice(0, 2)}, which is not a GST state code. Compare it with the GST certificate.`,
      );
    }
    const data = {
      legalName: dto.legalName,
      gstin: dto.gstin,
      address: dto.address,
      sacCode: dto.sacCode ?? null,
      updatedById: caller.id,
    };
    await this.prisma.platformSellerProfile.upsert({
      where: { agencyId: PLATFORM_AGENCY_ID },
      create: { agencyId: PLATFORM_AGENCY_ID, ...data },
      update: data,
    });
    return this.sellerProfile(caller);
  }

  // ---- helpers --------------------------------------------------------------------------------------------------

  private async paymentById(id: string): Promise<PlatformPaymentResponse> {
    const row = await this.prisma.platformPayment.findFirstOrThrow({
      where: { id },
      select: PAYMENT_SELECT,
    });
    return toPayment(row);
  }

  private async lockInvoice(tx: Prisma.TransactionClient, id: string) {
    await tx.$queryRaw`SELECT "id" FROM "platform_invoices" WHERE "id" = ${id} FOR UPDATE`;
    const inv = await tx.platformInvoice.findFirst({
      where: { id },
      select: { agencyId: true, status: true, totalPaise: true },
    });
    if (!inv) throw new NotFoundException(NO_INVOICE);
    return inv;
  }

  private async livePaid(
    tx: Prisma.TransactionClient,
    invoiceId: string,
  ): Promise<number> {
    const sum = await tx.platformPayment.aggregate({
      where: { invoiceId, reversedAt: null },
      _sum: { amountPaise: true },
    });
    return sum._sum.amountPaise ?? 0;
  }

  private async transaction(
    tx: Prisma.TransactionClient,
    data: {
      agencyId: string;
      kind: PlatformTransactionKind;
      invoiceId: string;
      paymentId?: string;
      amountPaise: number;
      note?: string;
      actorId: string | null;
    },
  ): Promise<void> {
    await tx.platformTransaction.create({ data });
  }

  private async nextSeq(
    tx: Prisma.TransactionClient,
    financialYear: string,
  ): Promise<number> {
    const [row] = await tx.$queryRaw<{ lastSeq: number }[]>`
      INSERT INTO "platform_invoice_series" ("financialYear", "lastSeq", "updatedAt")
      VALUES (${financialYear}, 1, CURRENT_TIMESTAMP)
      ON CONFLICT ("financialYear")
      DO UPDATE SET "lastSeq" = "platform_invoice_series"."lastSeq" + 1, "updatedAt" = CURRENT_TIMESTAMP
      RETURNING "lastSeq"`;
    if (!row)
      throw new Error('The platform invoice counter returned no number.');
    return row.lastSeq;
  }
}
