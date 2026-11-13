import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { CollectionsService, focusWhere } from './collections.service.js';
import type { CloseCommitmentDto } from './dto/close-commitment.dto.js';
import type {
  RaiseCollectionEscalationDto,
  ResolveCollectionEscalationDto,
} from './dto/collection-note.dto.js';
import type { RecordCommitmentDto } from './dto/record-commitment.dto.js';

// Business rules of the service itself, with Prisma mocked (collections follow-up, T-861).
const CALLER = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  role: 'BOSS' as const,
  name: 'Deepa',
  agencyId: '00000000-0000-4000-8000-000000000001',
};
const INVOICE = '33333333-3333-4333-8333-333333333333';
const NOW = new Date('2026-10-20T06:00:00Z');
const PAGE = { page: 1, pageSize: 10 };

const commitmentRow = {
  id: 'c1',
  invoiceId: INVOICE,
  amountPaise: 500,
  promisedOn: new Date('2026-10-18T00:00:00Z'),
  note: null,
  status: 'OPEN',
  createdAt: new Date('2026-10-10T05:00:00Z'),
  closeNote: null,
  closedAt: null,
  createdBy: { id: CALLER.id, name: 'Deepa' },
  closedBy: null,
};
const escalationRow = {
  id: 'e1',
  invoiceId: INVOICE,
  status: 'OPEN',
  note: 'Call the client',
  createdAt: new Date('2026-10-10T05:00:00Z'),
  resolutionNote: null,
  resolvedAt: null,
  raisedBy: { id: CALLER.id, name: 'Deepa' },
  resolvedBy: null,
};
type Locked = {
  number: string;
  status: string;
  dueDate: Date;
  totalPaise: number;
  settledPaise: number;
};
const overdueInvoice: Locked = {
  number: 'FA/26-27/0001',
  status: 'ISSUED',
  dueDate: new Date('2026-10-01T00:00:00Z'),
  totalPaise: 1_000,
  settledPaise: 200,
};
const uniqueViolation = () =>
  new Prisma.PrismaClientKnownRequestError('dup', {
    code: 'P2002',
    clientVersion: 'test',
  });

function setup(locked: Locked | null = overdueInvoice) {
  const db = {
    $queryRaw: vi.fn().mockResolvedValue(locked ? [locked] : []),
    invoice: {
      fields: { totalPaise: 'total', settledPaise: 'settled' },
      findFirst: vi.fn().mockResolvedValue({ id: INVOICE }),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      aggregate: vi.fn().mockResolvedValue({
        _count: { _all: 0 },
        _sum: { totalPaise: null, settledPaise: null },
      }),
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        clientName: 'Deepa Textiles',
        client: { managerId: 'mgr' },
      }),
    },
    invoiceNote: {
      groupBy: vi.fn().mockResolvedValue([]),
      aggregate: vi.fn().mockResolvedValue({ _sum: { totalPaise: null } }),
    },
    invoiceEmail: { groupBy: vi.fn().mockResolvedValue([]) },
    paymentCommitment: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([commitmentRow]),
      count: vi.fn().mockResolvedValue(1),
      create: vi.fn().mockResolvedValue(commitmentRow),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        ...commitmentRow,
        status: 'KEPT',
        closedAt: new Date('2026-10-19T05:00:00Z'),
      }),
    },
    paymentCommitmentChange: { create: vi.fn().mockResolvedValue({}) },
    collectionEscalation: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([escalationRow]),
      count: vi.fn().mockResolvedValue(1),
      create: vi.fn().mockResolvedValue(escalationRow),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        ...escalationRow,
        status: 'RESOLVED',
        resolvedAt: new Date('2026-10-19T05:00:00Z'),
      }),
    },
    collectionEscalationChange: { create: vi.fn().mockResolvedValue({}) },
    user: {
      findMany: vi
        .fn()
        .mockResolvedValue([{ id: CALLER.id }, { id: 'owner' }, { id: 'mgr' }]),
    },
    notification: { createMany: vi.fn().mockResolvedValue({ count: 2 }) },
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
    service: new CollectionsService(prisma as unknown as PrismaService),
  };
}

