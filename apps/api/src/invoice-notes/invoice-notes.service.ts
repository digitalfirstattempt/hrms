import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  INVOICE_NOTE_KIND_LABEL,
  MAX_INVOICE_LINES,
  reasonsForKind,
  type InvoiceNoteKind,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { invoiceScope } from '../common/data-scope.js';
import { fromDbDate, indiaDay, toDbDate } from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { Prisma } from '../generated/prisma/client.js';
import { gstSplit, outstandingOf, type GstSplit } from '../invoices/gst.js';
import { financialYearOf } from '../invoices/invoice-number.js';
import { CREDITABLE_LINE } from '../invoices/replacement-billing.js';
import { formatRupees } from '../payments/rupees.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateInvoiceNoteDto } from './dto/create-invoice-note.dto.js';
import type {
  InvoiceNotePage,
  InvoiceNoteResponse,
  ReplacementLineResponse,
  ReplacementLinesResponse,
} from './dto/invoice-notes.response.js';
import type { ListInvoiceNotesQuery } from './dto/list-invoice-notes.query.js';
import { invoiceNoteNumber } from './note-number.js';
import { UNPAID_DEBIT_NOTE } from './unpaid-debit-note.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'name' | 'agencyId'>;

const INVOICE_NOT_FOUND = 'This invoice was not found.';
export const LINE_NOT_ON_INVOICE = 'This candidate is not on the invoice.';
export const LINE_NOT_CREDITABLE =
  'Only a candidate who dropped or has a replacement case can be credited for a replacement.';
export const CHOOSE_CANDIDATE =
  'Choose the candidate this replacement credit note is for.';
export const LINE_NOT_WANTED =
  'Only a replacement credit note is for one candidate.';

const SELECT = {
  id: true,
  number: true,
  kind: true,
  reason: true,
  invoiceId: true,
  noteDate: true,
  description: true,
  subtotalPaise: true,
  exemptPaise: true,
  gstRatePercent: true,
  cgstPaise: true,
  sgstPaise: true,
  igstPaise: true,
  totalPaise: true,
  excessPaise: true,
  excessMode: true,
  createdAt: true,
  paidAt: true,
  paidBy: { select: { id: true, name: true } },
  carriedLines: {
    where: { archivedAt: null },
    select: { invoice: { select: { id: true, number: true } } },
    take: 1,
  },
  createdBy: { select: { id: true, name: true } },
  invoiceLine: { select: { candidateName: true } },
  invoice: {
    select: {
      number: true,
      clientId: true,
      clientName: true,
      status: true,
      totalPaise: true,
      settledPaise: true,
    },
  },
} satisfies Prisma.InvoiceNoteSelect;

type Row = Prisma.InvoiceNoteGetPayload<{ select: typeof SELECT }>;

/** The row `FOR UPDATE` returns for the invoice a note is against. */
type LockedInvoice = {
  number: string;
  clientName: string;
  status: 'ISSUED' | 'VOID';
  subtotalPaise: number;
  exemptPaise: number;
  gstRatePercent: number;
  interState: boolean;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
  settledPaise: number;
};

function respond(row: Row): InvoiceNoteResponse {
  const { invoice, carriedLines, invoiceLine, ...rest } = row;
  const carried = carriedLines[0]?.invoice;
  return {
    ...rest,
    carriedOn: carried
      ? { invoiceId: carried.id, number: carried.number }
      : null,
    candidateName: invoiceLine?.candidateName ?? null,
    invoiceNumber: invoice.number,
    clientId: invoice.clientId,
    clientName: invoice.clientName,
    noteDate: fromDbDate(row.noteDate),
    outstandingPaise: outstandingOf(invoice),
    createdAt: row.createdAt.toISOString(),
    paidAt: row.paidAt?.toISOString() ?? null,
  };
}

/**
 * Credit and debit notes (T-858, F-125, D-285 to D-287). Every read goes through `invoiceScope`; a raise locks
 * the invoice row first, re-checks scope under the lock, then numbers the note, writes it and (for a credit note)
 * adds its total to the invoice's `settledPaise` in one transaction.
 */
