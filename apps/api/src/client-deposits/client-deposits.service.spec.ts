import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { MAX_INVOICE_PAISE } from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ClientDepositsService } from './client-deposits.service.js';
import type { CloseDepositDto } from './dto/close-deposit.dto.js';
import type { CreateDepositDto } from './dto/create-deposit.dto.js';
import type { ListDepositsQuery } from './dto/list-deposits.query.js';
import type { RecordDepositEntryDto } from './dto/record-deposit-entry.dto.js';

const CALLER = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  role: 'BOSS' as const,
  agencyId: '00000000-0000-4000-8000-000000000001',
};
const DEPOSIT = '11111111-1111-4111-8111-111111111111';
const CLIENT = '22222222-2222-4222-8222-222222222222';
const INVOICE = '33333333-3333-4333-8333-333333333333';
const ENTRY = '44444444-4444-4444-8444-444444444444';

const depositRow = {
  id: DEPOSIT,
  kind: 'ADVANCE',
  title: 'Advance for Deepa Textiles',
  status: 'OPEN',
  createdAt: new Date('2026-10-01T05:00:00Z'),
  closedAt: null,
  autoOffset: false,
  expiresOn: new Date('2027-03-31T00:00:00Z'),
  clientId: CLIENT,
  client: { name: 'Deepa Textiles' },
  agreementId: null,
  agreement: null,
  openedBy: { id: CALLER.id, name: 'Deepa' },
  closedBy: null,
};

type Locked = { status: 'OPEN' | 'CLOSED'; clientId: string };
type Inv = {
  clientId: string;
  number: string;
  status: 'ISSUED' | 'VOID';
  totalPaise: number;
  settledPaise: number;
};

function setup(
  opts: {
    locked?: Locked | undefined;
    invoice?: Inv | undefined;
    balance?: number;
    visible?: boolean;
  } = {},
) {
  const locked: Locked | undefined =
    'locked' in opts ? opts.locked : { status: 'OPEN', clientId: CLIENT };
  const raw = vi.fn();
  raw.mockResolvedValueOnce(locked ? [locked] : []);
  raw.mockResolvedValueOnce(opts.invoice ? [opts.invoice] : []);
  const db = {
    $queryRaw: raw,
    client: { findFirst: vi.fn().mockResolvedValue({ id: CLIENT }) },
    clientAgreement: { findFirst: vi.fn().mockResolvedValue({ id: 'a' }) },
    clientDeposit: {
      findFirst: vi
        .fn()
        .mockResolvedValue(opts.visible === false ? null : depositRow),
      findMany: vi.fn().mockResolvedValue([depositRow]),
      count: vi.fn().mockResolvedValue(1),
      create: vi.fn().mockResolvedValue(depositRow),
      update: vi.fn().mockResolvedValue({}),
    },
    clientDepositEntry: {
      aggregate: vi
        .fn()
        .mockResolvedValue({ _sum: { deltaPaise: opts.balance ?? 0 } }),
      groupBy: vi
        .fn()
        .mockResolvedValue([{ depositId: DEPOSIT, _sum: { deltaPaise: 700 } }]),
      create: vi.fn().mockResolvedValue({}),
      findFirst: vi.fn(),
      count: vi.fn().mockResolvedValue(2),
    },
    invoice: { update: vi.fn().mockResolvedValue({}) },
  };
  const prisma = {
    ...db,
    $transaction: vi.fn(async (arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (tx: typeof db) => Promise<unknown>)(db)
        : arg,
    ),
  };
  const service = new ClientDepositsService(prisma as unknown as PrismaService);
  return { service, db, prisma, raw };
}

const create = (over: Partial<CreateDepositDto> = {}): CreateDepositDto =>
  ({
    clientId: CLIENT,
    kind: 'ADVANCE',
    title: 'Advance',
    amountPaise: 500_000,
    receivedOn: '2026-01-05',
    ...over,
  }) as CreateDepositDto;

const entry = (over: Partial<RecordDepositEntryDto>): RecordDepositEntryDto =>
  ({
    kind: 'REFUND',
    amountPaise: 1_000,
    occurredOn: '2026-01-05',
    ...over,
  }) as RecordDepositEntryDto;