describe('focusWhere', () => {
  it.each(['NO_COMMITMENT', 'COMMITTED', 'MISSED', 'ESCALATED'] as const)(
    'gives a filter for %s',
    (focus) => {
      expect(focusWhere(focus, '2026-10-20')).toBeTypeOf('object');
    },
  );
});

describe('CollectionsService.list', () => {
  it('builds the page with reminders, promises, escalations and debit notes', async () => {
    const { service, db } = setup();
    db.invoice.findMany.mockResolvedValue([
      {
        id: INVOICE,
        number: 'FA/26-27/0001',
        clientId: 'c',
        clientName: 'Deepa Textiles',
        dueDate: new Date('2026-10-10T00:00:00Z'),
        status: 'ISSUED',
        totalPaise: 1_000,
        settledPaise: 200,
        commitments: [
          {
            id: 'c1',
            amountPaise: 500,
            promisedOn: new Date('2026-10-18T00:00:00Z'),
          },
        ],
        collectionEscalations: [
          { id: 'e1', createdAt: new Date('2026-10-12T05:00:00Z') },
        ],
        billingDisputes: [{ id: 'd' }],
      },
      {
        id: 'inv2',
        number: 'FA/26-27/0002',
        clientId: 'c',
        clientName: 'Deepa Textiles',
        dueDate: new Date('2026-10-25T00:00:00Z'),
        status: 'ISSUED',
        totalPaise: 100,
        settledPaise: 0,
        commitments: [],
        collectionEscalations: [],
        billingDisputes: [],
      },
    ]);
    db.invoice.count.mockResolvedValue(2);
    db.invoice.aggregate.mockResolvedValue({
      _count: { _all: 1 },
      _sum: { totalPaise: 1_000, settledPaise: 200 },
    });
    db.invoiceNote.groupBy.mockResolvedValue([
      { invoiceId: INVOICE, _sum: { totalPaise: 50 } },
    ]);
    db.invoiceNote.aggregate.mockResolvedValue({ _sum: { totalPaise: 50 } });
    db.invoiceEmail.groupBy.mockResolvedValue([
      {
        invoiceId: INVOICE,
        _count: { _all: 2 },
        _max: { createdAt: new Date('2026-10-15T05:00:00Z') },
      },
    ]);
    const out = await service.list(
      CALLER,
      { ...PAGE, q: 'deepa', clientId: 'c', focus: 'MISSED' },
      NOW,
    );
    expect(out.overdueCount).toBe(1);
    expect(out.overduePaise).toBe(850);
    const [first, second] = out.items;
    expect(first).toMatchObject({
      daysOverdue: 10,
      outstandingPaise: 800,
      debitOwedPaise: 50,
      disputed: true,
      reminders: { count: 2, lastAt: '2026-10-15T05:00:00.000Z' },
      commitment: { id: 'c1', promisedOn: '2026-10-18', missed: true },
      escalation: { id: 'e1' },
    });
    expect(second).toMatchObject({
      daysOverdue: 0,
      debitOwedPaise: 0,
      disputed: false,
      reminders: { count: 0, lastAt: null },
      commitment: null,
      escalation: null,
    });
  });

  it('works with no filters and empty sums', async () => {
    const { service } = setup();
    const out = await service.list(CALLER, PAGE);
    expect(out).toMatchObject({
      items: [],
      overdueCount: 0,
      overduePaise: 0,
      missedCount: 0,
    });
  });
});

