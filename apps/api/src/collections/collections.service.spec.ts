import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  COMMITMENT_MAX_DAYS_AHEAD,
  INVOICE_STANDING_LABEL,
  type Role,
} from '@fa/shared';
import { LIVE_DISPUTE_WHERE } from '../billing-disputes/dispute-totals.js';
import { createNotifications } from '../common/create-notifications.js';
import { invoiceScope } from '../common/data-scope.js';
import { addDays, indiaDay } from '../common/date-only.js';
import { Prisma } from '../generated/prisma/client.js';
import { formatRupees } from '../payments/rupees.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { CollectionsService, focusWhere } from './collections.service.js';

vi.mock('../common/create-notifications.js', () => ({
  createNotifications: vi.fn(),
}));

// T-861 (D-177, D-179): the focus filters meet on the promised day, which counts as not yet missed.
describe('focusWhere', () => {
  const today = indiaDay(new Date());
  const day = new Date(`${today}T00:00:00.000Z`);

  it('treats a promise for today as committed and one before today as missed', () => {
    expect(focusWhere('COMMITTED', today)).toEqual({
      commitments: { some: { status: 'OPEN', promisedOn: { gte: day } } },
    });
    expect(focusWhere('MISSED', today)).toEqual({
      commitments: { some: { status: 'OPEN', promisedOn: { lt: day } } },
    });
  });

  it('counts only open commitments and escalations', () => {
    expect(focusWhere('NO_COMMITMENT', today)).toEqual({
      commitments: { none: { status: 'OPEN' } },
    });
    expect(focusWhere('ESCALATED', today)).toEqual({
      collectionEscalations: { some: { status: 'OPEN' } },
    });
  });
});

// ---- Service behaviour (mocked PrismaService) ----

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const INV = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const COM = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const NOW = new Date('2026-12-06T10:00:00.000Z'); // 6 Dec in India
const TODAY = '2026-12-06';
const as = (role: Role = 'BOSS') => ({
  id: ME,
  role,
  name: 'Deepa',
  agencyId: AGENCY,
});
const day = (d: string) => new Date(`${d}T00:00:00.000Z`);
const page = (over: Record<string, unknown> = {}) =>
  ({ page: 1, pageSize: 20, ...over }) as never;
const unique = () =>
  new Prisma.PrismaClientKnownRequestError('dup', {
    code: 'P2002',
    clientVersion: 'test',
  });

function listRow(over: Record<string, unknown> = {}) {
  return {
    id: INV,
    number: 'INV-0001',
    clientId: 'c1',
    clientName: 'Deepa Client',
    dueDate: day('2026-11-26'),
    status: 'ISSUED',
    totalPaise: 100000,
    settledPaise: 25050,
    commitments: [],
    collectionEscalations: [],
    billingDisputes: [],
    ...over,
  };
}

function setup() {
  const invoice = {
    fields: { totalPaise: 'TOTAL_FIELD' },
    findMany: vi.fn().mockResolvedValue([]),
    count: vi.fn().mockResolvedValue(0),
    aggregate: vi.fn().mockResolvedValue({
      _count: { _all: 0 },
      _sum: { totalPaise: null, settledPaise: null },
    }),
    findFirst: vi.fn().mockResolvedValue({ id: INV }),
    findUniqueOrThrow: vi.fn().mockResolvedValue({
      clientName: 'Deepa Client',
      clientId: 'c1',
      client: { managerId: 'm1' },
    }),
  };
  const invoiceNote = {
    groupBy: vi.fn().mockResolvedValue([]),
    aggregate: vi.fn().mockResolvedValue({ _sum: { totalPaise: null } }),
  };
  const invoiceEmail = { groupBy: vi.fn().mockResolvedValue([]) };
  const paymentCommitment = {
    findMany: vi.fn().mockResolvedValue([]),
    count: vi.fn().mockResolvedValue(0),
    findFirst: vi.fn().mockResolvedValue(null),
    create: vi.fn(),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    findUniqueOrThrow: vi.fn(),
  };
  const paymentCommitmentChange = { create: vi.fn().mockResolvedValue({}) };
  const collectionEscalation = {
    findMany: vi.fn().mockResolvedValue([]),
    count: vi.fn().mockResolvedValue(0),
    findFirst: vi.fn().mockResolvedValue(null),
    create: vi.fn(),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    findUniqueOrThrow: vi.fn(),
  };
  const collectionEscalationChange = {
    create: vi.fn().mockResolvedValue({}),
  };
  const user = { findMany: vi.fn().mockResolvedValue([]) };
  const tx = {
    invoice,
    invoiceNote,
    invoiceEmail,
    paymentCommitment,
    paymentCommitmentChange,
    collectionEscalation,
    collectionEscalationChange,
    user,
    $queryRaw: vi.fn().mockResolvedValue([
      {
        number: 'INV-0001',
        status: 'ISSUED',
        dueDate: day('2026-11-26'),
        totalPaise: 100000,
        settledPaise: 40000,
      },
    ]),
  };
  const prisma = {
    ...tx,
    $transaction: vi.fn(async (arg: unknown) =>
      Array.isArray(arg)
        ? Promise.all(arg)
        : (arg as (t: typeof tx) => Promise<unknown>)(tx),
    ),
  };
  const service = new CollectionsService(prisma as unknown as PrismaService);
  const lock = (over: Record<string, unknown>) =>
    tx.$queryRaw.mockResolvedValue([
      {
        number: 'INV-0001',
        status: 'ISSUED',
        dueDate: day('2026-11-26'),
        totalPaise: 100000,
        settledPaise: 40000,
        ...over,
      },
    ]);
  return { service, prisma, tx, lock, ...tx };
}

