import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { MAX_INVOICE_LINES, type Role } from '@fa/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invoiceScope } from '../common/data-scope.js';
import { toDbDate } from '../common/date-only.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { CREDITABLE_LINE } from '../invoices/replacement-billing.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { CreateInvoiceNoteDto } from './dto/create-invoice-note.dto.js';
import type { ListInvoiceNotesQuery } from './dto/list-invoice-notes.query.js';
import {
  CHOOSE_CANDIDATE,
  InvoiceNotesService,
  LINE_NOT_CREDITABLE,
  LINE_NOT_ON_INVOICE,
  LINE_NOT_WANTED,
} from './invoice-notes.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const OTHER = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const INVOICE = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const NOTE = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';

const as = (role: Role = 'BOSS', id = ME) => ({
  id,
  role,
  name: 'Deepa',
  agencyId: AGENCY,
});
const caller = as('BOSS');

const INVOICE_NOT_FOUND = 'This invoice was not found.';

/** A locked invoice: 100000 + 18% intra-state = 118000, nothing paid. */
function locked(over: Record<string, unknown> = {}) {
  return {
    number: 'INV-1',
    clientName: 'Acme',
    status: 'ISSUED',
    subtotalPaise: 100000,
    exemptPaise: 0,
    gstRatePercent: 18,
    interState: false,
    cgstPaise: 9000,
    sgstPaise: 9000,
    igstPaise: 0,
    totalPaise: 118000,
    settledPaise: 0,
    ...over,
  };
}

/** A full list/detail row. */
function noteRow(over: Record<string, unknown> = {}) {
  return {
    id: NOTE,
    number: 'CN/26-27/0001',
    kind: 'CREDIT',
    reason: 'CORRECTION',
    invoiceId: INVOICE,
    noteDate: new Date('2026-12-06T00:00:00.000Z'),
    description: 'Fee corrected',
    subtotalPaise: 100000,
    exemptPaise: 0,
    gstRatePercent: 18,
    cgstPaise: 9000,
    sgstPaise: 9000,
    igstPaise: 0,
    totalPaise: 118000,
    excessPaise: 0,
    excessMode: null,
    createdAt: new Date('2026-12-06T06:00:00.000Z'),
    paidAt: null,
    paidBy: null,
    carriedLines: [],
    invoiceLine: null,
    createdBy: { id: ME, name: 'Deepa' },
    invoice: {
      number: 'INV-1',
      clientId: 'c1',
      clientName: 'Acme',
      status: 'ISSUED',
      totalPaise: 118000,
      settledPaise: 18000,
    },
    ...over,
  };
}

function setup() {
  const tx = {
    $queryRaw: vi.fn(),
    invoice: { findFirst: vi.fn(), update: vi.fn() },
    invoiceNote: {
      findMany: vi.fn(),
      count: vi.fn(),
      groupBy: vi.fn(),
      aggregate: vi.fn(),
      findFirst: vi.fn(),
      updateMany: vi.fn(),
      create: vi.fn(),
    },
    invoiceNotePaidChange: { create: vi.fn() },
    invoiceLine: { findMany: vi.fn(), count: vi.fn() },
  };
  const prisma = {
    invoice: { findFirst: vi.fn() },
    invoiceNote: { findUniqueOrThrow: vi.fn() },
    invoiceLine: { findMany: vi.fn() },
    $transaction: vi.fn(
      async (arg: unknown, _options?: unknown): Promise<unknown> =>
        (arg as (t: typeof tx) => Promise<unknown>)(tx),
    ),
  };
  const service = new InvoiceNotesService(prisma as unknown as PrismaService);
  tx.invoice.findFirst.mockResolvedValue({ id: INVOICE });
  prisma.invoice.findFirst.mockResolvedValue({ id: INVOICE });
  tx.invoiceNote.create.mockResolvedValue({ id: NOTE });
  tx.invoiceLine.findMany.mockResolvedValue([]);
  tx.invoiceLine.count.mockResolvedValue(0);
  prisma.invoiceNote.findUniqueOrThrow.mockResolvedValue(noteRow());
  return { service, prisma, tx };
}

