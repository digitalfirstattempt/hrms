import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { CreateInvoiceNoteDto } from './dto/create-invoice-note.dto.js';
import type { ListInvoiceNotesQuery } from './dto/list-invoice-notes.query.js';
import { InvoiceNotesService } from './invoice-notes.service.js';

const CALLER = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  role: 'ACCOUNTS' as const,
  name: 'Deepa',
  agencyId: '00000000-0000-4000-8000-000000000001',
};
const INVOICE = '33333333-3333-4333-8333-333333333333';
const NOTE = '55555555-5555-4555-8555-555555555555';
const PAGE = { page: 1, pageSize: 10 };

type Locked = {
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
const invoice = (over: Partial<Locked> = {}): Locked => ({
  number: 'FA/26-27/0001',
  clientName: 'Deepa Textiles',
  status: 'ISSUED',
  subtotalPaise: 100_000,
  exemptPaise: 0,
  gstRatePercent: 18,
  interState: false,
  cgstPaise: 9_000,
  sgstPaise: 9_000,
  igstPaise: 0,
  totalPaise: 118_000,
  settledPaise: 0,
  ...over,
});

const noteRow = (over: Record<string, unknown> = {}) => ({
  id: NOTE,
  number: 'CN/26-27/0001',
  kind: 'CREDIT',
  reason: 'CORRECTION',
  invoiceId: INVOICE,
  noteDate: new Date('2026-10-20T00:00:00Z'),
  description: 'Rate fix',
  subtotalPaise: 10_000,
  exemptPaise: 0,
  gstRatePercent: 18,
  cgstPaise: 900,
  sgstPaise: 900,
  igstPaise: 0,
  totalPaise: 11_800,
  excessPaise: 0,
  excessMode: null,
  createdAt: new Date('2026-10-20T05:00:00Z'),
  paidAt: null,
  paidBy: null,
  carriedLines: [],
  createdBy: { id: CALLER.id, name: 'Deepa' },
  invoice: {
    number: 'FA/26-27/0001',
    clientId: 'c',
    clientName: 'Deepa Textiles',
    status: 'ISSUED',
    totalPaise: 118_000,
    settledPaise: 0,
  },
  ...over,
});

function setup(locked: Locked | null = invoice(), credited = 0) {
  const raw = vi.fn();
  raw.mockResolvedValueOnce(locked ? [locked] : []);
  raw.mockResolvedValueOnce([{ lastSeq: 3 }]);
  const db = {
    $queryRaw: raw,
    invoice: {
      findFirst: vi.fn().mockResolvedValue({ id: INVOICE }),
      update: vi.fn().mockResolvedValue({}),
    },
    invoiceNote: {
      findMany: vi.fn().mockResolvedValue([noteRow()]),
      findFirst: vi.fn().mockResolvedValue({
        kind: 'DEBIT',
        number: 'DN/26-27/0001',
        paidAt: null,
        carriedLines: [],
      }),
      findUniqueOrThrow: vi.fn().mockResolvedValue(noteRow()),
      count: vi.fn().mockResolvedValue(1),
      groupBy: vi.fn().mockResolvedValue([
        { kind: 'CREDIT', _count: { _all: 2 }, _sum: { totalPaise: 500 } },
      ]),
      aggregate: vi
        .fn()
        .mockResolvedValue({
          _count: { _all: 0 },
          _sum: { totalPaise: credited, exemptPaise: 0, excessPaise: null },
        }),
      create: vi.fn().mockResolvedValue({ id: NOTE }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    invoiceNotePaidChange: { create: vi.fn().mockResolvedValue({}) },
  };
  const prisma = {
    ...db,
    $transaction: vi.fn(async (arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (tx: typeof db) => Promise<unknown>)(db)
        : Promise.all(arg as Promise<unknown>[]),
    ),
  };
  return {
    db,
    service: new InvoiceNotesService(prisma as unknown as PrismaService),
  };
}

const note = (over: Partial<CreateInvoiceNoteDto> = {}): CreateInvoiceNoteDto =>
  ({
    invoiceId: INVOICE,
    kind: 'CREDIT',
    reason: 'CORRECTION',
    description: 'Rate fix',
    amountPaise: 10_000,
    ...over,
  }) as CreateInvoiceNoteDto;

describe('InvoiceNotesService.list', () => {
  it('pages notes with totals by kind and the unpaid and held sums', async () => {
    const { service, db } = setup();
    db.invoiceNote.aggregate
      .mockResolvedValueOnce({ _count: { _all: 3 }, _sum: { totalPaise: 900 } })
      .mockResolvedValueOnce({ _sum: { excessPaise: 400 } });
    const out = await service.list(CALLER, {
      ...PAGE,
      invoiceId: INVOICE,
      q: 'deepa',
      kind: 'CREDIT',
      reason: 'CORRECTION',
    } as ListInvoiceNotesQuery);
    expect(out).toMatchObject({
      total: 1,
      creditCount: 2,
      creditPaise: 500,
      debitCount: 0,
      debitPaise: 0,
      debitUnpaidCount: 3,
      debitUnpaidPaise: 900,
      heldCreditPaise: 400,
    });
    expect(out.items[0]).toMatchObject({
      invoiceNumber: 'FA/26-27/0001',
      noteDate: '2026-10-20',
      outstandingPaise: 118_000,
      carriedOn: null,
      paidAt: null,
    });
  });

  it('shows where a carried note is billed and defaults empty sums', async () => {
    const { service, db } = setup();
    db.invoiceNote.findMany.mockResolvedValue([
      noteRow({
        carriedLines: [{ invoice: { id: 'i2', number: 'FA/26-27/0009' } }],
        paidAt: new Date('2026-10-21T05:00:00Z'),
      }),
    ]);
    db.invoiceNote.groupBy.mockResolvedValue([]);
    db.invoiceNote.aggregate.mockResolvedValue({
      _count: { _all: 0 },
      _sum: { totalPaise: null, excessPaise: null },
    });
    const out = await service.list(CALLER, PAGE as ListInvoiceNotesQuery);
    expect(out.items[0]).toMatchObject({
      carriedOn: { invoiceId: 'i2', number: 'FA/26-27/0009' },
      paidAt: '2026-10-21T05:00:00.000Z',
    });
    expect(out).toMatchObject({
      creditCount: 0,
      debitPaise: 0,
      debitUnpaidPaise: 0,
      heldCreditPaise: 0,
    });
  });
});

describe('InvoiceNotesService.setPaid', () => {
  it('404s a note outside the scope', async () => {
    const { service, db } = setup();
    db.invoiceNote.findFirst.mockResolvedValue(null);
    await expect(service.setPaid(CALLER, NOTE, true)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('refuses a note carried onto an invoice', async () => {
    const { service, db } = setup();
    db.invoiceNote.findFirst.mockResolvedValue({
      kind: 'DEBIT',
      number: 'DN/26-27/0001',
      paidAt: null,
      carriedLines: [{ invoice: { number: 'FA/26-27/0009' } }],
    });
    await expect(service.setPaid(CALLER, NOTE, true)).rejects.toThrow(
      'carried onto invoice FA/26-27/0009',
    );
  });

  it('refuses a credit note', async () => {
    const { service, db } = setup();
    db.invoiceNote.findFirst.mockResolvedValue({
      kind: 'CREDIT',
      number: 'CN/26-27/0001',
      paidAt: null,
      carriedLines: [],
    });
    await expect(service.setPaid(CALLER, NOTE, true)).rejects.toThrow(
      'Only a debit note is paid by the client.',
    );
  });

  it('409s a repeat in either direction', async () => {
    const paid = setup();
    paid.db.invoiceNote.updateMany.mockResolvedValue({ count: 0 });
    await expect(paid.service.setPaid(CALLER, NOTE, true)).rejects.toThrow(
      'is already paid.',
    );
    const unpaid = setup();
    unpaid.db.invoiceNote.updateMany.mockResolvedValue({ count: 0 });
    await expect(unpaid.service.setPaid(CALLER, NOTE, false)).rejects.toThrow(
      'is not marked paid.',
    );
  });

  it('marks paid and unpaid with a log row each', async () => {
    const paid = setup();
    await paid.service.setPaid(CALLER, NOTE, true);
    expect(paid.db.invoiceNote.updateMany.mock.calls[0]?.[0].data).toMatchObject({
      paidById: CALLER.id,
    });
    expect(paid.db.invoiceNotePaidChange.create.mock.calls[0]?.[0].data).toMatchObject(
      { fromPaid: false, toPaid: true },
    );
    const unpaid = setup();
    await unpaid.service.setPaid(CALLER, NOTE, false);
    expect(unpaid.db.invoiceNote.updateMany.mock.calls[0]?.[0].data).toEqual({
      paidAt: null,
      paidById: null,
    });
  });
});

describe('InvoiceNotesService.raise shape checks', () => {
  it('lets a debit note only correct', async () => {
    const { service } = setup();
    await expect(
      service.raise(CALLER, note({ kind: 'DEBIT', reason: 'CANCELLATION' })),
    ).rejects.toThrow('A debit note can only correct an invoice.');
  });

  it('wants an amount, except for a cancellation which takes none', async () => {
    const { service } = setup();
    await expect(
      service.raise(CALLER, note({ amountPaise: undefined })),
    ).rejects.toThrow('Enter the amount before tax.');
    await expect(
      service.raise(CALLER, note({ reason: 'CANCELLATION' })),
    ).rejects.toThrow('leave the amount out');
  });

  it('404s an invoice outside the scope', async () => {
    const { service, db } = setup();
    db.invoice.findFirst.mockResolvedValue(null);
    await expect(service.raise(CALLER, note())).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('InvoiceNotesService.raiseIn', () => {
  it('404s when the lock finds no invoice', async () => {
    const { service } = setup(null);
    await expect(service.raise(CALLER, note())).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('409s a void invoice', async () => {
    const { service } = setup(invoice({ status: 'VOID' }));
    await expect(service.raise(CALLER, note())).rejects.toThrow('is void.');
  });

  describe('pure-agent part', () => {
    it('refuses it on a cancellation, on an invoice without one, and over the amount', async () => {
      await expect(
        setup(invoice({ exemptPaise: 500 })).service.raise(
          CALLER,
          note({ reason: 'CANCELLATION', amountPaise: undefined, exemptPaise: 100 }),
        ),
      ).rejects.toThrow('leave it out');
      await expect(
        setup().service.raise(CALLER, note({ exemptPaise: 100 })),
      ).rejects.toThrow('has no pure-agent reimbursement');
      await expect(
        setup(invoice({ exemptPaise: 50_000 })).service.raise(
          CALLER,
          note({ exemptPaise: 20_000 }),
        ),
      ).rejects.toThrow('can not be more than the amount');
    });

    it('caps what credit notes together credit of it', async () => {
      const { service, db } = setup(invoice({ exemptPaise: 5_000 }));
      db.invoiceNote.aggregate.mockResolvedValue({
        _sum: { exemptPaise: 4_500, totalPaise: 0 },
      });
      await expect(
        service.raise(CALLER, note({ exemptPaise: 1_000 })),
      ).rejects.toThrow('pure-agent reimbursement');
    });

    it('takes the part out of the taxable amount', async () => {
      const { service, db } = setup(invoice({ exemptPaise: 5_000 }));
      db.invoiceNote.aggregate.mockResolvedValue({
        _sum: { exemptPaise: 0, totalPaise: 0 },
      });
      await service.raise(CALLER, note({ exemptPaise: 4_000 }));
      expect(db.invoiceNote.create.mock.calls[0]?.[0].data).toMatchObject({
        subtotalPaise: 10_000,
        exemptPaise: 4_000,
        totalPaise: 11_080,
      });
    });

    it('does not check the credited part for a debit note', async () => {
      const { service, db } = setup(invoice({ exemptPaise: 5_000 }));
      await service.raise(
        CALLER,
        note({ kind: 'DEBIT', exemptPaise: 1_000 }),
      );
      expect(db.invoiceNote.create).toHaveBeenCalled();
    });
  });

  describe('credit notes', () => {
    it('settles a credit within what is owed and numbers it', async () => {
      const { service, db } = setup();
      await service.raise(CALLER, note());
      const data = db.invoiceNote.create.mock.calls[0]?.[0].data;
      expect(data).toMatchObject({
        agencyId: CALLER.agencyId,
        totalPaise: 11_800,
        cgstPaise: 900,
        sgstPaise: 900,
        excessPaise: 0,
        excessMode: null,
        seq: 3,
      });
      expect(data.number).toMatch(/^CN\/\d\d-\d\d\/0003$/);
      expect(db.invoice.update).toHaveBeenCalledWith({
        where: { id: INVOICE },
        data: {
          settledPaise: { increment: 11_800 },
          offsetPaise: { increment: 11_800 },
        },
      });
    });

    it('charges IGST on an inter-state invoice', async () => {
      const { service, db } = setup(invoice({ interState: true }));
      await service.raise(CALLER, note());
      expect(db.invoiceNote.create.mock.calls[0]?.[0].data).toMatchObject({
        igstPaise: 1_800,
        cgstPaise: 0,
      });
    });

    it('refuses to hold or refund when the credit fits what is owed', async () => {
      const { service } = setup();
      await expect(
        service.raise(CALLER, note({ excessMode: 'HELD' })),
      ).rejects.toThrow('nothing to hold or refund');
    });

    it('asks how to treat the part more than is owed, then records it', async () => {
      const ask = setup(invoice({ settledPaise: 115_000 }));
      await expect(ask.service.raise(CALLER, note())).rejects.toThrow(
        'Choose whether to hold it',
      );
      const held = setup(invoice({ settledPaise: 115_000 }));
      await held.service.raise(CALLER, note({ excessMode: 'HELD' }));
      expect(held.db.invoiceNote.create.mock.calls[0]?.[0].data).toMatchObject({
        excessPaise: 8_800,
        excessMode: 'HELD',
      });
      expect(held.db.invoice.update.mock.calls[0]?.[0].data.settledPaise).toEqual({
        increment: 3_000,
      });
    });

    it('does not touch the invoice when the whole credit is excess', async () => {
      const { service, db } = setup(invoice({ settledPaise: 118_000 }));
      await service.raise(CALLER, note({ excessMode: 'REFUNDED' }));
      expect(db.invoice.update).not.toHaveBeenCalled();
    });

    it('refuses credits that together pass the invoice total', async () => {
      const { service } = setup(invoice(), 110_000);
      await expect(service.raise(CALLER, note())).rejects.toThrow(
        'not credited yet',
      );
    });

    it('cancels in full only an invoice still wholly owed, copying its tax', async () => {
      const part = setup(invoice({ settledPaise: 1_000 }));
      await expect(
        part.service.raise(
          CALLER,
          note({ reason: 'CANCELLATION', amountPaise: undefined }),
        ),
      ).rejects.toThrow('can not be cancelled in full');
      const ok = setup();
      await ok.service.raise(
        CALLER,
        note({ reason: 'CANCELLATION', amountPaise: undefined }),
      );
      expect(ok.db.invoiceNote.create.mock.calls[0]?.[0].data).toMatchObject({
        subtotalPaise: 100_000,
        totalPaise: 118_000,
        cgstPaise: 9_000,
      });
    });

    it('refuses a held or refunded part on a debit note', async () => {
      const { service } = setup();
      await expect(
        service.raise(CALLER, note({ kind: 'DEBIT', excessMode: 'HELD' })),
      ).rejects.toThrow('Only a credit note can be held or refunded.');
    });

    it('records a debit note without settling anything', async () => {
      const { service, db } = setup();
      await service.raise(CALLER, note({ kind: 'DEBIT' }));
      expect(db.invoice.update).not.toHaveBeenCalled();
      expect(db.invoiceNote.create.mock.calls[0]?.[0].data.number).toMatch(
        /^DN\//,
      );
    });
  });

  describe('as a dispute resolution (within what is owed)', () => {
    it('refuses a credit on a paid invoice and one over what is owed', async () => {
      const { service, db } = setup(invoice({ settledPaise: 118_000 }));
      await expect(
        service.raiseIn(db as unknown as Prisma.TransactionClient, CALLER, note(), {
          withinOwed: true,
        }),
      ).rejects.toThrow('is paid in full.');
      const over = setup(invoice({ settledPaise: 115_000 }));
      await expect(
        over.service.raiseIn(
          over.db as unknown as Prisma.TransactionClient,
          CALLER,
          note(),
          { withinOwed: true },
        ),
      ).rejects.toThrow('still owes');
    });
  });

  it('409s when the financial year turns over while raising', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2027-03-31T10:00:00Z'));
      const { service, db } = setup();
      db.$queryRaw.mockReset();
      db.$queryRaw.mockResolvedValueOnce([invoice()]);
      db.$queryRaw.mockImplementationOnce(() => {
        vi.setSystemTime(new Date('2027-04-01T10:00:00Z'));
        return Promise.resolve([{ lastSeq: 1 }]);
      });
      await expect(service.raise(CALLER, note())).rejects.toBeInstanceOf(
        ConflictException,
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('fails loudly when the counter returns no row', async () => {
    const { service, db } = setup();
    db.$queryRaw.mockReset();
    db.$queryRaw.mockResolvedValueOnce([invoice()]);
    db.$queryRaw.mockResolvedValueOnce([]);
    await expect(service.raise(CALLER, note())).rejects.toThrow(
      'The note counter returned no number.',
    );
  });
});

describe('InvoiceNotesService.raise', () => {
  it('rejects a bad amount shape before touching the invoice', async () => {
    const { service, db } = setup();
    await expect(
      service.raise(CALLER, note({ amountPaise: undefined })),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(db.invoice.findFirst).not.toHaveBeenCalled();
  });
});