beforeEach(() => {
  vi.mocked(createNotifications).mockReset();
  vi.mocked(createNotifications).mockResolvedValue(0);
});

describe('CollectionsService.list', () => {
  const overdueWhere = {
    status: 'ISSUED',
    settledPaise: { lt: 'TOTAL_FIELD' },
    dueDate: { lt: day(TODAY) },
  };

  it('scopes to the caller and keeps overdue invoices or ones with an open follow-up', async () => {
    const s = setup();
    await s.service.list(as('MANAGER'), page({ page: 2, pageSize: 10 }), NOW);
    const base = {
      AND: [
        invoiceScope(as('MANAGER')),
        {
          OR: [
            overdueWhere,
            { commitments: { some: { status: 'OPEN' } } },
            { collectionEscalations: { some: { status: 'OPEN' } } },
          ],
        },
      ],
    };
    expect(s.invoice.findMany).toHaveBeenCalledWith({
      where: base,
      select: expect.any(Object),
      orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
      skip: 10,
      take: 10,
    });
    expect(s.invoice.count.mock.calls[0]?.[0]).toEqual({ where: base });
    expect(s.invoice.aggregate).toHaveBeenCalledWith({
      where: { AND: [base, overdueWhere] },
      _count: { _all: true },
      _sum: { totalPaise: true, settledPaise: true },
    });
  });

  it('adds the client and free-text filters', async () => {
    const s = setup();
    await s.service.list(as(), page({ clientId: 'c1', q: 'inv' }), NOW);
    const filters = s.invoice.findMany.mock.calls[0]?.[0].where.AND;
    expect(filters.slice(2)).toEqual([
      { clientId: 'c1' },
      {
        OR: [
          { clientName: { contains: 'inv', mode: 'insensitive' } },
          { number: { contains: 'inv', mode: 'insensitive' } },
        ],
      },
    ]);
  });

  it('wraps the base in the focus clause when a focus is chosen', async () => {
    const s = setup();
    await s.service.list(as(), page({ focus: 'MISSED' }), NOW);
    const where = s.invoice.findMany.mock.calls[0]?.[0].where;
    expect(where.AND).toHaveLength(2);
    expect(where.AND[1]).toEqual(focusWhere('MISSED', TODAY));
    expect(s.invoice.count.mock.calls[0]?.[0].where).toEqual(where);
  });

  it('counts the missed and escalated invoices of the whole base, not the page', async () => {
    const s = setup();
    s.invoice.count
      .mockResolvedValueOnce(30)
      .mockResolvedValueOnce(4)
      .mockResolvedValueOnce(2);
    const out = await s.service.list(as(), page(), NOW);
    expect(out.total).toBe(30);
    expect(out.missedCount).toBe(4);
    expect(out.escalatedCount).toBe(2);
    expect(s.invoice.count.mock.calls[1]?.[0].where.AND[1]).toEqual(
      focusWhere('MISSED', TODAY),
    );
    expect(s.invoice.count.mock.calls[2]?.[0].where.AND[1]).toEqual(
      focusWhere('ESCALATED', TODAY),
    );
  });

  it('maps a row: days overdue, outstanding paise, standing, empty follow-up columns', async () => {
    const s = setup();
    s.invoice.findMany.mockResolvedValue([listRow()]);
    const out = await s.service.list(as(), page(), NOW);
    expect(out.items).toEqual([
      {
        invoiceId: INV,
        number: 'INV-0001',
        clientId: 'c1',
        clientName: 'Deepa Client',
        dueDate: '2026-11-26',
        standing: 'OVERDUE',
        daysOverdue: 10,
        totalPaise: 100000,
        outstandingPaise: 74950,
        debitOwedPaise: 0,
        reminders: { count: 0, lastAt: null },
        commitment: null,
        disputed: false,
        escalation: null,
      },
    ]);
  });

  it('daysOverdue is 0 on the due date and for a future due date', async () => {
    const s = setup();
    s.invoice.findMany.mockResolvedValue([
      listRow({ id: 'a', dueDate: day(TODAY) }),
      listRow({ id: 'b', dueDate: day('2026-12-20') }),
    ]);
    const out = await s.service.list(as(), page(), NOW);
    expect(out.items.map((i) => i.daysOverdue)).toEqual([0, 0]);
    expect(out.items.map((i) => i.standing)).toEqual([
      'PART_PAID',
      'PART_PAID',
    ]);
  });

  it('uses the India calendar day: 20:00 UTC on 6 Dec is already 7 Dec', async () => {
    const s = setup();
    s.invoice.findMany.mockResolvedValue([
      listRow({ dueDate: day('2026-12-06') }),
    ]);
    const out = await s.service.list(
      as(),
      page(),
      new Date('2026-12-06T20:00:00.000Z'),
    );
    expect(out.items[0]?.daysOverdue).toBe(1);
    expect(out.items[0]?.standing).toBe('OVERDUE');
    expect(s.invoice.aggregate.mock.calls[0]?.[0].where.AND[1].dueDate).toEqual(
      {
        lt: day('2026-12-07'),
      },
    );
  });

  it('a voided invoice with an open follow-up owes nothing', async () => {
    const s = setup();
    s.invoice.findMany.mockResolvedValue([listRow({ status: 'VOID' })]);
    const out = await s.service.list(as(), page(), NOW);
    expect(out.items[0]).toMatchObject({
      standing: 'VOID',
      outstandingPaise: 0,
    });
  });

  it('sums debit notes owed per invoice in paise and defaults to zero', async () => {
    const s = setup();
    s.invoice.findMany.mockResolvedValue([
      listRow({ id: 'a' }),
      listRow({ id: 'b' }),
      listRow({ id: 'c' }),
    ]);
    s.invoiceNote.groupBy.mockResolvedValue([
      { invoiceId: 'a', _sum: { totalPaise: 12345 } },
      { invoiceId: 'b', _sum: { totalPaise: null } },
    ]);
    const out = await s.service.list(as(), page(), NOW);
    expect(out.items.map((i) => i.debitOwedPaise)).toEqual([12345, 0, 0]);
    expect(s.invoiceNote.groupBy).toHaveBeenCalledWith({
      by: ['invoiceId'],
      where: {
        invoiceId: { in: ['a', 'b', 'c'] },
        kind: 'DEBIT',
        paidAt: null,
        carriedLines: { none: { archivedAt: null } },
        invoice: { status: 'ISSUED' },
      },
      _sum: { totalPaise: true },
    });
  });

  it('counts sent reminders and shows the last time', async () => {
    const s = setup();
    s.invoice.findMany.mockResolvedValue([
      listRow({ id: 'a' }),
      listRow({ id: 'b' }),
    ]);
    s.invoiceEmail.groupBy.mockResolvedValue([
      {
        invoiceId: 'a',
        _count: { _all: 3 },
        _max: { createdAt: new Date('2026-12-01T05:00:00.000Z') },
      },
    ]);
    const out = await s.service.list(as(), page(), NOW);
    expect(out.items[0]?.reminders).toEqual({
      count: 3,
      lastAt: '2026-12-01T05:00:00.000Z',
    });
    expect(out.items[1]?.reminders).toEqual({ count: 0, lastAt: null });
    expect(s.invoiceEmail.groupBy.mock.calls[0]?.[0].where).toEqual({
      invoiceId: { in: ['a', 'b'] },
      kind: 'REMINDER',
      status: 'SENT',
    });
  });

  it('the commitment column: promised today is not missed, yesterday is', async () => {
    const s = setup();
    s.invoice.findMany.mockResolvedValue([
      listRow({
        id: 'a',
        commitments: [{ id: 'k1', amountPaise: 500, promisedOn: day(TODAY) }],
      }),
      listRow({
        id: 'b',
        commitments: [
          { id: 'k2', amountPaise: 700, promisedOn: day('2026-12-05') },
        ],
      }),
    ]);
    const out = await s.service.list(as(), page(), NOW);
    expect(out.items[0]?.commitment).toEqual({
      id: 'k1',
      amountPaise: 500,
      promisedOn: TODAY,
      missed: false,
    });
    expect(out.items[1]?.commitment).toEqual({
      id: 'k2',
      amountPaise: 700,
      promisedOn: '2026-12-05',
      missed: true,
    });
  });

  it('shows the disputed flag and the open escalation', async () => {
    const s = setup();
    s.invoice.findMany.mockResolvedValue([
      listRow({
        id: 'a',
        billingDisputes: [{ id: 'd1' }],
        collectionEscalations: [
          { id: 'e1', createdAt: new Date('2026-12-03T00:00:00.000Z') },
        ],
      }),
      listRow({ id: 'b' }),
    ]);
    const out = await s.service.list(as(), page(), NOW);
    expect(out.items[0]).toMatchObject({
      disputed: true,
      escalation: { id: 'e1', createdAt: '2026-12-03T00:00:00.000Z' },
    });
    expect(out.items[1]).toMatchObject({ disputed: false, escalation: null });
  });

  it('page totals add the overdue debit notes in paise', async () => {
    const s = setup();
    s.invoice.aggregate.mockResolvedValue({
      _count: { _all: 6 },
      _sum: { totalPaise: 500000, settledPaise: 200000 },
    });
    s.invoiceNote.aggregate.mockResolvedValue({ _sum: { totalPaise: 15000 } });
    const out = await s.service.list(as(), page(), NOW);
    expect(out.overdueCount).toBe(6);
    expect(out.overduePaise).toBe(315000);
    // The part the card names as "incl. debit note" (T-2508).
    expect(out.overdueDebitOwedPaise).toBe(15000);
    expect(s.invoiceNote.aggregate).toHaveBeenCalledWith({
      where: {
        kind: 'DEBIT',
        paidAt: null,
        carriedLines: { none: { archivedAt: null } },
        invoice: { AND: [expect.any(Object), overdueWhere] },
      },
      _sum: { totalPaise: true },
    });
  });

  it('null sums give zero and an empty page does not crash', async () => {
    const s = setup();
    const out = await s.service.list(as(), page(), NOW);
    expect(out).toMatchObject({
      items: [],
      total: 0,
      overdueCount: 0,
      overduePaise: 0,
      overdueDebitOwedPaise: 0,
      missedCount: 0,
      escalatedCount: 0,
      page: 1,
      pageSize: 20,
    });
    expect(s.invoiceNote.groupBy.mock.calls[0]?.[0].where.invoiceId).toEqual({
      in: [],
    });
  });
});