describe('ClientDepositsService.list', () => {
  it('pages deposits with balances, totals and every filter', async () => {
    const { service, db } = setup();
    const out = await service.list(CALLER, {
      page: 2,
      pageSize: 10,
      clientId: CLIENT,
      kind: 'ADVANCE',
      q: 'deepa',
      status: 'OPEN',
    } as ListDepositsQuery);
    expect(out).toMatchObject({
      total: 1,
      page: 2,
      pageSize: 10,
      openCount: 1,
    });
    expect(out.items[0]).toMatchObject({
      balancePaise: 700,
      clientName: 'Deepa Textiles',
      agreementTitle: null,
      expiresOn: '2027-03-31',
      closedAt: null,
    });
    expect(db.clientDeposit.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 10, take: 10 }),
    );
  });

  it('works with no filters and defaults a missing sum to zero', async () => {
    const { service, db } = setup();
    db.clientDepositEntry.groupBy.mockResolvedValue([]);
    db.clientDepositEntry.aggregate.mockResolvedValue({
      _sum: { deltaPaise: null },
    });
    const out = await service.list(CALLER, {
      page: 1,
      pageSize: 20,
    } as ListDepositsQuery);
    expect(out.heldPaise).toBe(0);
    expect(out.items[0]?.balancePaise).toBe(0);
  });
});