beforeEach(() => {
  vi.useFakeTimers();
  // 11:30 in India on 6 Dec 2026: financial year 2026-27.
  vi.setSystemTime(new Date('2026-12-06T06:00:00.000Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

const query = (over: Partial<ListInvoiceNotesQuery> = {}) =>
  ({ page: 1, pageSize: 20, ...over }) as ListInvoiceNotesQuery;

describe('InvoiceNotesService.list', () => {
  const zero = {
    _count: { _all: 0 },
    _sum: { totalPaise: null, excessPaise: null },
  };

  function listSetup(over: {
    rows?: unknown[];
    total?: number;
    sums?: unknown[];
    owed?: unknown;
    held?: unknown;
  }) {
    const s = setup();
    s.tx.invoiceNote.findMany.mockResolvedValue(over.rows ?? []);
    s.tx.invoiceNote.count.mockResolvedValue(over.total ?? 0);
    s.tx.invoiceNote.groupBy.mockResolvedValue(over.sums ?? []);
    s.tx.invoiceNote.aggregate
      .mockResolvedValueOnce(over.owed ?? zero)
      .mockResolvedValueOnce(over.held ?? zero);
    return s;
  }
  const whereOf = (fn: { mock: { calls: unknown[][] } }, call = 0) =>
    ((fn.mock.calls[call] ?? [])[0] as { where: unknown }).where;

  it.each<Role>(['BOSS', 'ACCOUNTS', 'MANAGER', 'TL', 'RECRUITER'])(
    'applies the invoice scope of a %s through the invoice relation',
    async (role) => {
      const s = listSetup({});
      const user = as(role);
      await s.service.list(user, query());
      const base = { AND: [{ invoice: invoiceScope(user) }] };
      expect(whereOf(s.tx.invoiceNote.findMany)).toEqual({ AND: [base] });
      expect(whereOf(s.tx.invoiceNote.count)).toEqual({ AND: [base] });
      expect(whereOf(s.tx.invoiceNote.groupBy)).toEqual(base);
      expect(s.prisma.$transaction.mock.calls[0]?.[1]).toBe(READ_TRANSACTION);
    },
  );

  it('scopes a Manager to their own clients', async () => {
    const s = listSetup({});
    await s.service.list(as('MANAGER', OTHER), query());
    expect(whereOf(s.tx.invoiceNote.groupBy)).toEqual({
      AND: [{ invoice: { client: { managerId: OTHER } } }],
    });
  });

  it('orders newest first with a tie-break and pages with skip and take', async () => {
    const s = listSetup({});
    await s.service.list(caller, query({ page: 4, pageSize: 5 }));
    const args = s.tx.invoiceNote.findMany.mock.calls[0]?.[0];
    expect(args.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'asc' }]);
    expect(args.skip).toBe(15);
    expect(args.take).toBe(5);
  });

  it('adds the invoice filter and a search over note number, client and invoice number', async () => {
    const s = listSetup({});
    await s.service.list(caller, query({ invoiceId: INVOICE, q: 'CN-' }));
    const contains = { contains: 'CN-', mode: 'insensitive' };
    expect(whereOf(s.tx.invoiceNote.groupBy)).toEqual({
      AND: [
        { invoice: invoiceScope(caller) },
        { invoiceId: INVOICE },
        {
          OR: [
            { number: contains },
            {
              invoice: {
                OR: [{ clientName: contains }, { number: contains }],
              },
            },
          ],
        },
      ],
    });
  });

  it('kind and reason narrow the page but not the summary', async () => {
    const s = listSetup({});
    await s.service.list(
      caller,
      query({ kind: 'CREDIT', reason: 'CANCELLATION' }),
    );
    const base = { AND: [{ invoice: invoiceScope(caller) }] };
    const narrowed = {
      AND: [base, { kind: 'CREDIT' }, { reason: 'CANCELLATION' }],
    };
    expect(whereOf(s.tx.invoiceNote.findMany)).toEqual(narrowed);
    expect(whereOf(s.tx.invoiceNote.count)).toEqual(narrowed);
    expect(whereOf(s.tx.invoiceNote.groupBy)).toEqual(base);
    expect(whereOf(s.tx.invoiceNote.aggregate, 0)).toEqual({
      AND: [
        base,
        {
          kind: 'DEBIT',
          paidAt: null,
          carriedLines: { none: { archivedAt: null } },
        },
      ],
    });
    expect(whereOf(s.tx.invoiceNote.aggregate, 1)).toEqual({
      AND: [
        base,
        {
          kind: 'CREDIT',
          excessMode: 'HELD',
          carriedLines: { none: { archivedAt: null } },
        },
      ],
    });
  });

  it('the summary is zero for an empty scope', async () => {
    const s = listSetup({});
    const page = await s.service.list(caller, query());
    expect(page).toEqual({
      items: [],
      total: 0,
      page: 1,
      pageSize: 20,
      creditCount: 0,
      creditPaise: 0,
      debitCount: 0,
      debitPaise: 0,
      debitUnpaidCount: 0,
      debitUnpaidPaise: 0,
      heldCreditPaise: 0,
    });
  });

  it('reads counts and paise from the grouped sums', async () => {
    const s = listSetup({
      sums: [
        { kind: 'CREDIT', _count: { _all: 2 }, _sum: { totalPaise: 50000 } },
        { kind: 'DEBIT', _count: { _all: 1 }, _sum: { totalPaise: 12000 } },
      ],
      owed: { _count: { _all: 1 }, _sum: { totalPaise: 12000 } },
      held: { _sum: { excessPaise: 3000 } },
    });
    const page = await s.service.list(caller, query());
    expect(page).toMatchObject({
      creditCount: 2,
      creditPaise: 50000,
      debitCount: 1,
      debitPaise: 12000,
      debitUnpaidCount: 1,
      debitUnpaidPaise: 12000,
      heldCreditPaise: 3000,
    });
  });

  it('a kind with no row sums to zero while the other is read', async () => {
    const s = listSetup({
      sums: [{ kind: 'DEBIT', _count: { _all: 3 }, _sum: { totalPaise: 900 } }],
    });
    const page = await s.service.list(caller, query());
    expect(page).toMatchObject({
      creditCount: 0,
      creditPaise: 0,
      debitCount: 3,
      debitPaise: 900,
    });
  });

  it('a page past the end keeps the total', async () => {
    const s = listSetup({ total: 30 });
    const page = await s.service.list(caller, query({ page: 5, pageSize: 10 }));
    expect(page).toMatchObject({ items: [], total: 30, page: 5, pageSize: 10 });
  });

  it('shows the invoice a note is carried on, or null', async () => {
    const s = listSetup({
      rows: [
        noteRow({
          carriedLines: [{ invoice: { id: 'i9', number: 'INV-9' } }],
        }),
        noteRow(),
      ],
      total: 2,
    });
    const { items } = await s.service.list(caller, query());
    expect(items[0]?.carriedOn).toEqual({ invoiceId: 'i9', number: 'INV-9' });
    expect(items[1]?.carriedOn).toBeNull();
  });

  it('maps the invoice, dates and the outstanding amount', async () => {
    const s = listSetup({
      rows: [noteRow({ paidAt: new Date('2026-12-07T00:00:00.000Z') })],
      total: 1,
    });
    const { items } = await s.service.list(caller, query());
    expect(items[0]).toMatchObject({
      invoiceNumber: 'INV-1',
      clientId: 'c1',
      clientName: 'Acme',
      noteDate: '2026-12-06',
      outstandingPaise: 100000,
      createdAt: '2026-12-06T06:00:00.000Z',
      paidAt: '2026-12-07T00:00:00.000Z',
    });
    expect(items[0]).not.toHaveProperty('invoice');
    expect(items[0]).not.toHaveProperty('carriedLines');
  });

  it('a void invoice owes nothing', async () => {
    const s = listSetup({
      rows: [
        noteRow({
          invoice: {
            number: 'INV-1',
            clientId: 'c1',
            clientName: 'Acme',
            status: 'VOID',
            totalPaise: 118000,
            settledPaise: 0,
          },
        }),
      ],
      total: 1,
    });
    const { items } = await s.service.list(caller, query());
    expect(items[0]?.outstandingPaise).toBe(0);
    expect(items[0]?.paidAt).toBeNull();
  });
});

describe('InvoiceNotesService.setPaid', () => {
  const noteLookup = (over: Record<string, unknown> = {}) => ({
    kind: 'DEBIT',
    number: 'DN/26-27/0007',
    paidAt: null,
    carriedLines: [],
    ...over,
  });

  it('locks the note row first, then reads it inside the caller scope', async () => {
    const s = setup();
    s.tx.invoiceNote.findFirst.mockResolvedValue(noteLookup());
    s.tx.invoiceNote.updateMany.mockResolvedValue({ count: 1 });
    await s.service.setPaid(as('ACCOUNTS'), NOTE, true);
    expect(s.tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(s.tx.$queryRaw.mock.calls[0]?.[1]).toBe(NOTE);
    expect(s.tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      s.tx.invoiceNote.findFirst.mock.invocationCallOrder[0] ?? 0,
    );
    expect(s.tx.invoiceNote.findFirst.mock.calls[0]?.[0].where).toEqual({
      AND: [{ id: NOTE }, { invoice: invoiceScope(as('ACCOUNTS')) }],
    });
  });

  it('answers 404 for a missing or out-of-scope note and writes nothing', async () => {
    const s = setup();
    s.tx.invoiceNote.findFirst.mockResolvedValue(null);
    await expect(
      s.service.setPaid(as('MANAGER', OTHER), NOTE, true),
    ).rejects.toThrow(new NotFoundException('This note was not found.'));
    expect(s.tx.invoiceNote.findFirst.mock.calls[0]?.[0].where).toEqual({
      AND: [{ id: NOTE }, { invoice: { client: { managerId: OTHER } } }],
    });
    expect(s.tx.invoiceNote.updateMany).not.toHaveBeenCalled();
    expect(s.prisma.invoiceNote.findUniqueOrThrow).not.toHaveBeenCalled();
  });

  it('refuses a note that a staffing invoice carries and names that invoice', async () => {
    const s = setup();
    s.tx.invoiceNote.findFirst.mockResolvedValue(
      noteLookup({
        number: 'DN-7',
        carriedLines: [{ invoice: { number: 'INV-22' } }],
      }),
    );
    await expect(s.service.setPaid(caller, NOTE, true)).rejects.toThrow(
      new ConflictException(
        'DN-7 is carried onto invoice INV-22, which bills it. Mark that invoice paid instead.',
      ),
    );
    expect(s.tx.invoiceNote.updateMany).not.toHaveBeenCalled();
  });

  it('only counts active carried lines when it looks for a carrier', async () => {
    const s = setup();
    s.tx.invoiceNote.findFirst.mockResolvedValue(noteLookup());
    s.tx.invoiceNote.updateMany.mockResolvedValue({ count: 1 });
    await s.service.setPaid(caller, NOTE, true);
    expect(
      s.tx.invoiceNote.findFirst.mock.calls[0]?.[0].select.carriedLines.where,
    ).toEqual({ archivedAt: null });
  });

  it.each([true, false])(
    'refuses a credit note with 400 (paid=%s)',
    async (paid) => {
      const s = setup();
      s.tx.invoiceNote.findFirst.mockResolvedValue(
        noteLookup({ kind: 'CREDIT' }),
      );
      await expect(s.service.setPaid(caller, NOTE, paid)).rejects.toThrow(
        new BadRequestException('Only a debit note is paid by the client.'),
      );
      expect(s.tx.invoiceNote.updateMany).not.toHaveBeenCalled();
    },
  );

  it('marks an unpaid debit note paid, with who and when, and logs it', async () => {
    const s = setup();
    s.tx.invoiceNote.findFirst.mockResolvedValue(noteLookup());
    s.tx.invoiceNote.updateMany.mockResolvedValue({ count: 1 });
    s.prisma.invoiceNote.findUniqueOrThrow.mockResolvedValue(
      noteRow({ kind: 'DEBIT', paidAt: new Date('2026-12-06T06:00:00.000Z') }),
    );
    const out = await s.service.setPaid(as('ACCOUNTS', OTHER), NOTE, true);
    expect(s.tx.invoiceNote.updateMany).toHaveBeenCalledWith({
      where: { id: NOTE, paidAt: null },
      data: { paidAt: new Date('2026-12-06T06:00:00.000Z'), paidById: OTHER },
    });
    expect(s.tx.invoiceNotePaidChange.create).toHaveBeenCalledWith({
      data: {
        noteId: NOTE,
        fromPaid: false,
        toPaid: true,
        changedById: OTHER,
      },
    });
    expect(out.paidAt).toBe('2026-12-06T06:00:00.000Z');
    expect(
      s.prisma.invoiceNote.findUniqueOrThrow.mock.calls[0]?.[0].where,
    ).toEqual({ id: NOTE });
  });

  it('takes the payment back and logs the reversal', async () => {
    const s = setup();
    s.tx.invoiceNote.findFirst.mockResolvedValue(
      noteLookup({ paidAt: new Date() }),
    );
    s.tx.invoiceNote.updateMany.mockResolvedValue({ count: 1 });
    await s.service.setPaid(caller, NOTE, false);
    expect(s.tx.invoiceNote.updateMany).toHaveBeenCalledWith({
      where: { id: NOTE, paidAt: { not: null } },
      data: { paidAt: null, paidById: null },
    });
    expect(s.tx.invoiceNotePaidChange.create).toHaveBeenCalledWith({
      data: {
        noteId: NOTE,
        fromPaid: true,
        toPaid: false,
        changedById: ME,
      },
    });
  });

  it('paying a note that is already paid is a 409 with no log row', async () => {
    const s = setup();
    s.tx.invoiceNote.findFirst.mockResolvedValue(noteLookup());
    s.tx.invoiceNote.updateMany.mockResolvedValue({ count: 0 });
    await expect(s.service.setPaid(caller, NOTE, true)).rejects.toThrow(
      new ConflictException('DN/26-27/0007 is already paid.'),
    );
    expect(s.tx.invoiceNotePaidChange.create).not.toHaveBeenCalled();
  });

  it('un-paying a note that is not marked paid is a 409 with no log row', async () => {
    const s = setup();
    s.tx.invoiceNote.findFirst.mockResolvedValue(noteLookup());
    s.tx.invoiceNote.updateMany.mockResolvedValue({ count: 0 });
    await expect(s.service.setPaid(caller, NOTE, false)).rejects.toThrow(
      new ConflictException('DN/26-27/0007 is not marked paid.'),
    );
    expect(s.tx.invoiceNotePaidChange.create).not.toHaveBeenCalled();
  });
});

describe('InvoiceNotesService.raise', () => {
  const credit = (over: Partial<CreateInvoiceNoteDto> = {}) =>
    ({
      invoiceId: INVOICE,
      kind: 'CREDIT',
      reason: 'CORRECTION',
      amountPaise: 100000,
      description: 'Fee corrected',
      ...over,
    }) as CreateInvoiceNoteDto;

  /** A raise over a locked invoice: lock row, then the counter row. */
  function raising(
    invoice: Record<string, unknown> = {},
    opts: {
      credited?: number | null;
      creditedExempt?: number | null;
      seq?: number;
    } = {},
  ) {
    const s = setup();
    s.tx.$queryRaw
      .mockResolvedValueOnce([locked(invoice)])
      .mockResolvedValue([{ lastSeq: opts.seq ?? 1 }]);
    s.tx.invoiceNote.aggregate.mockResolvedValue({
      _sum: {
        totalPaise: opts.credited ?? null,
        exemptPaise: opts.creditedExempt ?? null,
      },
    });
    return s;
  }
  const created = (s: ReturnType<typeof setup>) =>
    s.tx.invoiceNote.create.mock.calls[0]?.[0].data;

  describe('shape', () => {
    it('refuses a debit note with a reason other than a correction, before any lookup', async () => {
      const s = raising();
      for (const reason of ['REPLACEMENT', 'CANCELLATION'] as const) {
        await expect(
          s.service.raise(caller, credit({ kind: 'DEBIT', reason })),
        ).rejects.toThrow(
          new BadRequestException('A debit note can only correct an invoice.'),
        );
      }
      expect(s.prisma.invoice.findFirst).not.toHaveBeenCalled();
      expect(s.prisma.$transaction).not.toHaveBeenCalled();
    });

    it('refuses an amount on a cancellation', async () => {
      const s = raising();
      await expect(
        s.service.raise(
          caller,
          credit({ reason: 'CANCELLATION', amountPaise: 100 }),
        ),
      ).rejects.toThrow(
        new BadRequestException(
          'A cancellation credits the whole invoice; leave the amount out.',
        ),
      );
      expect(s.prisma.$transaction).not.toHaveBeenCalled();
    });

    it('refuses a missing amount on any other reason', async () => {
      const s = raising();
      for (const reason of ['CORRECTION', 'REPLACEMENT'] as const) {
        await expect(
          s.service.raise(caller, credit({ reason, amountPaise: undefined })),
        ).rejects.toThrow(
          new BadRequestException('Enter the amount before tax.'),
        );
      }
      expect(s.prisma.$transaction).not.toHaveBeenCalled();
    });

    it('treats a null amount as missing, so it can not write a zero-value note', async () => {
      const s = raising();
      const body = {
        ...credit(),
        amountPaise: null,
      } as unknown as CreateInvoiceNoteDto;
      await expect(s.service.raise(caller, body)).rejects.toThrow(
        new BadRequestException('Enter the amount before tax.'),
      );
      expect(s.tx.invoiceNote.create).not.toHaveBeenCalled();
    });

    it('treats a null amount on a cancellation as left out', async () => {
      const s = raising();
      const body = {
        ...credit({ reason: 'CANCELLATION' }),
        amountPaise: null,
      } as unknown as CreateInvoiceNoteDto;
      await s.service.raise(caller, body);
      expect(created(s)).toMatchObject({ totalPaise: 118000 });
    });
  });

  describe('scope', () => {
    it('answers 404 for an out-of-scope invoice and starts no transaction', async () => {
      const s = raising();
      s.prisma.invoice.findFirst.mockResolvedValue(null);
      await expect(
        s.service.raise(as('MANAGER', OTHER), credit()),
      ).rejects.toThrow(new NotFoundException(INVOICE_NOT_FOUND));
      expect(s.prisma.invoice.findFirst).toHaveBeenCalledWith({
        where: {
          AND: [{ id: INVOICE }, { client: { managerId: OTHER } }],
        },
        select: { id: true },
      });
      expect(s.prisma.$transaction).not.toHaveBeenCalled();
    });

    it('answers 404 when the lock finds no invoice row', async () => {
      const s = setup();
      s.tx.$queryRaw.mockResolvedValueOnce([]);
      await expect(s.service.raise(caller, credit())).rejects.toThrow(
        new NotFoundException(INVOICE_NOT_FOUND),
      );
      expect(s.tx.invoiceNote.create).not.toHaveBeenCalled();
    });

    it('re-checks scope under the lock, with the transaction client', async () => {
      const s = setup();
      s.tx.$queryRaw.mockResolvedValueOnce([locked()]);
      s.tx.invoice.findFirst.mockResolvedValue(null);
      await expect(s.service.raise(as('ACCOUNTS'), credit())).rejects.toThrow(
        new NotFoundException(INVOICE_NOT_FOUND),
      );
      expect(s.tx.invoice.findFirst).toHaveBeenCalledWith({
        where: {
          AND: [{ id: INVOICE }, invoiceScope(as('ACCOUNTS'))],
        },
        select: { id: true },
      });
      expect(s.tx.invoiceNote.create).not.toHaveBeenCalled();
    });

    it('refuses a void invoice with 409', async () => {
      const s = raising({ status: 'VOID', number: 'INV-5' });
      await expect(s.service.raise(caller, credit())).rejects.toThrow(
        new ConflictException('INV-5 is void.'),
      );
      expect(s.tx.invoiceNote.create).not.toHaveBeenCalled();
      expect(s.tx.invoice.update).not.toHaveBeenCalled();
    });
  });

  describe('the candidate a replacement credit note is for (T-2524, D-22523)', () => {
    const LINE_A = '11111111-1111-4111-8111-111111111111';
    const LINE_B = '22222222-2222-4222-8222-222222222222';
    const lineRow = (id: string, candidateName = 'Deepa A') => ({
      id,
      candidateName,
      requirementTitle: 'Telecaller',
      feePaise: 100000,
    });
    const replacement = (over: Partial<CreateInvoiceNoteDto> = {}) =>
      credit({ reason: 'REPLACEMENT', ...over });
    const withLines = (...ids: string[]) => {
      const s = raising();
      s.tx.invoiceLine.findMany.mockResolvedValue(ids.map((id) => lineRow(id)));
      return s;
    };

    it('fills in the only one it could be for, read on this invoice inside the lock', async () => {
      const s = withLines(LINE_A);
      await s.service.raise(caller, replacement());
      expect(created(s)).toMatchObject({ invoiceLineId: LINE_A });
      expect(s.tx.invoiceLine.findMany.mock.calls[0]?.[0]).toMatchObject({
        where: { AND: [{ invoiceId: INVOICE }, CREDITABLE_LINE] },
        take: MAX_INVOICE_LINES,
      });
    });

    it('must be chosen when it could be for several', async () => {
      const s = withLines(LINE_A, LINE_B);
      for (const invoiceLineId of [undefined, null]) {
        s.tx.$queryRaw.mockResolvedValueOnce([locked()]);
        await expect(
          s.service.raise(caller, replacement({ invoiceLineId })),
        ).rejects.toThrow(new BadRequestException(CHOOSE_CANDIDATE));
      }
      expect(s.tx.invoiceNote.create).not.toHaveBeenCalled();
      expect(s.tx.invoice.update).not.toHaveBeenCalled();
    });

    it('keeps the chosen one', async () => {
      const s = withLines(LINE_A, LINE_B);
      await s.service.raise(caller, replacement({ invoiceLineId: LINE_B }));
      expect(created(s)).toMatchObject({ invoiceLineId: LINE_B });
    });

    it('stays without one when nobody on the invoice dropped or has a case', async () => {
      const s = withLines();
      await s.service.raise(caller, replacement());
      expect(created(s)).toMatchObject({ invoiceLineId: null });
    });

    it('is 404 for a line of another invoice, and 400 for one still working', async () => {
      const other = withLines(LINE_A);
      await expect(
        other.service.raise(caller, replacement({ invoiceLineId: LINE_B })),
      ).rejects.toThrow(new NotFoundException(LINE_NOT_ON_INVOICE));
      expect(other.tx.invoiceLine.count).toHaveBeenCalledWith({
        where: { id: LINE_B, invoiceId: INVOICE, archivedAt: null },
      });
      const working = withLines(LINE_A);
      working.tx.invoiceLine.count.mockResolvedValue(1);
      await expect(
        working.service.raise(caller, replacement({ invoiceLineId: LINE_B })),
      ).rejects.toThrow(new BadRequestException(LINE_NOT_CREDITABLE));
      expect(working.tx.invoiceNote.create).not.toHaveBeenCalled();
    });

    it('is refused on any other note, before any lookup', async () => {
      const s = withLines(LINE_A);
      for (const over of [
        { reason: 'CORRECTION' },
        { reason: 'CANCELLATION', amountPaise: undefined },
        { kind: 'DEBIT', reason: 'CORRECTION' },
      ] as const) {
        await expect(
          s.service.raise(caller, credit({ ...over, invoiceLineId: LINE_A })),
        ).rejects.toThrow(new BadRequestException(LINE_NOT_WANTED));
      }
      expect(s.prisma.$transaction).not.toHaveBeenCalled();
    });

    it('is null on a correction, and no line is read', async () => {
      const s = withLines(LINE_A);
      await s.service.raise(caller, credit());
      expect(created(s)).toMatchObject({ invoiceLineId: null });
      expect(s.tx.invoiceLine.findMany).not.toHaveBeenCalled();
    });

    it('answers with the name on the line, or null', async () => {
      const s = withLines(LINE_A);
      expect(
        (await s.service.raise(caller, replacement())).candidateName,
      ).toBeNull();
      const named = withLines(LINE_A);
      named.prisma.invoiceNote.findUniqueOrThrow.mockResolvedValue(
        noteRow({ invoiceLine: { candidateName: 'Deepa A' } }),
      );
      const note = await named.service.raise(caller, replacement());
      expect(note.candidateName).toBe('Deepa A');
      expect(note).not.toHaveProperty('invoiceLine');
    });

    it('lists the possible ones for the form, in scope', async () => {
      const s = setup();
      s.prisma.invoiceLine.findMany.mockResolvedValue([lineRow(LINE_A)]);
      expect(await s.service.replacementLines(caller, INVOICE)).toEqual({
        items: [lineRow(LINE_A)],
      });
      s.prisma.invoice.findFirst.mockResolvedValue(null);
      s.prisma.invoiceLine.findMany.mockClear();
      await expect(
        s.service.replacementLines(as('MANAGER', OTHER), INVOICE),
      ).rejects.toThrow(new NotFoundException(INVOICE_NOT_FOUND));
      expect(s.prisma.invoice.findFirst).toHaveBeenLastCalledWith({
        where: { AND: [{ id: INVOICE }, invoiceScope(as('MANAGER', OTHER))] },
        select: { id: true },
      });
      expect(s.prisma.invoiceLine.findMany).not.toHaveBeenCalled();
    });
  });

  describe('a credit note', () => {
    it('within what is owed settles the whole total and numbers the note', async () => {
      const s = raising();
      const out = await s.service.raise(caller, credit());
      expect(created(s)).toEqual({
        agencyId: AGENCY,
        invoiceId: INVOICE,
        invoiceLineId: null,
        kind: 'CREDIT',
        reason: 'CORRECTION',
        financialYear: '2026-27',
        seq: 1,
        number: 'CN/26-27/0001',
        noteDate: toDbDate('2026-12-06'),
        description: 'Fee corrected',
        subtotalPaise: 100000,
        exemptPaise: 0,
        gstRatePercent: 18,
        cgstPaise: 9000,
        sgstPaise: 9000,
        igstPaise: 0,
        totalPaise: 118000,
        excessPaise: 0,
        excessMode: null,
        createdById: ME,
      });
      expect(s.tx.invoice.update).toHaveBeenCalledWith({
        where: { id: INVOICE },
        data: {
          settledPaise: { increment: 118000 },
          offsetPaise: { increment: 118000 },
        },
      });
      expect(out.id).toBe(NOTE);
      expect(
        s.prisma.invoiceNote.findUniqueOrThrow.mock.calls[0]?.[0].where,
      ).toEqual({ id: NOTE });
    });

    it('takes the next number of the year and kind from the counter', async () => {
      const s = raising({}, { seq: 41 });
      await s.service.raise(caller, credit());
      const counter = s.tx.$queryRaw.mock.calls[1] ?? [];
      expect(counter.slice(1)).toEqual([AGENCY, '2026-27', 'CREDIT']);
      expect(created(s)).toMatchObject({ seq: 41, number: 'CN/26-27/0041' });
    });

    it('uses the IGST of an inter-state invoice', async () => {
      const s = raising({ interState: true });
      await s.service.raise(caller, credit());
      expect(created(s)).toMatchObject({
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 18000,
        totalPaise: 118000,
      });
    });

    it('works the tax out at the rate of the invoice, not a default', async () => {
      const s = raising({ gstRatePercent: 5, totalPaise: 105000 });
      await s.service.raise(caller, credit());
      expect(created(s)).toMatchObject({
        gstRatePercent: 5,
        cgstPaise: 2500,
        sgstPaise: 2500,
        totalPaise: 105000,
      });
    });

    it('settles only what is owed and holds the rest when the raiser says so', async () => {
      const s = raising({ settledPaise: 68000 });
      await s.service.raise(caller, credit({ excessMode: 'HELD' }));
      expect(created(s)).toMatchObject({
        totalPaise: 118000,
        excessPaise: 68000,
        excessMode: 'HELD',
      });
      expect(s.tx.invoice.update.mock.calls[0]?.[0].data).toEqual({
        settledPaise: { increment: 50000 },
        offsetPaise: { increment: 50000 },
      });
    });

    it('can refund the part over what is owed', async () => {
      const s = raising({ settledPaise: 68000 });
      await s.service.raise(caller, credit({ excessMode: 'REFUNDED' }));
      expect(created(s)).toMatchObject({
        excessPaise: 68000,
        excessMode: 'REFUNDED',
      });
    });

    it('refuses a credit over what is owed unless held or refunded, naming the amounts', async () => {
      const s = raising({ settledPaise: 68000 });
      await expect(s.service.raise(caller, credit())).rejects.toThrow(
        new BadRequestException(
          'INV-1 owes ₹500, so ₹680 of this credit note is more than it owes. Choose whether to hold it as client credit or refund it.',
        ),
      );
      expect(s.tx.invoiceNote.create).not.toHaveBeenCalled();
    });

    it('on a paid invoice the whole credit is excess and the invoice is not touched', async () => {
      const s = raising({ settledPaise: 118000 });
      await s.service.raise(
        caller,
        credit({ amountPaise: 10000, excessMode: 'REFUNDED' }),
      );
      expect(created(s)).toMatchObject({
        totalPaise: 11800,
        excessPaise: 11800,
        excessMode: 'REFUNDED',
      });
      expect(s.tx.invoice.update).not.toHaveBeenCalled();
    });

    it('on a paid invoice without a mode is refused', async () => {
      const s = raising({ settledPaise: 118000 });
      await expect(
        s.service.raise(caller, credit({ amountPaise: 10000 })),
      ).rejects.toThrow(BadRequestException);
    });

    it('over-settled invoices count as owing nothing, never a negative amount', async () => {
      const s = raising({ settledPaise: 150000 });
      await s.service.raise(
        caller,
        credit({ amountPaise: 10000, excessMode: 'HELD' }),
      );
      expect(created(s)).toMatchObject({ excessPaise: 11800 });
      expect(s.tx.invoice.update).not.toHaveBeenCalled();
    });

    it('refuses a mode when the credit fits within what is owed', async () => {
      const s = raising();
      await expect(
        s.service.raise(caller, credit({ excessMode: 'HELD' })),
      ).rejects.toThrow(
        new BadRequestException(
          'This credit note fits within what INV-1 owes, so there is nothing to hold or refund.',
        ),
      );
      expect(s.tx.invoiceNote.create).not.toHaveBeenCalled();
    });

    describe('what is left to credit', () => {
      // A 0% invoice of 100000, so the note's total equals its amount.
      const flat = {
        gstRatePercent: 0,
        subtotalPaise: 100000,
        totalPaise: 100000,
      };

      it('refuses a credit above the part not credited yet', async () => {
        const s = raising(flat, { credited: 70000 });
        await expect(
          s.service.raise(caller, credit({ amountPaise: 40000 })),
        ).rejects.toThrow(
          new BadRequestException(
            'The credit note with tax can not be more than the ₹300 of INV-1 not credited yet.',
          ),
        );
        expect(s.tx.invoiceNote.create).not.toHaveBeenCalled();
      });

      it('accepts a credit equal to the part not credited yet', async () => {
        const s = raising(flat, { credited: 70000 });
        await s.service.raise(caller, credit({ amountPaise: 30000 }));
        expect(created(s)).toMatchObject({ totalPaise: 30000 });
        expect(
          s.tx.invoice.update.mock.calls[0]?.[0].data.settledPaise,
        ).toEqual({
          increment: 30000,
        });
      });

      it('sums only credit notes of this invoice', async () => {
        const s = raising(flat, { credited: 70000 });
        await s.service.raise(caller, credit({ amountPaise: 1000 }));
        expect(s.tx.invoiceNote.aggregate).toHaveBeenCalledWith({
          where: { invoiceId: INVOICE, kind: 'CREDIT' },
          _sum: { totalPaise: true },
        });
      });

      it('a fully credited invoice has no room left', async () => {
        const s = raising(flat, { credited: 100000 });
        await expect(
          s.service.raise(caller, credit({ amountPaise: 1 })),
        ).rejects.toThrow(
          new BadRequestException(
            'The credit note with tax can not be more than the ₹0 of INV-1 not credited yet.',
          ),
        );
      });
    });

    describe('a cancellation', () => {
      const cancel = credit({ reason: 'CANCELLATION', amountPaise: undefined });

      it('copies the tax split of the invoice and settles the whole total', async () => {
        const s = raising();
        await s.service.raise(caller, cancel);
        expect(created(s)).toMatchObject({
          reason: 'CANCELLATION',
          subtotalPaise: 100000,
          exemptPaise: 0,
          cgstPaise: 9000,
          sgstPaise: 9000,
          igstPaise: 0,
          totalPaise: 118000,
          gstRatePercent: 18,
        });
        expect(
          s.tx.invoice.update.mock.calls[0]?.[0].data.settledPaise,
        ).toEqual({
          increment: 118000,
        });
      });

      it('copies the pure-agent part of the invoice', async () => {
        const s = raising({ exemptPaise: 20000 });
        await s.service.raise(caller, cancel);
        expect(created(s)).toMatchObject({ exemptPaise: 20000 });
      });

      it('needs the whole invoice still owed', async () => {
        const s = raising({ settledPaise: 10000 });
        await expect(s.service.raise(caller, cancel)).rejects.toThrow(
          new ConflictException(
            'INV-1 has been paid or credited in part, so it can not be cancelled in full. Raise a correction credit note for ₹1,080 or less.',
          ),
        );
        expect(s.tx.invoiceNote.create).not.toHaveBeenCalled();
      });

      it('refuses an exempt part', async () => {
        const s = raising({ exemptPaise: 20000 });
        await expect(
          s.service.raise(caller, { ...cancel, exemptPaise: 500 }),
        ).rejects.toThrow(
          new BadRequestException(
            'A cancellation credits the whole invoice, pure-agent part included; leave it out.',
          ),
        );
      });
    });
  });

  describe('a debit note', () => {
    const debit = (over: Partial<CreateInvoiceNoteDto> = {}) =>
      credit({ kind: 'DEBIT', amountPaise: 10000, ...over });

    it('is numbered DN, adds tax at the invoice rate and never settles the invoice', async () => {
      const s = raising();
      await s.service.raise(caller, debit());
      expect(created(s)).toMatchObject({
        kind: 'DEBIT',
        number: 'DN/26-27/0001',
        subtotalPaise: 10000,
        cgstPaise: 900,
        sgstPaise: 900,
        totalPaise: 11800,
        excessPaise: 0,
        excessMode: null,
      });
      expect(s.tx.$queryRaw.mock.calls[1]?.slice(1)).toEqual([
        AGENCY,
        '2026-27',
        'DEBIT',
      ]);
      expect(s.tx.invoice.update).not.toHaveBeenCalled();
      expect(s.tx.invoiceNote.aggregate).not.toHaveBeenCalled();
    });

    it('is not held back by the credit room of the invoice', async () => {
      const s = raising({ settledPaise: 118000 });
      await s.service.raise(caller, debit({ amountPaise: 500000 }));
      expect(created(s)).toMatchObject({ totalPaise: 590000 });
    });

    it('refuses an excess mode', async () => {
      const s = raising();
      await expect(
        s.service.raise(caller, debit({ excessMode: 'HELD' })),
      ).rejects.toThrow(
        new BadRequestException('Only a credit note can be held or refunded.'),
      );
      expect(s.tx.invoiceNote.create).not.toHaveBeenCalled();
    });
  });

  describe('the part without GST', () => {
    const pure = { exemptPaise: 20000 };

    it('taxes only the rest of the amount, and the total still adds the whole amount', async () => {
      const s = raising(pure);
      await s.service.raise(
        caller,
        credit({ amountPaise: 100000, exemptPaise: 20000 }),
      );
      // tax on 80000 at 18%: 7200 + 7200.
      expect(created(s)).toMatchObject({
        subtotalPaise: 100000,
        exemptPaise: 20000,
        cgstPaise: 7200,
        sgstPaise: 7200,
        totalPaise: 114400,
      });
    });

    it('refuses an exempt part on an invoice that has none', async () => {
      const s = raising({ exemptPaise: 0 });
      await expect(
        s.service.raise(caller, credit({ exemptPaise: 500 })),
      ).rejects.toThrow(
        new BadRequestException(
          'INV-1 has no pure-agent reimbursement without GST.',
        ),
      );
    });

    it('refuses an exempt part above the amount; equal is allowed', async () => {
      const s = raising(pure);
      await expect(
        s.service.raise(
          caller,
          credit({ amountPaise: 1000, exemptPaise: 1001 }),
        ),
      ).rejects.toThrow(
        new BadRequestException(
          'The part without GST can not be more than the amount.',
        ),
      );
      const t = raising(pure);
      await t.service.raise(
        caller,
        credit({ amountPaise: 1000, exemptPaise: 1000 }),
      );
      expect(created(t)).toMatchObject({ totalPaise: 1000, cgstPaise: 0 });
    });

    it('caps what credit notes together credit of it, with the amount in the message', async () => {
      const s = raising(pure, { creditedExempt: 15000 });
      await expect(
        s.service.raise(
          caller,
          credit({ amountPaise: 10000, exemptPaise: 6000 }),
        ),
      ).rejects.toThrow(
        new BadRequestException(
          'Credit notes can not credit more than the ₹200 of pure-agent reimbursement INV-1 billed.',
        ),
      );
      expect(s.tx.invoiceNote.aggregate).toHaveBeenCalledWith({
        where: { invoiceId: INVOICE, kind: 'CREDIT' },
        _sum: { exemptPaise: true },
      });
    });

    it('accepts exactly the cap', async () => {
      const s = raising(pure, { creditedExempt: 15000 });
      await s.service.raise(
        caller,
        credit({ amountPaise: 10000, exemptPaise: 5000 }),
      );
      expect(created(s)).toMatchObject({ exemptPaise: 5000 });
    });

    it('does not cap a debit note by the credit total', async () => {
      const s = raising(pure, { creditedExempt: 20000 });
      await s.service.raise(
        caller,
        credit({ kind: 'DEBIT', amountPaise: 10000, exemptPaise: 6000 }),
      );
      expect(s.tx.invoiceNote.aggregate).not.toHaveBeenCalled();
      expect(created(s)).toMatchObject({ exemptPaise: 6000 });
    });

    it('a zero or missing exempt part is no exempt part', async () => {
      const s = raising({ exemptPaise: 0 });
      await s.service.raise(caller, credit({ exemptPaise: 0 }));
      expect(created(s)).toMatchObject({ exemptPaise: 0, totalPaise: 118000 });
    });
  });

  describe('the numbering', () => {
    it('refuses a note when the financial year turns over while it is raised', async () => {
      const s = setup();
      vi.setSystemTime(new Date('2027-03-31T18:29:59.000Z'));
      s.tx.$queryRaw.mockResolvedValueOnce([locked()]);
      s.tx.invoiceNote.aggregate.mockResolvedValue({
        _sum: { totalPaise: null },
      });
      s.tx.$queryRaw.mockImplementationOnce(async () => {
        // The counter row is taken just before India midnight; the clock then passes it.
        vi.setSystemTime(new Date('2027-03-31T18:30:00.000Z'));
        return [{ lastSeq: 9 }];
      });
      await expect(s.service.raise(caller, credit())).rejects.toThrow(
        new ConflictException(
          'The financial year changed while this note was being raised. Try again.',
        ),
      );
      expect(s.tx.invoiceNote.create).not.toHaveBeenCalled();
      expect(s.tx.invoice.update).not.toHaveBeenCalled();
    });

    it('a note raised on the last India evening of March belongs to the old year', async () => {
      const s = raising();
      vi.setSystemTime(new Date('2027-03-31T18:29:00.000Z'));
      await s.service.raise(caller, credit());
      expect(created(s)).toMatchObject({
        financialYear: '2026-27',
        number: 'CN/26-27/0001',
        noteDate: toDbDate('2027-03-31'),
      });
    });

    it('the first note after India midnight starts the new year', async () => {
      const s = raising();
      vi.setSystemTime(new Date('2027-03-31T18:30:00.000Z'));
      await s.service.raise(caller, credit());
      expect(created(s)).toMatchObject({
        financialYear: '2027-28',
        noteDate: toDbDate('2027-04-01'),
      });
      expect(s.tx.$queryRaw.mock.calls[1]?.[2]).toBe('2027-28');
    });

    it('fails loudly when the counter returns no row', async () => {
      const s = setup();
      s.tx.$queryRaw
        .mockResolvedValueOnce([locked()])
        .mockResolvedValueOnce([]);
      s.tx.invoiceNote.aggregate.mockResolvedValue({
        _sum: { totalPaise: null },
      });
      await expect(s.service.raise(caller, credit())).rejects.toThrow(
        new Error('The note counter returned no number.'),
      );
      expect(s.tx.invoiceNote.create).not.toHaveBeenCalled();
    });
  });
});

describe('InvoiceNotesService.raiseIn', () => {
  const dto = (over: Partial<CreateInvoiceNoteDto> = {}) =>
    ({
      invoiceId: INVOICE,
      kind: 'CREDIT',
      reason: 'CORRECTION',
      amountPaise: 100000,
      description: 'Dispute upheld',
      ...over,
    }) as CreateInvoiceNoteDto;

  function inTx(
    invoice: Record<string, unknown> = {},
    credited: number | null = null,
  ) {
    const s = setup();
    s.tx.$queryRaw
      .mockResolvedValueOnce([locked(invoice)])
      .mockResolvedValue([{ lastSeq: 1 }]);
    s.tx.invoiceNote.aggregate.mockResolvedValue({
      _sum: { totalPaise: credited, exemptPaise: null },
    });
    return s;
  }

  it('writes inside the transaction it is given, with no transaction of its own, and returns the id', async () => {
    const s = inTx();
    const id = await s.service.raiseIn(s.tx as never, caller, dto());
    expect(id).toBe(NOTE);
    expect(s.prisma.$transaction).not.toHaveBeenCalled();
    expect(s.prisma.invoice.findFirst).not.toHaveBeenCalled();
  });

  it('checks the shape itself', async () => {
    const s = inTx();
    await expect(
      s.service.raiseIn(s.tx as never, caller, dto({ amountPaise: undefined })),
    ).rejects.toThrow(new BadRequestException('Enter the amount before tax.'));
    expect(s.tx.$queryRaw).not.toHaveBeenCalled();
  });

  describe('withinOwed (a dispute resolution)', () => {
    it('is off by default: a credit over what is owed is excess, not "paid in full"', async () => {
      const s = inTx({ settledPaise: 118000 });
      await s.service.raiseIn(
        s.tx as never,
        caller,
        dto({ amountPaise: 5000, excessMode: 'HELD' }),
      );
      expect(s.tx.invoiceNote.create).toHaveBeenCalled();
    });

    it('refuses a fully paid invoice with 409', async () => {
      const s = inTx({ settledPaise: 118000 });
      await expect(
        s.service.raiseIn(s.tx as never, caller, dto(), { withinOwed: true }),
      ).rejects.toThrow(new ConflictException('INV-1 is paid in full.'));
      expect(s.tx.invoiceNote.create).not.toHaveBeenCalled();
    });

    it('refuses a credit above what is still owed, naming the owed amount', async () => {
      const s = inTx({ settledPaise: 78000 });
      await expect(
        s.service.raiseIn(s.tx as never, caller, dto(), { withinOwed: true }),
      ).rejects.toThrow(
        new BadRequestException(
          'The credit note with tax can not be more than the ₹400 INV-1 still owes.',
        ),
      );
    });

    it('accepts a credit equal to what is owed', async () => {
      const s = inTx({ settledPaise: 18000 });
      // 84746 + 18% tax (7627 + 7627) is exactly the 100000 still owed.
      await s.service.raiseIn(
        s.tx as never,
        caller,
        dto({ amountPaise: 84746 }),
        { withinOwed: true },
      );
      expect(s.tx.invoice.update.mock.calls[0]?.[0].data.settledPaise).toEqual({
        increment: 100000,
      });
    });
  });
});