@Injectable()
export class InvoiceNotesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    caller: Caller,
    query: ListInvoiceNotesQuery,
  ): Promise<InvoiceNotePage> {
    const filters: Prisma.InvoiceNoteWhereInput[] = [
      { invoice: invoiceScope(caller) },
    ];
    if (query.invoiceId) filters.push({ invoiceId: query.invoiceId });
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      filters.push({
        OR: [
          { number: contains },
          { invoice: { OR: [{ clientName: contains }, { number: contains }] } },
        ],
      });
    }
    const base: Prisma.InvoiceNoteWhereInput = { AND: filters };
    const narrow: Prisma.InvoiceNoteWhereInput[] = [base];
    if (query.kind) narrow.push({ kind: query.kind });
    if (query.reason) narrow.push({ reason: query.reason });
    const where: Prisma.InvoiceNoteWhereInput = { AND: narrow };

    const found = await this.prisma.$transaction(async (tx) => {
      const [rows, total, sums, owed, held] = await Promise.all([
        tx.invoiceNote.findMany({
          where,
          select: SELECT,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          ...pageArgs(query),
        }),
        tx.invoiceNote.count({ where }),
        tx.invoiceNote.groupBy({
          by: ['kind'],
          where: base,
          _count: { _all: true },
          _sum: { totalPaise: true },
        }),
        tx.invoiceNote.aggregate({
          where: {
            AND: [base, UNPAID_DEBIT_NOTE],
          },
          _count: { _all: true },
          _sum: { totalPaise: true },
        }),
        tx.invoiceNote.aggregate({
          where: {
            AND: [
              base,
              {
                kind: 'CREDIT',
                excessMode: 'HELD',
                carriedLines: { none: { archivedAt: null } },
              },
            ],
          },
          _sum: { excessPaise: true },
        }),
      ]);
      return { rows, total, sums, owed, held };
    }, READ_TRANSACTION);

    const sumOf = (kind: InvoiceNoteKind) => {
      const row = found.sums.find((s) => s.kind === kind);
      return {
        count: row?._count._all ?? 0,
        paise: row?._sum.totalPaise ?? 0,
      };
    };
    return {
      items: found.rows.map(respond),
      total: found.total,
      page: query.page,
      pageSize: query.pageSize,
      creditCount: sumOf('CREDIT').count,
      creditPaise: sumOf('CREDIT').paise,
      debitCount: sumOf('DEBIT').count,
      debitPaise: sumOf('DEBIT').paise,
      debitUnpaidCount: found.owed._count._all,
      debitUnpaidPaise: found.owed._sum.totalPaise ?? 0,
      heldCreditPaise: found.held._sum.excessPaise ?? 0,
    };
  }

  /**
   * Records that the client paid a debit note, or takes that back (T-1465, D-881). A guarded `updateMany` on the
   * state read, so a repeat or a race is a 409; the invoice is never touched (D-286).
   */
  async setPaid(
    caller: Caller,
    id: string,
    paid: boolean,
  ): Promise<InvoiceNoteResponse> {
    await this.prisma.$transaction(async (tx) => {
      // Lock the note row first: a staffing raise that carries it touches the same row, so paying and carrying
      // serialise and the one that comes second sees the other's result (T-1073).
      await tx.$queryRaw`SELECT "id" FROM "invoice_notes" WHERE "id" = ${id} FOR UPDATE`;
      const note = await tx.invoiceNote.findFirst({
        where: { AND: [{ id }, { invoice: invoiceScope(caller) }] },
        select: {
          kind: true,
          number: true,
          paidAt: true,
          carriedLines: {
            where: { archivedAt: null },
            select: { invoice: { select: { number: true } } },
            take: 1,
          },
        },
      });
      if (!note) throw new NotFoundException('This note was not found.');
      const carried = note.carriedLines[0]?.invoice.number;
      if (carried) {
        throw new ConflictException(
          `${note.number} is carried onto invoice ${carried}, which bills it. Mark that invoice paid instead.`,
        );
      }
      if (note.kind !== 'DEBIT') {
        throw new BadRequestException(
          'Only a debit note is paid by the client.',
        );
      }
      const moved = await tx.invoiceNote.updateMany({
        where: { id, paidAt: paid ? null : { not: null } },
        data: paid
          ? { paidAt: new Date(), paidById: caller.id }
          : { paidAt: null, paidById: null },
      });
      if (moved.count === 0) {
        throw new ConflictException(
          paid
            ? `${note.number} is already paid.`
            : `${note.number} is not marked paid.`,
        );
      }
      await tx.invoiceNotePaidChange.create({
        data: {
          noteId: id,
          fromPaid: !paid,
          toPaid: paid,
          changedById: caller.id,
        },
      });
    });
    const row = await this.prisma.invoiceNote.findUniqueOrThrow({
      where: { id },
      select: SELECT,
    });
    return respond(row);
  }

  /** The candidates of an invoice a replacement credit note could be for (T-2524); 404 outside the caller's scope. */
  async replacementLines(
    caller: Caller,
    invoiceId: string,
  ): Promise<ReplacementLinesResponse> {
    await this.visibleInvoice(caller, invoiceId);
    return { items: await this.creditableLines(this.prisma, invoiceId) };
  }

  private creditableLines(
    db: Pick<Prisma.TransactionClient, 'invoiceLine'>,
    invoiceId: string,
  ): Promise<ReplacementLineResponse[]> {
    return db.invoiceLine.findMany({
      where: { AND: [{ invoiceId }, CREDITABLE_LINE] },
      select: {
        id: true,
        candidateName: true,
        requirementTitle: true,
        feePaise: true,
      },
      orderBy: [{ candidateName: 'asc' }, { id: 'asc' }],
      take: MAX_INVOICE_LINES,
    });
  }

  /**
   * The line a note is for (T-2524, D-22523 line 2): a replacement credit note names one of the invoice's candidates who
   * dropped or have a replacement case (`CREDITABLE_LINE`). With one such candidate it is filled in; with several the
   * raiser must choose; with none (a staffing invoice, a drop not recorded yet) the note stays without, as before.
   */
  private async lineFor(
    tx: Prisma.TransactionClient,
    dto: CreateInvoiceNoteDto,
  ): Promise<string | null> {
    if (dto.kind !== 'CREDIT' || dto.reason !== 'REPLACEMENT') return null;
    const possible = await this.creditableLines(tx, dto.invoiceId);
    const named = dto.invoiceLineId ?? null;
    if (named === null) {
      if (possible.length > 1) throw new BadRequestException(CHOOSE_CANDIDATE);
      return possible[0]?.id ?? null;
    }
    if (possible.some((line) => line.id === named)) return named;
    const onInvoice = await tx.invoiceLine.count({
      where: { id: named, invoiceId: dto.invoiceId, archivedAt: null },
    });
    throw onInvoice > 0
      ? new BadRequestException(LINE_NOT_CREDITABLE)
      : new NotFoundException(LINE_NOT_ON_INVOICE);
  }

  async raise(
    caller: Caller,
    dto: CreateInvoiceNoteDto,
  ): Promise<InvoiceNoteResponse> {
    this.assertShape(dto);
    await this.visibleInvoice(caller, dto.invoiceId);
    const id = await this.prisma.$transaction((tx) =>
      this.raiseIn(tx, caller, dto),
    );
    const row = await this.prisma.invoiceNote.findUniqueOrThrow({
      where: { id },
      select: SELECT,
    });
    return respond(row);
  }

  /**
   * Raises a note inside the caller's transaction and returns its id: the one place a note is written (T-909,
   * D-379: a dispute's resolution calls it, so a note never has a second writer). Locks the invoice row, re-checks
   * scope under the lock, numbers the note and, for a credit note, settles its total on the invoice.
   */
  async raiseIn(
    tx: Prisma.TransactionClient,
    caller: Caller,
    dto: CreateInvoiceNoteDto,
    opts: { withinOwed?: boolean } = {},
  ): Promise<string> {
    this.assertShape(dto);
    const locked = await this.lock(tx, caller, dto.invoiceId);
    if (locked.status !== 'ISSUED') {
      throw new ConflictException(`${locked.number} is void.`);
    }
    const invoiceLineId = await this.lineFor(tx, dto);
    await this.assertExempt(tx, locked, dto);
    const tax = this.taxFor(locked, dto);
    let settle = 0;
    let excess = 0;
    if (dto.kind === 'CREDIT') {
      const credited = await tx.invoiceNote.aggregate({
        where: { invoiceId: dto.invoiceId, kind: 'CREDIT' },
        _sum: { totalPaise: true },
      });
      ({ settle, excess } = this.splitCredit(
        locked,
        tax,
        dto,
        credited._sum.totalPaise ?? 0,
        opts.withinOwed ?? false,
      ));
    } else if (dto.excessMode) {
      throw new BadRequestException(
        'Only a credit note can be held or refunded.',
      );
    }
    const financialYear = financialYearOf(indiaDay(new Date()));
    const seq = await this.nextSeq(
      tx,
      caller.agencyId,
      financialYear,
      dto.kind,
    );
    // Read after the counter row is locked, so numbers and dates keep the same order across India midnight.
    const noteDate = indiaDay(new Date());
    if (financialYearOf(noteDate) !== financialYear) {
      throw new ConflictException(
        'The financial year changed while this note was being raised. Try again.',
      );
    }
    const created = await tx.invoiceNote.create({
      data: {
        agencyId: caller.agencyId,
        invoiceId: dto.invoiceId,
        kind: dto.kind,
        reason: dto.reason,
        financialYear,
        seq,
        number: invoiceNoteNumber(dto.kind, financialYear, seq),
        noteDate: toDbDate(noteDate),
        description: dto.description,
        subtotalPaise: tax.subtotalPaise,
        exemptPaise: tax.exemptPaise,
        gstRatePercent: locked.gstRatePercent,
        cgstPaise: tax.cgstPaise,
        sgstPaise: tax.sgstPaise,
        igstPaise: tax.igstPaise,
        totalPaise: tax.totalPaise,
        excessPaise: excess,
        excessMode: excess > 0 ? dto.excessMode : null,
        createdById: caller.id,
        invoiceLineId,
      },
      select: { id: true },
    });
    if (dto.kind === 'CREDIT' && settle > 0) {
      await tx.invoice.update({
        where: { id: dto.invoiceId },
        data: {
          settledPaise: { increment: settle },
          offsetPaise: { increment: settle },
        },
      });
    }
    return created.id;
  }

  private assertShape(dto: CreateInvoiceNoteDto): void {
    if (!reasonsForKind(dto.kind).includes(dto.reason)) {
      throw new BadRequestException(
        'A debit note can only correct an invoice.',
      );
    }
    if (dto.invoiceLineId && dto.reason !== 'REPLACEMENT') {
      throw new BadRequestException(LINE_NOT_WANTED);
    }
    // The DTO's `@IsOptional()` lets `null` through, so `null` is "left out" as well.
    const hasAmount = typeof dto.amountPaise === 'number';
    if (dto.reason === 'CANCELLATION') {
      if (hasAmount) {
        throw new BadRequestException(
          'A cancellation credits the whole invoice; leave the amount out.',
        );
      }
    } else if (!hasAmount) {
      throw new BadRequestException('Enter the amount before tax.');
    }
  }

  /** The note's tax: a cancellation copies the invoice's, anything else is worked out on the amount at the invoice's rate (D-286). */
  private taxFor(
    invoice: LockedInvoice,
    dto: CreateInvoiceNoteDto,
  ): GstSplit & { subtotalPaise: number; exemptPaise: number } {
    if (dto.reason === 'CANCELLATION') {
      return {
        subtotalPaise: invoice.subtotalPaise,
        exemptPaise: invoice.exemptPaise,
        cgstPaise: invoice.cgstPaise,
        sgstPaise: invoice.sgstPaise,
        igstPaise: invoice.igstPaise,
        totalPaise: invoice.totalPaise,
      };
    }
    const subtotalPaise = dto.amountPaise ?? 0;
    const exemptPaise = dto.exemptPaise ?? 0;
    return {
      subtotalPaise,
      exemptPaise,
      ...gstSplit(
        subtotalPaise,
        invoice.gstRatePercent,
        invoice.interState,
        exemptPaise,
      ),
    };
  }

  /**
   * The part of a note's amount that is a pure-agent reimbursement carries no GST (T-1200, D-1135): it needs an invoice that
   * has one, can not pass the amount, and all credit notes of an invoice together can not credit more of it than it billed.
   */
  private async assertExempt(
    tx: Prisma.TransactionClient,
    invoice: LockedInvoice,
    dto: CreateInvoiceNoteDto,
  ): Promise<void> {
    const exempt = dto.exemptPaise ?? 0;
    if (exempt === 0) return;
    if (dto.reason === 'CANCELLATION') {
      throw new BadRequestException(
        'A cancellation credits the whole invoice, pure-agent part included; leave it out.',
      );
    }
    if (invoice.exemptPaise === 0) {
      throw new BadRequestException(
        `${invoice.number} has no pure-agent reimbursement without GST.`,
      );
    }
    if (exempt > (dto.amountPaise ?? 0)) {
      throw new BadRequestException(
        'The part without GST can not be more than the amount.',
      );
    }
    if (dto.kind === 'CREDIT') {
      const done = await tx.invoiceNote.aggregate({
        where: { invoiceId: dto.invoiceId, kind: 'CREDIT' },
        _sum: { exemptPaise: true },
      });
      if (exempt + (done._sum.exemptPaise ?? 0) > invoice.exemptPaise) {
        throw new BadRequestException(
          `Credit notes can not credit more than the ${formatRupees(invoice.exemptPaise)} of pure-agent reimbursement ${invoice.number} billed.`,
        );
      }
    }
  }

  /**
   * How much of a credit settles on the invoice and how much is left over (T-9860, D-981). Up to what is owed settles
   * as before; the rest is the client's credit, which the raiser must say is held or refunded. All credit notes of an
   * invoice together can not pass its total, so a paid invoice can be credited once for what it billed.
   */
  private splitCredit(
    invoice: LockedInvoice,
    tax: GstSplit,
    dto: CreateInvoiceNoteDto,
    creditedPaise: number,
    withinOwed: boolean,
  ): { settle: number; excess: number } {
    const owed = Math.max(invoice.totalPaise - invoice.settledPaise, 0);
    const label = INVOICE_NOTE_KIND_LABEL.CREDIT.toLowerCase();
    // A dispute's resolution never holds or refunds: it must fit what is owed (D-379, D-981).
    if (withinOwed) {
      if (owed <= 0) {
        throw new ConflictException(`${invoice.number} is paid in full.`);
      }
      if (tax.totalPaise > owed) {
        throw new BadRequestException(
          `The ${label} with tax can not be more than the ${formatRupees(owed)} ${invoice.number} still owes.`,
        );
      }
    }
    // A cancellation is the whole invoice, so it needs the whole invoice still owed.
    if (dto.reason === 'CANCELLATION' && owed < invoice.totalPaise) {
      throw new ConflictException(
        `${invoice.number} has been paid or credited in part, so it can not be cancelled in full. Raise a correction ${label} for ${formatRupees(owed)} or less.`,
      );
    }
    const room = Math.max(invoice.totalPaise - creditedPaise, 0);
    if (tax.totalPaise > room) {
      throw new BadRequestException(
        `The ${label} with tax can not be more than the ${formatRupees(room)} of ${invoice.number} not credited yet.`,
      );
    }
    const settle = Math.min(tax.totalPaise, owed);
    const excess = tax.totalPaise - settle;
    if (excess > 0 && !dto.excessMode) {
      throw new BadRequestException(
        `${invoice.number} owes ${formatRupees(owed)}, so ${formatRupees(excess)} of this ${label} is more than it owes. Choose whether to hold it as client credit or refund it.`,
      );
    }
    if (excess === 0 && dto.excessMode) {
      throw new BadRequestException(
        `This ${label} fits within what ${invoice.number} owes, so there is nothing to hold or refund.`,
      );
    }
    return { settle, excess };
  }

  /** The next number of a year and kind: the row lock queues raises, a rollback gives the number back (as `invoice_series`, D-097). */
  private async nextSeq(
    tx: Prisma.TransactionClient,
    agencyId: string,
    financialYear: string,
    kind: InvoiceNoteKind,
  ): Promise<number> {
    const [row] = await tx.$queryRaw<{ lastSeq: number }[]>`
      INSERT INTO "invoice_note_series" ("agencyId", "financialYear", "kind", "lastSeq", "updatedAt")
      VALUES (${agencyId}, ${financialYear}, ${kind}::"InvoiceNoteKind", 1, CURRENT_TIMESTAMP)
      ON CONFLICT ("agencyId", "financialYear", "kind")
      DO UPDATE SET "lastSeq" = "invoice_note_series"."lastSeq" + 1, "updatedAt" = CURRENT_TIMESTAMP
      RETURNING "lastSeq"`;
    if (!row) throw new Error('The note counter returned no number.');
    return row.lastSeq;
  }

  /** 404 unless the invoice is in the caller's scope. */
  private async visibleInvoice(
    caller: Caller,
    invoiceId: string,
    db: Pick<Prisma.TransactionClient, 'invoice'> = this.prisma,
  ) {
    const row = await db.invoice.findFirst({
      where: { AND: [{ id: invoiceId }, invoiceScope(caller)] },
      select: { id: true },
    });
    if (!row) throw new NotFoundException(INVOICE_NOT_FOUND);
  }

  /** Row lock on the invoice (payments, voids, write-offs and collections lock the same row); scope is re-checked under it. */
  private async lock(
    tx: Prisma.TransactionClient,
    caller: Caller,
    invoiceId: string,
  ): Promise<LockedInvoice> {
    const [locked] = await tx.$queryRaw<LockedInvoice[]>`
      SELECT "number", "clientName", "status", "subtotalPaise", "exemptPaise", "gstRatePercent", "interState",
             "cgstPaise", "sgstPaise", "igstPaise", "totalPaise", "settledPaise"
      FROM "invoices" WHERE "id" = ${invoiceId} FOR UPDATE`;
    if (!locked) throw new NotFoundException(INVOICE_NOT_FOUND);
    await this.visibleInvoice(caller, invoiceId, tx);
    return locked;
  }
}