describe('CollectionsService commitments and escalations lists', () => {
  it('404s an invoice outside the scope', async () => {
    const { service, db } = setup();
    db.invoice.findFirst.mockResolvedValue(null);
    await expect(
      service.commitments(CALLER, INVOICE, PAGE),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.escalations(CALLER, INVOICE, PAGE),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('marks an open promise before today as missed', async () => {
    const { service } = setup();
    const out = await service.commitments(CALLER, INVOICE, PAGE, NOW);
    expect(out.items[0]).toMatchObject({
      promisedOn: '2026-10-18',
      missed: true,
    });
    expect(out.total).toBe(1);
  });

  it('lists escalations', async () => {
    const { service } = setup();
    const out = await service.escalations(CALLER, INVOICE, PAGE);
    expect(out.items[0]).toMatchObject({ id: 'e1', resolvedAt: null });
  });
});

describe('CollectionsService.recordCommitment', () => {
  const dto = (over: Partial<RecordCommitmentDto> = {}) =>
    ({
      amountPaise: 500,
      promisedOn: '2026-10-25',
      ...over,
    }) as RecordCommitmentDto;

  it.each([
    ['an impossible date', '2026-02-30', 'Enter the promised date.'],
    ['a past date', '2026-10-19', 'can not be in the past'],
    ['too far ahead', '2030-01-01', 'at most 365 days ahead'],
  ])('refuses %s', async (_name, promisedOn, message) => {
    const { service } = setup();
    await expect(
      service.recordCommitment(CALLER, INVOICE, dto({ promisedOn }), NOW),
    ).rejects.toThrow(message);
  });

  it('404s an invoice outside the scope', async () => {
    const { service, db } = setup();
    db.invoice.findFirst.mockResolvedValue(null);
    await expect(
      service.recordCommitment(CALLER, INVOICE, dto(), NOW),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('404s when the lock finds no invoice', async () => {
    const { service } = setup(null);
    await expect(
      service.recordCommitment(CALLER, INVOICE, dto(), NOW),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('409s an invoice that is not overdue', async () => {
    const { service } = setup({
      ...overdueInvoice,
      dueDate: new Date('2026-11-30T00:00:00Z'),
    });
    await expect(
      service.recordCommitment(CALLER, INVOICE, dto(), NOW),
    ).rejects.toThrow('Only an overdue invoice has a collections follow-up');
  });

  it('refuses more than the invoice owes', async () => {
    const { service } = setup();
    await expect(
      service.recordCommitment(CALLER, INVOICE, dto({ amountPaise: 801 }), NOW),
    ).rejects.toThrow('can not be more than');
  });

  it('409s when a commitment is already open', async () => {
    const { service, db } = setup();
    db.paymentCommitment.findFirst.mockResolvedValue({ id: 'c0' });
    await expect(
      service.recordCommitment(CALLER, INVOICE, dto(), NOW),
    ).rejects.toThrow('already has an open commitment');
  });

  it('records the promise and its first log row', async () => {
    const { service, db } = setup();
    const out = await service.recordCommitment(
      CALLER,
      INVOICE,
      dto({ note: 'Cheque on Friday' }),
      NOW,
    );
    expect(out.id).toBe('c1');
    const data = db.paymentCommitment.create.mock.calls[0]?.[0].data;
    expect(data.note).toBe('Cheque on Friday');
    expect(data.changes.create).toMatchObject({
      fromStatus: null,
      toStatus: 'OPEN',
    });
  });

  it('maps a lost race to the same 409 and rethrows other errors', async () => {
    const raced = setup();
    raced.db.paymentCommitment.create.mockRejectedValue(uniqueViolation());
    await expect(
      raced.service.recordCommitment(CALLER, INVOICE, dto(), NOW),
    ).rejects.toBeInstanceOf(ConflictException);
    const broken = setup();
    broken.db.paymentCommitment.create.mockRejectedValue(new Error('boom'));
    await expect(
      broken.service.recordCommitment(CALLER, INVOICE, dto(), NOW),
    ).rejects.toThrow('boom');
  });
});

describe('CollectionsService.closeCommitment', () => {
  const dto = { outcome: 'KEPT', note: 'Paid' } as CloseCommitmentDto;

  it('404s a commitment of another invoice', async () => {
    const { service } = setup();
    await expect(
      service.closeCommitment(CALLER, INVOICE, 'c1', dto, NOW),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('409s a commitment closed in the meantime', async () => {
    const { service, db } = setup();
    db.paymentCommitment.findFirst.mockResolvedValue({ id: 'c1' });
    db.paymentCommitment.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.closeCommitment(CALLER, INVOICE, 'c1', dto, NOW),
    ).rejects.toThrow('already closed');
  });

  it('closes it and logs the step', async () => {
    const { service, db } = setup();
    db.paymentCommitment.findFirst.mockResolvedValue({ id: 'c1' });
    const out = await service.closeCommitment(
      CALLER,
      INVOICE,
      'c1',
      { outcome: 'BROKEN' } as CloseCommitmentDto,
      NOW,
    );
    expect(out.closedAt).toBe('2026-10-19T05:00:00.000Z');
    expect(
      db.paymentCommitment.updateMany.mock.calls[0]?.[0].data.closeNote,
    ).toBeNull();
    expect(db.paymentCommitmentChange.create).toHaveBeenCalled();
  });
});

describe('CollectionsService.raiseEscalation', () => {
  const dto = { note: 'Call the client' } as RaiseCollectionEscalationDto;

  it('409s a disputed invoice and one already escalated', async () => {
    const disputed = setup();
    disputed.db.invoice.count.mockResolvedValue(1);
    await expect(
      disputed.service.raiseEscalation(CALLER, INVOICE, dto, NOW),
    ).rejects.toThrow('is disputed');
    const open = setup();
    open.db.collectionEscalation.findFirst.mockResolvedValue({ id: 'e0' });
    await expect(
      open.service.raiseEscalation(CALLER, INVOICE, dto, NOW),
    ).rejects.toThrow('is already escalated');
  });

  it('409s an invoice that is not overdue', async () => {
    const { service } = setup({ ...overdueInvoice, settledPaise: 1_000 });
    await expect(
      service.raiseEscalation(CALLER, INVOICE, dto, NOW),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('raises it and tells the Owner and Manager but not the caller', async () => {
    const { service, db } = setup();
    const out = await service.raiseEscalation(CALLER, INVOICE, dto, NOW);
    expect(out.id).toBe('e1');
    const rows: { userId: string }[] =
      db.notification.createMany.mock.calls[0]?.[0].data;
    expect(rows.map((r) => r.userId).sort()).toEqual(['mgr', 'owner']);
  });

  it('maps a lost race to a 409 and rethrows other errors', async () => {
    const raced = setup();
    raced.db.collectionEscalation.create.mockRejectedValue(uniqueViolation());
    await expect(
      raced.service.raiseEscalation(CALLER, INVOICE, dto, NOW),
    ).rejects.toThrow('This invoice is already escalated.');
    const broken = setup();
    broken.db.collectionEscalation.create.mockRejectedValue(new Error('boom'));
    await expect(
      broken.service.raiseEscalation(CALLER, INVOICE, dto, NOW),
    ).rejects.toThrow('boom');
  });
});

describe('CollectionsService.resolveEscalation', () => {
  const dto = { note: 'Paid' } as ResolveCollectionEscalationDto;

  it('404s an unknown escalation', async () => {
    const { service } = setup();
    await expect(
      service.resolveEscalation(CALLER, INVOICE, 'e1', dto),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('409s one resolved in the meantime', async () => {
    const { service, db } = setup();
    db.collectionEscalation.findFirst.mockResolvedValue({ id: 'e1' });
    db.collectionEscalation.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.resolveEscalation(CALLER, INVOICE, 'e1', dto),
    ).rejects.toThrow('already resolved');
  });

  it('resolves it and logs the step', async () => {
    const { service, db } = setup();
    db.collectionEscalation.findFirst.mockResolvedValue({ id: 'e1' });
    const out = await service.resolveEscalation(CALLER, INVOICE, 'e1', dto);
    expect(out.status).toBe('RESOLVED');
    expect(db.collectionEscalationChange.create).toHaveBeenCalled();
  });
});