describe('CollectionsService.commitments', () => {
  it('404s for an out-of-scope invoice before reading commitments', async () => {
    const s = setup();
    s.invoice.findFirst.mockResolvedValue(null);
    await expect(
      s.service.commitments(as('MANAGER'), INV, page(), NOW),
    ).rejects.toThrow(new NotFoundException('This invoice was not found.'));
    expect(s.invoice.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: INV }, invoiceScope(as('MANAGER'))] },
      select: { id: true },
    });
    expect(s.paymentCommitment.findMany).not.toHaveBeenCalled();
  });

  it('pages newest first; only an open promise in the past is missed', async () => {
    const s = setup();
    const base = {
      invoiceId: INV,
      amountPaise: 100,
      promisedOn: day('2026-12-01'),
      note: null,
      createdAt: new Date('2026-11-30T00:00:00.000Z'),
      closeNote: null,
      closedAt: null,
      createdBy: { id: ME, name: 'Deepa' },
      closedBy: null,
    };
    s.paymentCommitment.findMany.mockResolvedValue([
      { ...base, id: 'o', status: 'OPEN' },
      {
        ...base,
        id: 'c',
        status: 'KEPT',
        closedAt: new Date('2026-12-02T00:00:00.000Z'),
      },
    ]);
    s.paymentCommitment.count.mockResolvedValue(2);
    const out = await s.service.commitments(
      as(),
      INV,
      page({ page: 3, pageSize: 5 }),
      NOW,
    );
    expect(s.paymentCommitment.findMany).toHaveBeenCalledWith({
      where: { invoiceId: INV },
      select: expect.any(Object),
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: 10,
      take: 5,
    });
    expect(s.paymentCommitment.count).toHaveBeenCalledWith({
      where: { invoiceId: INV },
    });
    expect(out.items.map((i) => i.missed)).toEqual([true, false]);
    expect(out.items[1]?.closedAt).toBe('2026-12-02T00:00:00.000Z');
    expect(out.items[0]?.promisedOn).toBe('2026-12-01');
    expect(out.total).toBe(2);
  });
});