describe('ClientDepositsService.get and entries', () => {
  it('404s a deposit outside the scope', async () => {
    const { service } = setup({ visible: false });
    await expect(service.get(CALLER, DEPOSIT)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      service.entries(CALLER, DEPOSIT, { page: 1, pageSize: 5 }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('reads one deposit with its balance', async () => {
    const { service } = setup({ balance: 900 });
    expect((await service.get(CALLER, DEPOSIT)).balancePaise).toBe(900);
  });

  it('lists the ledger with signed amounts and the balance after each row', async () => {
    const { service, db } = setup();
    db.$queryRaw.mockReset();
    db.$queryRaw.mockResolvedValue([
      {
        id: ENTRY,
        kind: 'OFFSET',
        deltaPaise: -300,
        balanceAfter: BigInt(200),
        occurredOn: new Date('2026-01-05T00:00:00Z'),
        invoiceId: INVOICE,
        invoiceNumber: 'FA/26-27/0001',
        reversesId: null,
        reversed: false,
        method: null,
        reference: null,
        note: null,
        createdById: CALLER.id,
        createdByName: 'Deepa',
        createdAt: new Date('2026-01-05T05:00:00Z'),
      },
    ]);
    const out = await service.entries(CALLER, DEPOSIT, { page: 2, pageSize: 5 });
    expect(out.total).toBe(2);
    expect(out.items[0]).toMatchObject({
      amountPaise: 300,
      deltaPaise: -300,
      balanceAfterPaise: 200,
      occurredOn: '2026-01-05',
      createdBy: { id: CALLER.id, name: 'Deepa' },
    });
  });
});

describe('ClientDepositsService.open', () => {
  it('refuses a future received date', async () => {
    const { service } = setup();
    await expect(
      service.open(CALLER, create({ receivedOn: '2999-01-01' })),
    ).rejects.toThrow('The date can not be in the future.');
  });

  it('404s a client outside the scope', async () => {
    const { service, db } = setup();
    db.client.findFirst.mockResolvedValue(null);
    await expect(service.open(CALLER, create())).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('refuses an agreement that is not this client’s', async () => {
    const { service, db } = setup();
    db.clientAgreement.findFirst.mockResolvedValue(null);
    await expect(
      service.open(CALLER, create({ agreementId: 'x' })),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('keeps offset and expiry to an advance', async () => {
    const { service } = setup();
    await expect(
      service.open(CALLER, create({ kind: 'SECURITY_DEPOSIT', autoOffset: true })),
    ).rejects.toThrow('Only an advance can offset invoices or expire.');
    await expect(
      service.open(CALLER, create({ kind: 'SECURITY_DEPOSIT', expiresOn: '2027-01-01' })),
    ).rejects.toThrow('Only an advance can offset invoices or expire.');
  });

  it('refuses an expiry before the day received', async () => {
    const { service } = setup();
    await expect(
      service.open(CALLER, create({ expiresOn: '2025-12-31' })),
    ).rejects.toThrow('The expiry can not be before the day received.');
  });

  it('opens with the first receipt and the balance equals it', async () => {
    const { service, db } = setup();
    const out = await service.open(
      CALLER,
      create({
        agreementId: 'a',
        autoOffset: true,
        expiresOn: '2027-01-01',
        method: 'BANK_TRANSFER',
        reference: 'R1',
        note: 'n',
      } as Partial<CreateDepositDto>),
    );
    expect(out.balancePaise).toBe(500_000);
    const data = db.clientDeposit.create.mock.calls[0]?.[0].data;
    expect(data.autoOffset).toBe(true);
    expect(data.entries.create.deltaPaise).toBe(500_000);
    expect(data.openedById).toBe(CALLER.id);
  });

  it('opens a plain deposit with null optional fields', async () => {
    const { service, db } = setup();
    await service.open(CALLER, create({ kind: 'SECURITY_DEPOSIT' }));
    const data = db.clientDeposit.create.mock.calls[0]?.[0].data;
    expect(data).toMatchObject({
      agreementId: null,
      autoOffset: false,
      expiresOn: null,
    });
  });
});

describe('ClientDepositsService.record', () => {
  it('needs an invoice for an offset and none otherwise', async () => {
    const { service } = setup();
    await expect(
      service.record(CALLER, DEPOSIT, entry({ kind: 'OFFSET' })),
    ).rejects.toThrow('Choose the invoice to offset.');
    await expect(
      service.record(CALLER, DEPOSIT, entry({ invoiceId: INVOICE })),
    ).rejects.toThrow('Only an offset names an invoice.');
  });

  it('refuses a future day', async () => {
    const { service } = setup();
    await expect(
      service.record(CALLER, DEPOSIT, entry({ occurredOn: '2999-01-01' })),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('404s an unknown deposit and one outside the scope', async () => {
    await expect(
      setup({ locked: undefined }).service.record(CALLER, DEPOSIT, entry({})),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      setup({ visible: false }).service.record(CALLER, DEPOSIT, entry({})),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('409s a closed deposit', async () => {
    const { service } = setup({ locked: { status: 'CLOSED', clientId: CLIENT } });
    await expect(
      service.record(CALLER, DEPOSIT, entry({})),
    ).rejects.toThrow('This deposit is closed.');
  });

  it('refuses a receipt that takes the balance past the cap', async () => {
    const { service } = setup({ balance: MAX_INVOICE_PAISE });
    await expect(
      service.record(CALLER, DEPOSIT, entry({ kind: 'RECEIVED' })),
    ).rejects.toThrow('The balance can not pass');
  });

  it('refuses paying out more than is held', async () => {
    const { service } = setup({ balance: 500 });
    await expect(
      service.record(CALLER, DEPOSIT, entry({ amountPaise: 501 })),
    ).rejects.toThrow('is held; the amount can not be more');
  });

  it('records a receipt and a refund as signed ledger rows', async () => {
    const received = setup({ balance: 100 });
    await received.service.record(
      CALLER,
      DEPOSIT,
      entry({ kind: 'RECEIVED', amountPaise: 400, method: 'UPI' } as Partial<RecordDepositEntryDto>),
    );
    expect(
      received.db.clientDepositEntry.create.mock.calls[0]?.[0].data,
    ).toMatchObject({ deltaPaise: 400, invoiceId: null, method: 'UPI' });
    const refund = setup({ balance: 1_000 });
    await refund.service.record(CALLER, DEPOSIT, entry({ amountPaise: 400 }));
    expect(
      refund.db.clientDepositEntry.create.mock.calls[0]?.[0].data.deltaPaise,
    ).toBe(-400);
  });

  describe('offset', () => {
    const offset = entry({ kind: 'OFFSET', invoiceId: INVOICE, amountPaise: 300 });
    const inv = (over: Partial<Inv> = {}): Inv => ({
      clientId: CLIENT,
      number: 'FA/26-27/0001',
      status: 'ISSUED',
      totalPaise: 1_000,
      settledPaise: 200,
      ...over,
    });

    it('404s a missing invoice and one of another client', async () => {
      await expect(
        setup({ balance: 1_000 }).service.record(CALLER, DEPOSIT, offset),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        setup({ balance: 1_000, invoice: inv({ clientId: 'other' }) }).service.record(
          CALLER,
          DEPOSIT,
          offset,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('409s a void invoice and one paid in full', async () => {
      await expect(
        setup({ balance: 1_000, invoice: inv({ status: 'VOID' }) }).service.record(
          CALLER,
          DEPOSIT,
          offset,
        ),
      ).rejects.toThrow('is void');
      await expect(
        setup({ balance: 1_000, invoice: inv({ settledPaise: 1_000 }) }).service.record(
          CALLER,
          DEPOSIT,
          offset,
        ),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('refuses more than the invoice owes', async () => {
      await expect(
        setup({ balance: 1_000, invoice: inv({ settledPaise: 900 }) }).service.record(
          CALLER,
          DEPOSIT,
          offset,
        ),
      ).rejects.toThrow('owes only');
    });

    it('settles the invoice and writes the ledger row', async () => {
      const { service, db } = setup({ balance: 1_000, invoice: inv() });
      await service.record(CALLER, DEPOSIT, offset);
      expect(db.invoice.update).toHaveBeenCalledWith({
        where: { id: INVOICE },
        data: { settledPaise: { increment: 300 } },
      });
      expect(
        db.clientDepositEntry.create.mock.calls[0]?.[0].data,
      ).toMatchObject({ deltaPaise: -300, invoiceId: INVOICE });
    });
  });
});

describe('ClientDepositsService.reverse', () => {
  const found = (over: Record<string, unknown> = {}) => ({
    id: ENTRY,
    kind: 'RECEIVED',
    deltaPaise: 500,
    invoiceId: null,
    reversal: null,
    ...over,
  });
  const dto = { reason: 'Keyed twice' };

  it('409s a closed deposit and 404s a missing row', async () => {
    await expect(
      setup({ locked: { status: 'CLOSED', clientId: CLIENT } }).service.reverse(
        CALLER,
        DEPOSIT,
        ENTRY,
        dto,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    const { service, db } = setup();
    db.clientDepositEntry.findFirst.mockResolvedValue(null);
    await expect(
      service.reverse(CALLER, DEPOSIT, ENTRY, dto),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses to reverse a reversal or a row already reversed', async () => {
    const a = setup();
    a.db.clientDepositEntry.findFirst.mockResolvedValue(found({ kind: 'REVERSAL' }));
    await expect(a.service.reverse(CALLER, DEPOSIT, ENTRY, dto)).rejects.toThrow(
      'A reversal can not be reversed.',
    );
    const b = setup();
    b.db.clientDepositEntry.findFirst.mockResolvedValue(
      found({ reversal: { id: 'r' } }),
    );
    await expect(b.service.reverse(CALLER, DEPOSIT, ENTRY, dto)).rejects.toThrow(
      'already reversed',
    );
  });

  it('refuses a reversal that takes the balance below zero or over the cap', async () => {
    const low = setup({ balance: 100 });
    low.db.clientDepositEntry.findFirst.mockResolvedValue(found());
    await expect(
      low.service.reverse(CALLER, DEPOSIT, ENTRY, dto),
    ).rejects.toThrow('below zero');
    const high = setup({ balance: MAX_INVOICE_PAISE });
    high.db.clientDepositEntry.findFirst.mockResolvedValue(
      found({ kind: 'REFUND', deltaPaise: -500 }),
    );
    await expect(
      high.service.reverse(CALLER, DEPOSIT, ENTRY, dto),
    ).rejects.toThrow('can not pass');
  });

  it('writes the opposite row for a receipt', async () => {
    const { service, db } = setup({ balance: 600 });
    db.clientDepositEntry.findFirst.mockResolvedValue(found());
    await service.reverse(CALLER, DEPOSIT, ENTRY, dto);
    expect(db.clientDepositEntry.create.mock.calls[0]?.[0].data).toMatchObject({
      kind: 'REVERSAL',
      deltaPaise: -500,
      reversesId: ENTRY,
      note: 'Keyed twice',
    });
  });

  it('takes an offset back off the invoice', async () => {
    const offset = found({ kind: 'OFFSET', deltaPaise: -300, invoiceId: INVOICE });
    const ok = setup({
      balance: 0,
      invoice: {
        clientId: CLIENT,
        number: 'N',
        status: 'ISSUED',
        totalPaise: 1_000,
        settledPaise: 300,
      },
    });
    ok.db.clientDepositEntry.findFirst.mockResolvedValue(offset);
    // the invoice lock is the second raw read; the first is the deposit lock
    await ok.service.reverse(CALLER, DEPOSIT, ENTRY, dto);
    expect(ok.db.invoice.update).toHaveBeenCalledWith({
      where: { id: INVOICE },
      data: { settledPaise: { decrement: 300 } },
    });
  });

  it('409s when the invoice no longer shows the offset', async () => {
    const offset = found({ kind: 'OFFSET', deltaPaise: -300, invoiceId: INVOICE });
    const gone = setup({ balance: 0 });
    gone.db.clientDepositEntry.findFirst.mockResolvedValue(offset);
    await expect(
      gone.service.reverse(CALLER, DEPOSIT, ENTRY, dto),
    ).rejects.toThrow('no longer shows');
  });

  it('maps a lost race on the unique reversal to the same 409', async () => {
    const { service, db } = setup({ balance: 600 });
    db.clientDepositEntry.findFirst.mockResolvedValue(found());
    db.clientDepositEntry.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    await expect(
      service.reverse(CALLER, DEPOSIT, ENTRY, dto),
    ).rejects.toThrow('This row is already reversed.');
  });

  it('rethrows any other error', async () => {
    const { service, db } = setup({ balance: 600 });
    db.clientDepositEntry.findFirst.mockResolvedValue(found());
    db.clientDepositEntry.create.mockRejectedValue(new Error('boom'));
    await expect(
      service.reverse(CALLER, DEPOSIT, ENTRY, dto),
    ).rejects.toThrow('boom');
  });
});

describe('ClientDepositsService.close', () => {
  it('409s a closed deposit', async () => {
    await expect(
      setup({ locked: { status: 'CLOSED', clientId: CLIENT } }).service.close(
        CALLER,
        DEPOSIT,
        {} as CloseDepositDto,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('asks what to do with a balance still held', async () => {
    const { service } = setup({ balance: 5_000 });
    await expect(
      service.close(CALLER, DEPOSIT, {} as CloseDepositDto),
    ).rejects.toThrow('is still held');
  });

  it('refunds the balance, then closes', async () => {
    const { service, db } = setup({ balance: 5_000 });
    await service.close(CALLER, DEPOSIT, {
      remaining: 'REFUND',
      note: 'Contract ended',
    } as CloseDepositDto);
    expect(db.clientDepositEntry.create.mock.calls[0]?.[0].data).toMatchObject({
      kind: 'REFUND',
      deltaPaise: -5_000,
      note: 'Contract ended',
    });
    expect(db.clientDeposit.update.mock.calls[0]?.[0].data.status).toBe(
      'CLOSED',
    );
  });

  it('closes an empty deposit without a ledger row', async () => {
    const { service, db } = setup({ balance: 0 });
    await service.close(CALLER, DEPOSIT, {} as CloseDepositDto);
    expect(db.clientDepositEntry.create).not.toHaveBeenCalled();
    expect(db.clientDeposit.update).toHaveBeenCalled();
  });

  it('forfeits with no note', async () => {
    const { service, db } = setup({ balance: 100 });
    await service.close(CALLER, DEPOSIT, {
      remaining: 'FORFEIT',
    } as CloseDepositDto);
    expect(db.clientDepositEntry.create.mock.calls[0]?.[0].data.note).toBeNull();
  });
});