describe('CollectionsService.recordCommitment', () => {
  const dto = (over: Record<string, unknown> = {}) =>
    ({ amountPaise: 60000, promisedOn: '2026-12-10', ...over }) as never;
  const created = {
    id: COM,
    invoiceId: INV,
    amountPaise: 60000,
    promisedOn: day('2026-12-10'),
    note: null,
    status: 'OPEN',
    createdAt: new Date('2026-12-06T10:00:00.000Z'),
    closeNote: null,
    closedAt: null,
    createdBy: { id: ME, name: 'Deepa' },
    closedBy: null,
  };

  it.each(['2026-02-30', '', 'soon'])(
    'refuses the impossible date %j before any database call',
    async (promisedOn) => {
      const s = setup();
      await expect(
        s.service.recordCommitment(as(), INV, dto({ promisedOn }), NOW),
      ).rejects.toThrow(new BadRequestException('Enter the promised date.'));
      expect(s.invoice.findFirst).not.toHaveBeenCalled();
      expect(s.prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it('refuses a date before today in India', async () => {
    const s = setup();
    await expect(
      s.service.recordCommitment(
        as(),
        INV,
        dto({ promisedOn: '2026-12-05' }),
        NOW,
      ),
    ).rejects.toThrow(
      new BadRequestException('The promised date can not be in the past.'),
    );
  });

  it('the India day decides: 6 Dec is past at 20:00 UTC on 6 Dec', async () => {
    const s = setup();
    await expect(
      s.service.recordCommitment(
        as(),
        INV,
        dto({ promisedOn: '2026-12-06' }),
        new Date('2026-12-06T20:00:00.000Z'),
      ),
    ).rejects.toThrow('The promised date can not be in the past.');
  });

  it('accepts today and the furthest day, refuses one more', async () => {
    const ok = setup();
    ok.paymentCommitment.create.mockResolvedValue(created);
    await ok.service.recordCommitment(
      as(),
      INV,
      dto({ promisedOn: TODAY }),
      NOW,
    );
    const far = addDays(TODAY, COMMITMENT_MAX_DAYS_AHEAD);
    await ok.service.recordCommitment(as(), INV, dto({ promisedOn: far }), NOW);
    expect(ok.paymentCommitment.create).toHaveBeenCalledTimes(2);

    const over = setup();
    await expect(
      over.service.recordCommitment(
        as(),
        INV,
        dto({ promisedOn: addDays(far, 1) }),
        NOW,
      ),
    ).rejects.toThrow(
      new BadRequestException(
        `The promised date can be at most ${COMMITMENT_MAX_DAYS_AHEAD} days ahead.`,
      ),
    );
  });

  it('404s for an out-of-scope invoice before taking the lock', async () => {
    const s = setup();
    s.invoice.findFirst.mockResolvedValue(null);
    await expect(
      s.service.recordCommitment(as('MANAGER'), INV, dto(), NOW),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(s.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('404s when the invoice leaves the scope after the lock is taken', async () => {
    const s = setup();
    s.invoice.findFirst
      .mockResolvedValueOnce({ id: INV })
      .mockResolvedValueOnce(null);
    await expect(
      s.service.recordCommitment(as('MANAGER'), INV, dto(), NOW),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(s.paymentCommitment.create).not.toHaveBeenCalled();
  });

  it('404s when the locked row is gone', async () => {
    const s = setup();
    s.tx.$queryRaw.mockResolvedValue([]);
    await expect(
      s.service.recordCommitment(as(), INV, dto(), NOW),
    ).rejects.toThrow(new NotFoundException('This invoice was not found.'));
  });

  it.each([
    ['ISSUED', '2026-12-20', 'part paid'],
    ['VOID', '2026-11-26', 'void'],
  ])(
    'refuses an invoice that is not overdue (%s, due %s)',
    async (status, dueDate, _l) => {
      const s = setup();
      s.lock({ status, dueDate: day(dueDate) });
      const standing = status === 'VOID' ? 'VOID' : 'PART_PAID';
      await expect(
        s.service.recordCommitment(as(), INV, dto(), NOW),
      ).rejects.toThrow(
        new ConflictException(
          `Only an overdue invoice has a collections follow-up; INV-0001 is ${INVOICE_STANDING_LABEL[standing].toLowerCase()}.`,
        ),
      );
      expect(s.paymentCommitment.create).not.toHaveBeenCalled();
    },
  );

  it('refuses a paid invoice', async () => {
    const s = setup();
    s.lock({ settledPaise: 100000 });
    await expect(
      s.service.recordCommitment(as(), INV, dto({ amountPaise: 1 }), NOW),
    ).rejects.toThrow(
      `INV-0001 is ${INVOICE_STANDING_LABEL.PAID.toLowerCase()}.`,
    );
  });

  it('refuses more than is still owed, to the paisa, and accepts exactly the amount owed', async () => {
    const s = setup();
    await expect(
      s.service.recordCommitment(as(), INV, dto({ amountPaise: 60001 }), NOW),
    ).rejects.toThrow(
      new BadRequestException(
        `The promised amount can not be more than the ${formatRupees(60000)} INV-0001 still owes.`,
      ),
    );
    expect(s.paymentCommitment.create).not.toHaveBeenCalled();

    s.paymentCommitment.create.mockResolvedValue(created);
    await s.service.recordCommitment(
      as(),
      INV,
      dto({ amountPaise: 60000 }),
      NOW,
    );
    expect(s.paymentCommitment.create).toHaveBeenCalledTimes(1);
  });

  it('refuses a second open promise on the invoice', async () => {
    const s = setup();
    s.paymentCommitment.findFirst.mockResolvedValue({ id: 'open' });
    await expect(
      s.service.recordCommitment(as(), INV, dto(), NOW),
    ).rejects.toThrow(
      new ConflictException(
        'INV-0001 already has an open commitment. Close it first.',
      ),
    );
    expect(s.paymentCommitment.findFirst).toHaveBeenCalledWith({
      where: { invoiceId: INV, status: 'OPEN' },
      select: { id: true },
    });
  });

  it('writes the promise with its first change row and answers it', async () => {
    const s = setup();
    s.paymentCommitment.create.mockResolvedValue(created);
    const out = await s.service.recordCommitment(
      as(),
      INV,
      dto({ note: 'Cheque on Friday' }),
      NOW,
    );
    expect(s.paymentCommitment.create).toHaveBeenCalledWith({
      data: {
        invoiceId: INV,
        amountPaise: 60000,
        promisedOn: day('2026-12-10'),
        note: 'Cheque on Friday',
        createdById: ME,
        changes: {
          create: {
            fromStatus: null,
            toStatus: 'OPEN',
            note: 'Cheque on Friday',
            changedById: ME,
          },
        },
      },
      select: expect.any(Object),
    });
    expect(out).toMatchObject({
      id: COM,
      promisedOn: '2026-12-10',
      missed: false,
      createdAt: '2026-12-06T10:00:00.000Z',
      closedAt: null,
    });
  });

  it('stores a null note when none is given', async () => {
    const s = setup();
    s.paymentCommitment.create.mockResolvedValue(created);
    await s.service.recordCommitment(as(), INV, dto(), NOW);
    const data = s.paymentCommitment.create.mock.calls[0]?.[0].data;
    expect(data.note).toBeNull();
    expect(data.changes.create.note).toBeNull();
  });

  it('turns a unique violation into a 409 and rethrows anything else', async () => {
    const dup = setup();
    dup.paymentCommitment.create.mockRejectedValue(unique());
    await expect(
      dup.service.recordCommitment(as(), INV, dto(), NOW),
    ).rejects.toThrow(
      new ConflictException(
        'This invoice already has an open commitment. Close it first.',
      ),
    );
    const other = setup();
    const boom = new Error('boom');
    other.paymentCommitment.create.mockRejectedValue(boom);
    await expect(
      other.service.recordCommitment(as(), INV, dto(), NOW),
    ).rejects.toBe(boom);
  });
});

describe('CollectionsService.closeCommitment', () => {
  const closed = {
    id: COM,
    invoiceId: INV,
    amountPaise: 100,
    promisedOn: day('2026-12-01'),
    note: null,
    status: 'KEPT',
    createdAt: new Date('2026-11-30T00:00:00.000Z'),
    closeNote: 'Paid',
    closedAt: new Date('2026-12-06T09:00:00.000Z'),
    createdBy: { id: ME, name: 'Deepa' },
    closedBy: { id: ME, name: 'Deepa' },
  };

  it('404s when the invoice is out of scope', async () => {
    const s = setup();
    s.invoice.findFirst.mockResolvedValue(null);
    await expect(
      s.service.closeCommitment(
        as('MANAGER'),
        INV,
        COM,
        { outcome: 'KEPT' } as never,
        NOW,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(s.paymentCommitment.findFirst).not.toHaveBeenCalled();
  });

  it('404s when the commitment is not on that invoice, without taking a lock', async () => {
    const s = setup();
    await expect(
      s.service.closeCommitment(
        as(),
        INV,
        COM,
        { outcome: 'KEPT' } as never,
        NOW,
      ),
    ).rejects.toThrow(new NotFoundException('This commitment was not found.'));
    expect(s.paymentCommitment.findFirst).toHaveBeenCalledWith({
      where: { id: COM, invoiceId: INV },
      select: { id: true },
    });
    expect(s.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('closes an open promise and writes a change row', async () => {
    const s = setup();
    s.paymentCommitment.findFirst.mockResolvedValue({ id: COM });
    s.paymentCommitment.findUniqueOrThrow.mockResolvedValue(closed);
    const out = await s.service.closeCommitment(
      as(),
      INV,
      COM,
      { outcome: 'KEPT', note: 'Paid' } as never,
      NOW,
    );
    expect(s.paymentCommitment.updateMany).toHaveBeenCalledWith({
      where: { id: COM, invoiceId: INV, status: 'OPEN' },
      data: {
        status: 'KEPT',
        closeNote: 'Paid',
        closedById: ME,
        closedAt: expect.any(Date),
      },
    });
    expect(s.paymentCommitmentChange.create).toHaveBeenCalledWith({
      data: {
        commitmentId: COM,
        fromStatus: 'OPEN',
        toStatus: 'KEPT',
        note: 'Paid',
        changedById: ME,
      },
    });
    expect(out).toMatchObject({
      id: COM,
      status: 'KEPT',
      missed: false,
      closedAt: '2026-12-06T09:00:00.000Z',
    });
  });

  it('a second close is a 409 with no change row, and a null note is stored as null', async () => {
    const s = setup();
    s.paymentCommitment.findFirst.mockResolvedValue({ id: COM });
    s.paymentCommitment.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      s.service.closeCommitment(
        as(),
        INV,
        COM,
        { outcome: 'BROKEN' } as never,
        NOW,
      ),
    ).rejects.toThrow(
      new ConflictException('This commitment is already closed.'),
    );
    expect(
      s.paymentCommitment.updateMany.mock.calls[0]?.[0].data.closeNote,
    ).toBeNull();
    expect(s.paymentCommitmentChange.create).not.toHaveBeenCalled();
  });

  it('does not need the invoice to be overdue: a paid invoice can still close its promise', async () => {
    const s = setup();
    s.lock({ settledPaise: 100000 });
    s.paymentCommitment.findFirst.mockResolvedValue({ id: COM });
    s.paymentCommitment.findUniqueOrThrow.mockResolvedValue(closed);
    await expect(
      s.service.closeCommitment(
        as(),
        INV,
        COM,
        { outcome: 'KEPT' } as never,
        NOW,
      ),
    ).resolves.toBeDefined();
  });

  it('re-checks the scope after the lock', async () => {
    const s = setup();
    s.paymentCommitment.findFirst.mockResolvedValue({ id: COM });
    s.invoice.findFirst
      .mockResolvedValueOnce({ id: INV })
      .mockResolvedValueOnce(null);
    await expect(
      s.service.closeCommitment(
        as('MANAGER'),
        INV,
        COM,
        { outcome: 'KEPT' } as never,
        NOW,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(s.paymentCommitment.updateMany).not.toHaveBeenCalled();
  });
});

describe('CollectionsService escalations', () => {
  const esc = {
    id: 'e1',
    invoiceId: INV,
    status: 'OPEN',
    note: 'Call the CFO',
    createdAt: new Date('2026-12-06T10:00:00.000Z'),
    resolutionNote: null,
    resolvedAt: null,
    raisedBy: { id: ME, name: 'Deepa' },
    resolvedBy: null,
  };

  it('list 404s out of scope, otherwise pages newest first with ISO times', async () => {
    const hidden = setup();
    hidden.invoice.findFirst.mockResolvedValue(null);
    await expect(
      hidden.service.escalations(as('MANAGER'), INV, page()),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(hidden.collectionEscalation.findMany).not.toHaveBeenCalled();

    const s = setup();
    s.collectionEscalation.findMany.mockResolvedValue([
      esc,
      {
        ...esc,
        id: 'e2',
        status: 'RESOLVED',
        resolvedAt: new Date('2026-12-07T00:00:00.000Z'),
      },
    ]);
    s.collectionEscalation.count.mockResolvedValue(2);
    const out = await s.service.escalations(
      as(),
      INV,
      page({ page: 2, pageSize: 1 }),
    );
    expect(s.collectionEscalation.findMany).toHaveBeenCalledWith({
      where: { invoiceId: INV },
      select: expect.any(Object),
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: 1,
      take: 1,
    });
    expect(out.items[0]?.resolvedAt).toBeNull();
    expect(out.items[1]?.resolvedAt).toBe('2026-12-07T00:00:00.000Z');
    expect(out.items[0]?.createdAt).toBe('2026-12-06T10:00:00.000Z');
    expect(out.total).toBe(2);
  });

  describe('raise', () => {
    const raise = (s: ReturnType<typeof setup>, caller = as()) =>
      s.service.raiseEscalation(caller, INV, { note: 'Call the CFO' }, NOW);

    it('refuses an invoice that is not overdue', async () => {
      const s = setup();
      s.lock({ dueDate: day('2026-12-20') });
      await expect(raise(s)).rejects.toThrow(
        'Only an overdue invoice has a collections follow-up; INV-0001 is part paid.',
      );
      expect(s.collectionEscalation.create).not.toHaveBeenCalled();
    });

    it('refuses a disputed invoice', async () => {
      const s = setup();
      s.invoice.count.mockResolvedValue(1);
      await expect(raise(s)).rejects.toThrow(
        new ConflictException(
          'INV-0001 is disputed. It can not be escalated until the dispute ends.',
        ),
      );
      expect(s.invoice.count).toHaveBeenCalledWith({
        where: { AND: [{ id: INV }, LIVE_DISPUTE_WHERE] },
      });
      expect(s.collectionEscalation.create).not.toHaveBeenCalled();
    });

    it('refuses when an escalation is already open', async () => {
      const s = setup();
      s.collectionEscalation.findFirst.mockResolvedValue({ id: 'e0' });
      await expect(raise(s)).rejects.toThrow(
        new ConflictException('INV-0001 is already escalated.'),
      );
      expect(s.collectionEscalation.findFirst).toHaveBeenCalledWith({
        where: { invoiceId: INV, status: 'OPEN' },
        select: { id: true },
      });
    });

    it('404s out of scope before locking', async () => {
      const s = setup();
      s.invoice.findFirst.mockResolvedValue(null);
      await expect(raise(s, as('MANAGER'))).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(s.prisma.$transaction).not.toHaveBeenCalled();
    });

    it('writes the escalation with its first change row and notifies in the same transaction', async () => {
      const s = setup();
      s.collectionEscalation.create.mockResolvedValue(esc);
      s.user.findMany.mockResolvedValue([
        { id: ME },
        { id: 'boss' },
        { id: 'm1' },
      ]);
      const out = await raise(s);
      expect(s.collectionEscalation.create).toHaveBeenCalledWith({
        data: {
          invoiceId: INV,
          note: 'Call the CFO',
          raisedById: ME,
          changes: {
            create: {
              fromStatus: null,
              toStatus: 'OPEN',
              note: 'Call the CFO',
              changedById: ME,
            },
          },
        },
        select: expect.any(Object),
      });
      expect(createNotifications).toHaveBeenCalledWith(s.tx, [
        {
          userId: 'boss',
          kind: 'COLLECTION_ESCALATED',
          clientId: 'c1',
          message: 'Deepa escalated overdue invoice INV-0001 of Deepa Client.',
        },
        {
          userId: 'm1',
          kind: 'COLLECTION_ESCALATED',
          clientId: 'c1',
          message: 'Deepa escalated overdue invoice INV-0001 of Deepa Client.',
        },
      ]);
      expect(out).toMatchObject({ id: 'e1', resolvedAt: null });
    });

    it('notifies the Owners and the client manager of the caller agency only, archived people excluded', async () => {
      const s = setup();
      s.collectionEscalation.create.mockResolvedValue(esc);
      await raise(s);
      expect(s.user.findMany).toHaveBeenCalledWith({
        where: {
          agencyId: AGENCY,
          archivedAt: null,
          OR: [{ role: 'BOSS' }, { id: 'm1' }],
        },
        select: { id: true },
      });
    });

    it('sends nothing when only the caller qualifies', async () => {
      const s = setup();
      s.collectionEscalation.create.mockResolvedValue(esc);
      s.user.findMany.mockResolvedValue([{ id: ME }]);
      await raise(s);
      expect(createNotifications).toHaveBeenCalledWith(s.tx, []);
    });

    it('maps a unique violation to 409 and rethrows other errors', async () => {
      const dup = setup();
      dup.collectionEscalation.create.mockRejectedValue(unique());
      await expect(raise(dup)).rejects.toThrow(
        new ConflictException('This invoice is already escalated.'),
      );
      const other = setup();
      const boom = new Error('boom');
      other.collectionEscalation.create.mockRejectedValue(boom);
      await expect(raise(other)).rejects.toBe(boom);
    });
  });

  describe('resolve', () => {
    const resolve = (s: ReturnType<typeof setup>) =>
      s.service.resolveEscalation(as(), INV, 'e1', { note: 'Paid up' });

    it('404s for an unknown escalation or one on another invoice, without a lock', async () => {
      const s = setup();
      await expect(resolve(s)).rejects.toThrow(
        new NotFoundException('This escalation was not found.'),
      );
      expect(s.collectionEscalation.findFirst).toHaveBeenCalledWith({
        where: { id: 'e1', invoiceId: INV },
        select: { id: true },
      });
      expect(s.prisma.$transaction).not.toHaveBeenCalled();
    });

    it('404s when the invoice is out of scope', async () => {
      const s = setup();
      s.invoice.findFirst.mockResolvedValue(null);
      await expect(resolve(s)).rejects.toBeInstanceOf(NotFoundException);
      expect(s.collectionEscalation.findFirst).not.toHaveBeenCalled();
    });

    it('resolves an open escalation and writes the change row, even on a paid invoice', async () => {
      const s = setup();
      s.lock({ settledPaise: 100000 });
      s.collectionEscalation.findFirst.mockResolvedValue({ id: 'e1' });
      s.collectionEscalation.findUniqueOrThrow.mockResolvedValue({
        ...esc,
        status: 'RESOLVED',
        resolutionNote: 'Paid up',
        resolvedAt: new Date('2026-12-06T11:00:00.000Z'),
      });
      const out = await resolve(s);
      expect(s.collectionEscalation.updateMany).toHaveBeenCalledWith({
        where: { id: 'e1', invoiceId: INV, status: 'OPEN' },
        data: {
          status: 'RESOLVED',
          resolutionNote: 'Paid up',
          resolvedById: ME,
          resolvedAt: expect.any(Date),
        },
      });
      expect(s.collectionEscalationChange.create).toHaveBeenCalledWith({
        data: {
          escalationId: 'e1',
          fromStatus: 'OPEN',
          toStatus: 'RESOLVED',
          note: 'Paid up',
          changedById: ME,
        },
      });
      expect(out.resolvedAt).toBe('2026-12-06T11:00:00.000Z');
    });

    it('an already resolved escalation is a 409 with no change row', async () => {
      const s = setup();
      s.collectionEscalation.findFirst.mockResolvedValue({ id: 'e1' });
      s.collectionEscalation.updateMany.mockResolvedValue({ count: 0 });
      await expect(resolve(s)).rejects.toThrow(
        new ConflictException('This escalation is already resolved.'),
      );
      expect(s.collectionEscalationChange.create).not.toHaveBeenCalled();
    });
  });
});

describe('focusWhere for a fixed India day', () => {
  const promisedOn = day(TODAY);
  it.each([
    ['NO_COMMITMENT', { commitments: { none: { status: 'OPEN' } } }],
    [
      'COMMITTED',
      {
        commitments: {
          some: { status: 'OPEN', promisedOn: { gte: promisedOn } },
        },
      },
    ],
    [
      'MISSED',
      {
        commitments: {
          some: { status: 'OPEN', promisedOn: { lt: promisedOn } },
        },
      },
    ],
    ['ESCALATED', { collectionEscalations: { some: { status: 'OPEN' } } }],
  ] as const)('%s maps to its invoice filter', (focus, expected) => {
    expect(focusWhere(focus, TODAY)).toEqual(expected);
  });
});

describe('CollectionsService.list (more)', () => {
  it('a page past the end is empty and keeps every total', async () => {
    const s = setup();
    s.invoice.count.mockResolvedValue(45);
    s.invoice.aggregate.mockResolvedValue({
      _count: { _all: 45 },
      _sum: { totalPaise: 900000, settledPaise: 100000 },
    });
    s.invoiceNote.aggregate.mockResolvedValue({ _sum: { totalPaise: 5000 } });
    s.invoice.count
      .mockResolvedValueOnce(45)
      .mockResolvedValueOnce(7)
      .mockResolvedValueOnce(3);
    const out = await s.service.list(
      as(),
      page({ page: 50, pageSize: 20 }),
      NOW,
    );
    expect(s.invoice.findMany.mock.calls[0]?.[0]).toMatchObject({
      skip: 980,
      take: 20,
    });
    expect(out).toMatchObject({
      items: [],
      total: 45,
      page: 50,
      pageSize: 20,
      overdueCount: 45,
      overduePaise: 805000,
      missedCount: 7,
      escalatedCount: 3,
    });
  });

  it.each<Role>(['TL', 'RECRUITER'])(
    'a %s reads through the invoice scope of that role',
    async (role) => {
      const s = setup();
      await s.service.list(as(role), page(), NOW);
      expect(s.invoice.findMany.mock.calls[0]?.[0].where.AND[0]).toEqual(
        invoiceScope(as(role)),
      );
    },
  );
});

describe('CollectionsService.commitments (more)', () => {
  it('a page past the end is empty with the real total', async () => {
    const s = setup();
    s.paymentCommitment.count.mockResolvedValue(4);
    const out = await s.service.commitments(
      as(),
      INV,
      page({ page: 5, pageSize: 10 }),
      NOW,
    );
    expect(s.paymentCommitment.findMany.mock.calls[0]?.[0]).toMatchObject({
      where: { invoiceId: INV },
      skip: 40,
      take: 10,
    });
    expect(out).toEqual({ items: [], total: 4, page: 5, pageSize: 10 });
  });
});

describe('CollectionsService writes by roles outside the scope', () => {
  it.each<Role>(['TL', 'RECRUITER'])(
    'a %s gets a 404 on every write before any lock',
    async (role) => {
      const s = setup();
      s.invoice.findFirst.mockResolvedValue(null);
      const dto = { amountPaise: 100, promisedOn: '2026-12-10' } as never;
      await expect(
        s.service.recordCommitment(as(role), INV, dto, NOW),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        s.service.closeCommitment(
          as(role),
          INV,
          COM,
          { outcome: 'KEPT' } as never,
          NOW,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        s.service.raiseEscalation(as(role), INV, { note: 'x' } as never, NOW),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        s.service.resolveEscalation(as(role), INV, COM, { note: 'x' } as never),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(s.tx.$queryRaw).not.toHaveBeenCalled();
      expect(s.invoice.findFirst).toHaveBeenCalledTimes(4);
    },
  );
});
