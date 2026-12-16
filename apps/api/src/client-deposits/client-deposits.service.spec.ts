import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { MAX_INVOICE_PAISE, type Role } from '@fa/shared';
import { clientDepositScope } from '../common/data-scope.js';
import { Prisma } from '../generated/prisma/client.js';
import { formatRupees } from '../payments/rupees.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { CloseDepositDto } from './dto/close-deposit.dto.js';
import type { CreateDepositDto } from './dto/create-deposit.dto.js';
import type { ListDepositsQuery } from './dto/list-deposits.query.js';
import type { RecordDepositEntryDto } from './dto/record-deposit-entry.dto.js';
import { ClientDepositsService } from './client-deposits.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const as = (role: Role, id = 'u1') => ({ id, role, agencyId: AGENCY });
const OWNER = as('BOSS');
const MANAGER = as('MANAGER', 'm1');

const DEPOSIT_NOT_FOUND = 'This deposit was not found.';
const CLOSED = 'This deposit is closed.';

const row = (over: Record<string, unknown> = {}) => ({
  id: 'd1',
  kind: 'ADVANCE',
  title: 'Staffing advance',
  status: 'OPEN',
  createdAt: new Date('2026-12-01T05:00:00Z'),
  closedAt: null,
  autoOffset: false,
  expiresOn: null,
  clientId: 'c1',
  client: { name: 'Acme' },
  agreementId: null,
  agreement: null,
  openedBy: { id: 'u1', name: 'Deepa' },
  closedBy: null,
  ...over,
});

const sum = (deltaPaise: number | null) => ({ _sum: { deltaPaise } });

function build() {
  const prisma = {
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
    client: { findFirst: vi.fn() },
    clientAgreement: { findFirst: vi.fn() },
    clientDeposit: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    clientDepositEntry: {
      findFirst: vi.fn(),
      aggregate: vi.fn(),
      groupBy: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
    },
    invoice: { update: vi.fn() },
  };
  prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) =>
    fn(prisma),
  );
  prisma.clientDeposit.findFirst.mockResolvedValue(row());
  prisma.clientDepositEntry.aggregate.mockResolvedValue(sum(0));
  const service = new ClientDepositsService(prisma as unknown as PrismaService);
  return { prisma, service };
}

/** Wires the next write: the row lock, then the balances the ledger sums to in order. */
function lockedWith(
  prisma: ReturnType<typeof build>['prisma'],
  status: 'OPEN' | 'CLOSED',
  ...balances: number[]
) {
  prisma.$queryRaw.mockResolvedValueOnce([{ status, clientId: 'c1' }]);
  for (const b of balances) {
    prisma.clientDepositEntry.aggregate.mockResolvedValueOnce(sum(b));
  }
}

const query = (over: Partial<ListDepositsQuery> = {}): ListDepositsQuery =>
  ({ page: 1, pageSize: 20, ...over }) as ListDepositsQuery;

describe('ClientDepositsService.list', () => {
  function listed() {
    const ctx = build();
    ctx.prisma.clientDeposit.findMany.mockResolvedValue([]);
    ctx.prisma.clientDeposit.count.mockResolvedValue(0);
    ctx.prisma.clientDepositEntry.groupBy.mockResolvedValue([]);
    return ctx;
  }
  const whereOf = (p: ReturnType<typeof build>['prisma']) =>
    p.clientDeposit.findMany.mock.calls[0]?.[0].where;

  it.each<Role>(['BOSS', 'ACCOUNTS'])(
    'lets %s list every deposit of their agency',
    async (role) => {
      const { prisma, service } = listed();
      const caller = as(role);
      prisma.clientDeposit.findMany.mockResolvedValue([row()]);
      prisma.clientDeposit.count.mockResolvedValue(2);
      const res = await service.list(caller, query({ page: 2, pageSize: 5 }));
      expect(whereOf(prisma)).toEqual({ AND: [clientDepositScope(caller)] });
      expect(clientDepositScope(caller)).toEqual({
        client: { agencyId: AGENCY },
      });
      expect(res.total).toBe(2);
      expect(res.page).toBe(2);
      expect(res.pageSize).toBe(5);
    },
  );

  it('limits a Manager to the clients they manage', async () => {
    const { prisma, service } = listed();
    const res = await service.list(MANAGER, query());
    expect(whereOf(prisma)).toEqual({
      AND: [{ client: { managerId: 'm1' } }],
    });
    expect(res).toMatchObject({
      items: [],
      total: 0,
      heldPaise: 0,
      openCount: 0,
    });
  });

  it.each<Role>(['TL', 'RECRUITER'])(
    'gives %s a scope that matches nothing',
    async (role) => {
      const { prisma, service } = listed();
      const caller = as(role);
      const res = await service.list(caller, query());
      expect(whereOf(prisma)).toEqual({
        AND: [{ client: { id: { in: [] } } }],
      });
      expect(res.items).toEqual([]);
      expect(res.total).toBe(0);
    },
  );

  it('rejects an unknown role before any query', async () => {
    const { prisma, service } = listed();
    const ghost = { ...OWNER, role: 'GHOST' as unknown as Role };
    await expect(service.list(ghost, query())).rejects.toThrow(
      'No data scope for role GHOST.',
    );
    expect(prisma.clientDeposit.findMany).not.toHaveBeenCalled();
  });

  it('adds the clientId and kind filters after the scope', async () => {
    const { prisma, service } = listed();
    await service.list(OWNER, query({ clientId: 'c1', kind: 'ADVANCE' }));
    expect(whereOf(prisma)).toEqual({
      AND: [clientDepositScope(OWNER), { clientId: 'c1' }, { kind: 'ADVANCE' }],
    });
  });

  it('nests the base filter under a second AND when a status is given', async () => {
    const { prisma, service } = listed();
    await service.list(OWNER, query({ status: 'CLOSED' }));
    expect(whereOf(prisma)).toEqual({
      AND: [{ AND: [clientDepositScope(OWNER)] }, { status: 'CLOSED' }],
    });
  });

  it('adds no search condition for empty text', async () => {
    const { prisma, service } = listed();
    await service.list(OWNER, query({ q: '' }));
    expect(JSON.stringify(whereOf(prisma))).not.toContain('OR');
  });

  it('searches the title or client name, case-insensitively', async () => {
    const { prisma, service } = listed();
    await service.list(OWNER, query({ q: 'Deepa' }));
    const contains = { contains: 'Deepa', mode: 'insensitive' };
    expect(whereOf(prisma)).toEqual({
      AND: [
        clientDepositScope(OWNER),
        { OR: [{ title: contains }, { client: { name: contains } }] },
      ],
    });
  });

  it('pages with skip and take, newest first, in a read transaction', async () => {
    const { prisma, service } = listed();
    await service.list(OWNER, query({ page: 3, pageSize: 20 }));
    expect(prisma.clientDeposit.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 40,
        take: 20,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      }),
    );
    expect(prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      READ_TRANSACTION,
    );
  });

  it('answers a page past the end with no items and the real total', async () => {
    const { prisma, service } = listed();
    prisma.clientDeposit.count.mockResolvedValue(7);
    const res = await service.list(OWNER, query({ page: 50 }));
    expect(res).toMatchObject({ items: [], total: 7, page: 50 });
    expect(prisma.clientDepositEntry.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({ where: { depositId: { in: [] } } }),
    );
  });

  it('gives each row its ledger sum, and zero when it has none or a null sum', async () => {
    const { prisma, service } = listed();
    prisma.clientDeposit.findMany.mockResolvedValue([
      row({ id: 'd1' }),
      row({ id: 'd2' }),
      row({ id: 'd3' }),
    ]);
    prisma.clientDepositEntry.groupBy.mockResolvedValue([
      { depositId: 'd1', _sum: { deltaPaise: 120000 } },
      { depositId: 'd3', _sum: { deltaPaise: null } },
    ]);
    const res = await service.list(OWNER, query());
    expect(res.items.map((i) => i.balancePaise)).toEqual([120000, 0, 0]);
    expect(prisma.clientDepositEntry.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        by: ['depositId'],
        where: { depositId: { in: ['d1', 'd2', 'd3'] } },
      }),
    );
  });

  it('totals held money and open deposits over the whole filtered set', async () => {
    const { prisma, service } = listed();
    prisma.clientDeposit.findMany.mockResolvedValue([row()]);
    prisma.clientDepositEntry.aggregate.mockResolvedValue(sum(250000));
    prisma.clientDeposit.count
      .mockResolvedValueOnce(9)
      .mockResolvedValueOnce(3);
    const res = await service.list(OWNER, query({ status: 'CLOSED' }));
    const base = { AND: [clientDepositScope(OWNER)] };
    expect(prisma.clientDepositEntry.aggregate).toHaveBeenCalledWith({
      where: { deposit: base },
      _sum: { deltaPaise: true },
    });
    expect(prisma.clientDeposit.count).toHaveBeenLastCalledWith({
      where: { AND: [base, { status: 'OPEN' }] },
    });
    expect(res).toMatchObject({ heldPaise: 250000, openCount: 3, total: 9 });
  });

  it('reads a null held sum as zero', async () => {
    const { prisma, service } = listed();
    prisma.clientDepositEntry.aggregate.mockResolvedValue(sum(null));
    expect((await service.list(OWNER, query())).heldPaise).toBe(0);
  });
});

describe('ClientDepositsService.get', () => {
  it('returns the deposit with balance, names and ISO times', async () => {
    const { prisma, service } = build();
    prisma.clientDeposit.findFirst.mockResolvedValue(
      row({
        agreement: { title: 'MSA 2026' },
        agreementId: 'ag1',
        expiresOn: new Date('2026-12-31T00:00:00Z'),
      }),
    );
    prisma.clientDepositEntry.aggregate.mockResolvedValue(sum(5000));
    const res = await service.get(OWNER, 'd1');
    expect(prisma.clientDeposit.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { AND: [{ id: 'd1' }, clientDepositScope(OWNER)] },
      }),
    );
    expect(res).toMatchObject({
      clientName: 'Acme',
      agreementTitle: 'MSA 2026',
      expiresOn: '2026-12-31',
      closedAt: null,
      balancePaise: 5000,
      createdAt: '2026-12-01T05:00:00.000Z',
    });
    expect(res).not.toHaveProperty('client');
    expect(res).not.toHaveProperty('agreement');
  });

  it('gives null agreement title and expiry when unset', async () => {
    const { service } = build();
    expect(await service.get(OWNER, 'd1')).toMatchObject({
      agreementTitle: null,
      expiresOn: null,
    });
  });

  it('shows closedAt as an ISO string for a closed deposit', async () => {
    const { prisma, service } = build();
    prisma.clientDeposit.findFirst.mockResolvedValue(
      row({
        status: 'CLOSED',
        closedAt: new Date('2026-11-30T10:00:00Z'),
      }),
    );
    expect((await service.get(OWNER, 'd1')).closedAt).toBe(
      '2026-11-30T10:00:00.000Z',
    );
  });

  it('answers 404 for a deposit out of scope, without reading the balance', async () => {
    const { prisma, service } = build();
    prisma.clientDeposit.findFirst.mockResolvedValue(null);
    await expect(service.get(MANAGER, 'd9')).rejects.toThrow(
      new NotFoundException(DEPOSIT_NOT_FOUND),
    );
    expect(prisma.clientDepositEntry.aggregate).not.toHaveBeenCalled();
  });
});

describe('ClientDepositsService.entries', () => {
  const entry = (over: Record<string, unknown> = {}) => ({
    id: 'e1',
    kind: 'RECEIVED',
    deltaPaise: 50000,
    balanceAfter: 50000n,
    occurredOn: new Date('2026-12-03T00:00:00Z'),
    invoiceId: null,
    invoiceNumber: null,
    reversesId: null,
    reversed: false,
    method: null,
    reference: null,
    note: null,
    createdById: 'u1',
    createdByName: 'Deepa',
    createdAt: new Date('2026-12-03T06:00:00Z'),
    ...over,
  });

  it('checks the deposit is visible before reading the ledger', async () => {
    const { prisma, service } = build();
    prisma.clientDeposit.findFirst.mockResolvedValue(null);
    await expect(
      service.entries(MANAGER, 'd1', { page: 1, pageSize: 20 }),
    ).rejects.toThrow(new NotFoundException(DEPOSIT_NOT_FOUND));
    expect(prisma.clientDeposit.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: 'd1' }, clientDepositScope(MANAGER)] },
      select: { id: true },
    });
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    expect(prisma.clientDepositEntry.count).not.toHaveBeenCalled();
  });

  it('returns the rows with the running balance as a number and binds the page', async () => {
    const { prisma, service } = build();
    prisma.$queryRaw.mockResolvedValue([entry()]);
    prisma.clientDepositEntry.count.mockResolvedValue(1);
    const res = await service.entries(OWNER, 'd1', { page: 1, pageSize: 20 });
    expect(res.items[0]).toEqual({
      id: 'e1',
      kind: 'RECEIVED',
      amountPaise: 50000,
      deltaPaise: 50000,
      balanceAfterPaise: 50000,
      occurredOn: '2026-12-03',
      invoiceId: null,
      invoiceNumber: null,
      reversesId: null,
      reversed: false,
      method: null,
      reference: null,
      note: null,
      createdBy: { id: 'u1', name: 'Deepa' },
      createdAt: '2026-12-03T06:00:00.000Z',
    });
    expect(typeof res.items[0]?.balanceAfterPaise).toBe('number');
    const sql = prisma.$queryRaw.mock.calls[0]?.[0] as Prisma.Sql;
    expect(sql.values).toEqual(['d1', 20, 0]);
    expect(prisma.clientDepositEntry.count).toHaveBeenCalledWith({
      where: { depositId: 'd1' },
    });
    expect(prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      READ_TRANSACTION,
    );
  });

  it('binds the page offset for a later page', async () => {
    const { prisma, service } = build();
    prisma.$queryRaw.mockResolvedValue([]);
    prisma.clientDepositEntry.count.mockResolvedValue(12);
    const res = await service.entries(OWNER, 'd1', { page: 9, pageSize: 20 });
    expect(res).toEqual({ items: [], total: 12, page: 9, pageSize: 20 });
    const sql = prisma.$queryRaw.mock.calls[0]?.[0] as Prisma.Sql;
    expect(sql.values).toEqual(['d1', 20, 160]);
  });

  it('shows the absolute amount of a negative row and passes invoice and reversal fields through', async () => {
    const { prisma, service } = build();
    prisma.$queryRaw.mockResolvedValue([
      entry({
        kind: 'OFFSET',
        deltaPaise: -8000,
        balanceAfter: 2000n,
        invoiceId: 'inv1',
        invoiceNumber: 'INV-0042',
        reversed: true,
        method: 'UPI',
      }),
      entry({ id: 'e2', kind: 'REVERSAL', reversesId: 'e1' }),
    ]);
    prisma.clientDepositEntry.count.mockResolvedValue(2);
    const res = await service.entries(OWNER, 'd1', { page: 1, pageSize: 20 });
    expect(res.items[0]).toMatchObject({
      amountPaise: 8000,
      deltaPaise: -8000,
      balanceAfterPaise: 2000,
      invoiceId: 'inv1',
      invoiceNumber: 'INV-0042',
      reversed: true,
      method: 'UPI',
    });
    expect(res.items[1]).toMatchObject({
      reversesId: 'e1',
      reversed: false,
    });
  });
});

describe('ClientDepositsService.open', () => {
  const dto = (over: Partial<CreateDepositDto> = {}): CreateDepositDto => ({
    clientId: 'c1',
    kind: 'SECURITY_DEPOSIT',
    title: 'Staffing deposit',
    amountPaise: 100000,
    receivedOn: '2026-12-06',
    ...over,
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-06T08:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function opened() {
    const ctx = build();
    ctx.prisma.client.findFirst.mockResolvedValue({ id: 'c1' });
    ctx.prisma.clientDeposit.create.mockResolvedValue(row());
    return ctx;
  }

  it('creates the deposit with its RECEIVED row and returns the amount as balance', async () => {
    const { prisma, service } = opened();
    const res = await service.open(
      OWNER,
      dto({ method: 'UPI', reference: 'R1', note: 'first' }),
    );
    expect(prisma.client.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: 'c1' }, { agencyId: AGENCY }] },
      select: { id: true },
    });
    expect(prisma.clientDeposit.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          clientId: 'c1',
          agreementId: null,
          kind: 'SECURITY_DEPOSIT',
          title: 'Staffing deposit',
          autoOffset: false,
          expiresOn: null,
          openedById: 'u1',
          entries: {
            create: {
              kind: 'RECEIVED',
              deltaPaise: 100000,
              occurredOn: new Date('2026-12-06T00:00:00Z'),
              method: 'UPI',
              reference: 'R1',
              note: 'first',
              createdById: 'u1',
            },
          },
        },
      }),
    );
    expect(res.balancePaise).toBe(100000);
  });

  it('stores missing method, reference and note as null', async () => {
    const { prisma, service } = opened();
    await service.open(OWNER, dto());
    const data = prisma.clientDeposit.create.mock.calls[0]?.[0].data;
    expect(data.entries.create).toMatchObject({
      method: null,
      reference: null,
      note: null,
    });
  });

  it('scopes the client for a Manager and answers 404 outside it', async () => {
    const { prisma, service } = opened();
    prisma.client.findFirst.mockResolvedValue(null);
    await expect(service.open(MANAGER, dto())).rejects.toThrow(
      new NotFoundException('This client was not found.'),
    );
    expect(prisma.client.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: 'c1' }, { managerId: 'm1' }] },
      select: { id: true },
    });
    expect(prisma.clientDeposit.create).not.toHaveBeenCalled();
  });

  it.each<Role>(['TL', 'RECRUITER'])(
    'refuses %s with a client scope that matches nothing',
    async (role) => {
      const { prisma, service } = opened();
      prisma.client.findFirst.mockResolvedValue(null);
      await expect(service.open(as(role), dto())).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.client.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { AND: [{ id: 'c1' }, { id: { in: [] } }] },
        }),
      );
    },
  );

  it('rejects an archived or foreign agreement', async () => {
    const { prisma, service } = opened();
    prisma.clientAgreement.findFirst.mockResolvedValue(null);
    await expect(
      service.open(OWNER, dto({ agreementId: 'ag-x' })),
    ).rejects.toThrow(
      new BadRequestException('Choose one of this client’s agreements.'),
    );
    expect(prisma.clientAgreement.findFirst).toHaveBeenCalledWith({
      where: { id: 'ag-x', clientId: 'c1', archivedAt: null },
      select: { id: true },
    });
    expect(prisma.clientDeposit.create).not.toHaveBeenCalled();
  });

  it('stores a valid agreement', async () => {
    const { prisma, service } = opened();
    prisma.clientAgreement.findFirst.mockResolvedValue({ id: 'ag-x' });
    await service.open(OWNER, dto({ agreementId: 'ag-x' }));
    expect(prisma.clientDeposit.create.mock.calls[0]?.[0].data).toMatchObject({
      agreementId: 'ag-x',
    });
  });

  it('refuses auto-offset on a security deposit', async () => {
    const { prisma, service } = opened();
    await expect(
      service.open(OWNER, dto({ autoOffset: true })),
    ).rejects.toThrow(
      new BadRequestException('Only an advance can offset invoices or expire.'),
    );
    expect(prisma.clientDeposit.create).not.toHaveBeenCalled();
  });

  it('refuses an expiry on a security deposit', async () => {
    const { service } = opened();
    await expect(
      service.open(OWNER, dto({ expiresOn: '2027-01-01' })),
    ).rejects.toThrow('Only an advance can offset invoices or expire.');
  });

  it('allows a security deposit with autoOffset false and no expiry', async () => {
    const { prisma, service } = opened();
    await service.open(OWNER, dto({ autoOffset: false, expiresOn: null }));
    expect(prisma.clientDeposit.create.mock.calls[0]?.[0].data).toMatchObject({
      autoOffset: false,
      expiresOn: null,
    });
  });

  it('stores an advance with auto-offset and an expiry on the received day (boundary)', async () => {
    const { prisma, service } = opened();
    await service.open(
      OWNER,
      dto({
        kind: 'ADVANCE',
        autoOffset: true,
        receivedOn: '2026-12-03',
        expiresOn: '2026-12-03',
      }),
    );
    expect(prisma.clientDeposit.create.mock.calls[0]?.[0].data).toMatchObject({
      autoOffset: true,
      expiresOn: new Date('2026-12-03T00:00:00Z'),
    });
  });

  it('rejects an advance expiry the day before it was received', async () => {
    const { prisma, service } = opened();
    await expect(
      service.open(
        OWNER,
        dto({
          kind: 'ADVANCE',
          receivedOn: '2026-12-03',
          expiresOn: '2026-12-02',
        }),
      ),
    ).rejects.toThrow(
      new BadRequestException('The expiry can not be before the day received.'),
    );
    expect(prisma.clientDeposit.create).not.toHaveBeenCalled();
  });

  it('rejects a receivedOn after today in India before looking up the client', async () => {
    vi.setSystemTime(new Date('2026-12-05T20:00:00Z'));
    const { prisma, service } = opened();
    await expect(
      service.open(OWNER, dto({ receivedOn: '2026-12-07' })),
    ).rejects.toThrow(
      new BadRequestException('The date can not be in the future.'),
    );
    expect(prisma.client.findFirst).not.toHaveBeenCalled();
  });

  it('counts the India day, not the UTC day, as today', async () => {
    vi.setSystemTime(new Date('2026-12-05T20:00:00Z')); // 2026-12-06 01:30 IST
    const { prisma, service } = opened();
    await service.open(OWNER, dto({ receivedOn: '2026-12-06' }));
    expect(prisma.clientDeposit.create).toHaveBeenCalled();
    await expect(
      service.open(OWNER, dto({ receivedOn: '2026-12-07' })),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('ClientDepositsService.record', () => {
  const rec = (
    over: Partial<RecordDepositEntryDto> = {},
  ): RecordDepositEntryDto => ({
    kind: 'REFUND',
    amountPaise: 1000,
    occurredOn: '2026-12-06',
    ...over,
  });
  const created = (p: ReturnType<typeof build>['prisma']) =>
    p.clientDepositEntry.create.mock.calls[0]?.[0].data;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-06T08:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('rejects an OFFSET without an invoice before any transaction', async () => {
    const { prisma, service } = build();
    await expect(
      service.record(OWNER, 'd1', rec({ kind: 'OFFSET' })),
    ).rejects.toThrow(new BadRequestException('Choose the invoice to offset.'));
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects a non-OFFSET entry that names an invoice', async () => {
    const { prisma, service } = build();
    await expect(
      service.record(OWNER, 'd1', rec({ invoiceId: 'inv1' })),
    ).rejects.toThrow(
      new BadRequestException('Only an offset names an invoice.'),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects a future date before the transaction', async () => {
    const { prisma, service } = build();
    await expect(
      service.record(OWNER, 'd1', rec({ occurredOn: '2026-12-07' })),
    ).rejects.toThrow(
      new BadRequestException('The date can not be in the future.'),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('answers 409 on a closed deposit and writes nothing', async () => {
    const { prisma, service } = build();
    lockedWith(prisma, 'CLOSED');
    await expect(service.record(OWNER, 'd1', rec())).rejects.toThrow(
      new ConflictException(CLOSED),
    );
    expect(prisma.clientDepositEntry.create).not.toHaveBeenCalled();
  });

  it('answers 404 when the deposit row is missing under the lock', async () => {
    const { prisma, service } = build();
    prisma.$queryRaw.mockResolvedValueOnce([]);
    await expect(service.record(OWNER, 'd1', rec())).rejects.toThrow(
      new NotFoundException(DEPOSIT_NOT_FOUND),
    );
    expect(prisma.clientDeposit.findFirst).not.toHaveBeenCalled();
  });

  it('answers 404 for a locked deposit outside the caller scope and writes nothing', async () => {
    const { prisma, service } = build();
    lockedWith(prisma, 'OPEN');
    prisma.clientDeposit.findFirst.mockResolvedValueOnce(null);
    await expect(service.record(MANAGER, 'd1', rec())).rejects.toThrow(
      new NotFoundException(DEPOSIT_NOT_FOUND),
    );
    expect(prisma.clientDeposit.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: 'd1' }, clientDepositScope(MANAGER)] },
      select: { id: true },
    });
    expect(prisma.clientDepositEntry.create).not.toHaveBeenCalled();
    expect(prisma.invoice.update).not.toHaveBeenCalled();
  });

  it('adds a RECEIVED row, positive, up to exactly the cap', async () => {
    const { prisma, service } = build();
    lockedWith(prisma, 'OPEN', MAX_INVOICE_PAISE - 100, MAX_INVOICE_PAISE);
    const res = await service.record(
      OWNER,
      'd1',
      rec({ kind: 'RECEIVED', amountPaise: 100 }),
    );
    expect(created(prisma)).toMatchObject({
      kind: 'RECEIVED',
      deltaPaise: 100,
    });
    expect(res.balancePaise).toBe(MAX_INVOICE_PAISE);
  });

  it('rejects a RECEIVED row that would pass the cap', async () => {
    const { prisma, service } = build();
    lockedWith(prisma, 'OPEN', MAX_INVOICE_PAISE - 100);
    await expect(
      service.record(OWNER, 'd1', rec({ kind: 'RECEIVED', amountPaise: 101 })),
    ).rejects.toThrow(
      new BadRequestException(
        `The balance can not pass ${formatRupees(MAX_INVOICE_PAISE)}.`,
      ),
    );
    expect(prisma.clientDepositEntry.create).not.toHaveBeenCalled();
  });

  it('rejects a REFUND larger than the balance with the held amount', async () => {
    const { prisma, service } = build();
    lockedWith(prisma, 'OPEN', 50000);
    await expect(
      service.record(OWNER, 'd1', rec({ amountPaise: 50001 })),
    ).rejects.toThrow(
      new BadRequestException(
        `Only ${formatRupees(50000)} is held; the amount can not be more.`,
      ),
    );
    expect(prisma.clientDepositEntry.create).not.toHaveBeenCalled();
  });

  it('accepts a REFUND of exactly the balance', async () => {
    const { prisma, service } = build();
    lockedWith(prisma, 'OPEN', 50000, 0);
    await service.record(OWNER, 'd1', rec({ amountPaise: 50000 }));
    expect(created(prisma)).toEqual({
      depositId: 'd1',
      kind: 'REFUND',
      deltaPaise: -50000,
      occurredOn: new Date('2026-12-06T00:00:00Z'),
      invoiceId: null,
      method: null,
      reference: null,
      note: null,
      createdById: 'u1',
    });
  });

  it('records a FORFEIT as a negative row with method, reference and note', async () => {
    const { prisma, service } = build();
    lockedWith(prisma, 'OPEN', 30000, 20000);
    const res = await service.record(
      OWNER,
      'd1',
      rec({
        kind: 'FORFEIT',
        amountPaise: 10000,
        method: 'UPI',
        reference: 'R1',
        note: 'late',
      }),
    );
    expect(created(prisma)).toMatchObject({
      kind: 'FORFEIT',
      deltaPaise: -10000,
      method: 'UPI',
      reference: 'R1',
      note: 'late',
      createdById: 'u1',
      invoiceId: null,
    });
    expect(res.balancePaise).toBe(20000);
  });

  describe('OFFSET', () => {
    const invoice = (over: Record<string, unknown> = {}) => ({
      clientId: 'c1',
      number: 'INV-0042',
      status: 'ISSUED',
      totalPaise: 10000,
      settledPaise: 2000,
      ...over,
    });
    const offset = (amountPaise: number) =>
      rec({ kind: 'OFFSET', amountPaise, invoiceId: 'inv1' });

    it('settles part of the invoice and writes the ledger row', async () => {
      const { prisma, service } = build();
      lockedWith(prisma, 'OPEN', 20000, 12000);
      prisma.$queryRaw.mockResolvedValueOnce([invoice()]);
      await service.record(OWNER, 'd1', offset(8000));
      expect(prisma.invoice.update).toHaveBeenCalledWith({
        where: { id: 'inv1' },
        data: { settledPaise: { increment: 8000 } },
      });
      expect(created(prisma)).toMatchObject({
        kind: 'OFFSET',
        deltaPaise: -8000,
        invoiceId: 'inv1',
      });
    });

    it('settles an invoice fully when the offset equals what is owed', async () => {
      const { prisma, service } = build();
      lockedWith(prisma, 'OPEN', 20000, 14000);
      prisma.$queryRaw.mockResolvedValueOnce([invoice({ settledPaise: 4000 })]);
      await service.record(OWNER, 'd1', offset(6000));
      expect(prisma.invoice.update).toHaveBeenCalledWith({
        where: { id: 'inv1' },
        data: { settledPaise: { increment: 6000 } },
      });
      expect(created(prisma)).toMatchObject({ deltaPaise: -6000 });
    });

    it('rejects an offset above what the invoice owes', async () => {
      const { prisma, service } = build();
      lockedWith(prisma, 'OPEN', 20000);
      prisma.$queryRaw.mockResolvedValueOnce([invoice({ settledPaise: 4000 })]);
      await expect(service.record(OWNER, 'd1', offset(6001))).rejects.toThrow(
        new BadRequestException(
          `INV-0042 owes only ${formatRupees(6000)}; the offset can not be more.`,
        ),
      );
      expect(prisma.invoice.update).not.toHaveBeenCalled();
      expect(prisma.clientDepositEntry.create).not.toHaveBeenCalled();
    });

    it('rejects an invoice of another client with 404', async () => {
      const { prisma, service } = build();
      lockedWith(prisma, 'OPEN', 20000);
      prisma.$queryRaw.mockResolvedValueOnce([invoice({ clientId: 'c2' })]);
      await expect(service.record(OWNER, 'd1', offset(100))).rejects.toThrow(
        new NotFoundException('This invoice was not found for this client.'),
      );
      expect(prisma.invoice.update).not.toHaveBeenCalled();
    });

    it('rejects a missing invoice with 404', async () => {
      const { prisma, service } = build();
      lockedWith(prisma, 'OPEN', 20000);
      prisma.$queryRaw.mockResolvedValueOnce([]);
      await expect(service.record(OWNER, 'd1', offset(100))).rejects.toThrow(
        'This invoice was not found for this client.',
      );
    });

    it('answers 409 for a void invoice', async () => {
      const { prisma, service } = build();
      lockedWith(prisma, 'OPEN', 20000);
      prisma.$queryRaw.mockResolvedValueOnce([invoice({ status: 'VOID' })]);
      await expect(service.record(OWNER, 'd1', offset(100))).rejects.toThrow(
        new ConflictException('INV-0042 is void.'),
      );
    });

    it('answers 409 when the deposit expired before the offset day', async () => {
      const { prisma, service } = build();
      prisma.$queryRaw.mockResolvedValueOnce([
        { status: 'OPEN', clientId: 'c1', expiresOn: new Date('2026-01-31') },
      ]);
      prisma.clientDepositEntry.aggregate.mockResolvedValueOnce(sum(20000));
      prisma.$queryRaw.mockResolvedValueOnce([invoice()]);
      await expect(
        service.record(OWNER, 'd1', {
          ...offset(100),
          occurredOn: '2026-02-01',
        }),
      ).rejects.toThrow(ConflictException);
      expect(prisma.invoice.update).not.toHaveBeenCalled();
    });

    it('allows an offset on the expiry day itself', async () => {
      const { prisma, service } = build();
      prisma.$queryRaw.mockResolvedValueOnce([
        { status: 'OPEN', clientId: 'c1', expiresOn: new Date('2026-01-31') },
      ]);
      prisma.clientDepositEntry.aggregate
        .mockResolvedValueOnce(sum(20000))
        .mockResolvedValueOnce(sum(19900));
      prisma.$queryRaw.mockResolvedValueOnce([invoice()]);
      await service.record(OWNER, 'd1', {
        ...offset(100),
        occurredOn: '2026-01-31',
      });
      expect(prisma.invoice.update).toHaveBeenCalled();
    });

    it('answers 409 for an invoice paid in full', async () => {
      const { prisma, service } = build();
      lockedWith(prisma, 'OPEN', 20000);
      prisma.$queryRaw.mockResolvedValueOnce([
        invoice({ settledPaise: 10000 }),
      ]);
      await expect(service.record(OWNER, 'd1', offset(100))).rejects.toThrow(
        new ConflictException('INV-0042 is paid in full.'),
      );
    });

    it('checks the balance before it locks the invoice', async () => {
      const { prisma, service } = build();
      lockedWith(prisma, 'OPEN', 100);
      await expect(service.record(OWNER, 'd1', offset(200))).rejects.toThrow(
        `Only ${formatRupees(100)} is held; the amount can not be more.`,
      );
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    });

    it('rejects an offset above the held balance', async () => {
      const { prisma, service } = build();
      lockedWith(prisma, 'OPEN', 5000);
      await expect(service.record(OWNER, 'd1', offset(5001))).rejects.toThrow(
        new BadRequestException(
          `Only ${formatRupees(5000)} is held; the amount can not be more.`,
        ),
      );
    });
  });
});

describe('ClientDepositsService.reverse', () => {
  const entry = (over: Record<string, unknown> = {}) => ({
    id: 'e1',
    kind: 'RECEIVED',
    deltaPaise: 5000,
    invoiceId: null,
    reversal: null,
    ...over,
  });
  const reason = { reason: 'Entered by mistake' };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-05T19:00:00Z')); // 2026-12-06 00:30 IST
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function withEntry(over: Record<string, unknown>, ...balances: number[]) {
    const ctx = build();
    lockedWith(ctx.prisma, 'OPEN', ...balances);
    ctx.prisma.clientDepositEntry.findFirst.mockResolvedValue(entry(over));
    return ctx;
  }
  const created = (p: ReturnType<typeof build>['prisma']) =>
    p.clientDepositEntry.create.mock.calls[0]?.[0].data;

  it('answers 409 on a closed deposit', async () => {
    const { prisma, service } = build();
    lockedWith(prisma, 'CLOSED');
    await expect(service.reverse(OWNER, 'd1', 'e1', reason)).rejects.toThrow(
      new ConflictException(CLOSED),
    );
  });

  it('reverses a RECEIVED row, dated by the India day', async () => {
    const { prisma, service } = withEntry({}, 5000, 0);
    await service.reverse(OWNER, 'd1', 'e1', reason);
    expect(prisma.clientDepositEntry.findFirst).toHaveBeenCalledWith({
      where: { id: 'e1', depositId: 'd1' },
      select: {
        id: true,
        kind: true,
        deltaPaise: true,
        invoiceId: true,
        reversal: { select: { id: true } },
      },
    });
    expect(created(prisma)).toEqual({
      depositId: 'd1',
      kind: 'REVERSAL',
      deltaPaise: -5000,
      occurredOn: new Date('2026-12-06T00:00:00Z'),
      invoiceId: null,
      reversesId: 'e1',
      note: 'Entered by mistake',
      createdById: 'u1',
    });
    expect(prisma.invoice.update).not.toHaveBeenCalled();
  });

  it('allows a reversal that takes the balance exactly to zero', async () => {
    const { prisma, service } = withEntry({}, 5000, 0);
    await service.reverse(OWNER, 'd1', 'e1', reason);
    expect(prisma.clientDepositEntry.create).toHaveBeenCalledTimes(1);
  });

  it('answers 404 for a ledger row of another deposit', async () => {
    const { prisma, service } = build();
    lockedWith(prisma, 'OPEN');
    prisma.clientDepositEntry.findFirst.mockResolvedValue(null);
    await expect(service.reverse(OWNER, 'd1', 'e9', reason)).rejects.toThrow(
      new NotFoundException('This ledger row was not found.'),
    );
  });

  it('refuses to reverse a reversal', async () => {
    const { service } = withEntry({ kind: 'REVERSAL', deltaPaise: -5000 });
    await expect(service.reverse(OWNER, 'd1', 'e1', reason)).rejects.toThrow(
      new BadRequestException('A reversal can not be reversed.'),
    );
  });

  it('answers 409 for a row that is already reversed', async () => {
    const { service } = withEntry({ reversal: { id: 'r1' } });
    await expect(service.reverse(OWNER, 'd1', 'e1', reason)).rejects.toThrow(
      new ConflictException('This row is already reversed.'),
    );
  });

  it('answers 409 when reversing would take the balance below zero', async () => {
    const { prisma, service } = withEntry({}, 3000);
    await expect(service.reverse(OWNER, 'd1', 'e1', reason)).rejects.toThrow(
      new ConflictException(
        'Reversing this would take the balance below zero. Reverse the later rows first.',
      ),
    );
    expect(prisma.clientDepositEntry.create).not.toHaveBeenCalled();
  });

  it('answers 409 when reversing a REFUND would pass the cap', async () => {
    const { prisma, service } = withEntry(
      { kind: 'REFUND', deltaPaise: -5000 },
      MAX_INVOICE_PAISE - 1000,
    );
    await expect(service.reverse(OWNER, 'd1', 'e1', reason)).rejects.toThrow(
      new ConflictException(
        `The balance can not pass ${formatRupees(MAX_INVOICE_PAISE)}.`,
      ),
    );
    expect(prisma.clientDepositEntry.create).not.toHaveBeenCalled();
  });

  it('gives an OFFSET back to the invoice and writes a positive REVERSAL', async () => {
    const { prisma, service } = withEntry(
      { kind: 'OFFSET', deltaPaise: -8000, invoiceId: 'inv1' },
      0,
      8000,
    );
    prisma.$queryRaw.mockResolvedValueOnce([
      {
        clientId: 'c1',
        number: 'INV-1',
        status: 'ISSUED',
        totalPaise: 9000,
        settledPaise: 8000,
      },
    ]);
    await service.reverse(OWNER, 'd1', 'e1', reason);
    expect(prisma.invoice.update).toHaveBeenCalledWith({
      where: { id: 'inv1' },
      data: { settledPaise: { decrement: 8000 } },
    });
    expect(created(prisma)).toMatchObject({
      kind: 'REVERSAL',
      deltaPaise: 8000,
      invoiceId: 'inv1',
      reversesId: 'e1',
    });
  });

  it('answers 409 when the invoice no longer shows the offset as settled', async () => {
    const { prisma, service } = withEntry(
      { kind: 'OFFSET', deltaPaise: -8000, invoiceId: 'inv1' },
      0,
    );
    prisma.$queryRaw.mockResolvedValueOnce([
      {
        clientId: 'c1',
        number: 'INV-1',
        status: 'ISSUED',
        totalPaise: 9000,
        settledPaise: 3000,
      },
    ]);
    await expect(service.reverse(OWNER, 'd1', 'e1', reason)).rejects.toThrow(
      new ConflictException(
        'The invoice no longer shows this offset as settled.',
      ),
    );
    expect(prisma.invoice.update).not.toHaveBeenCalled();
  });

  it('answers 409 when the offset invoice is void', async () => {
    const { prisma, service } = withEntry(
      { kind: 'OFFSET', deltaPaise: -8000, invoiceId: 'inv1' },
      0,
    );
    prisma.$queryRaw.mockResolvedValueOnce([
      {
        clientId: 'c1',
        number: 'INV-1',
        status: 'VOID',
        totalPaise: 9000,
        settledPaise: 8000,
      },
    ]);
    await expect(service.reverse(OWNER, 'd1', 'e1', reason)).rejects.toThrow(
      new ConflictException(
        'INV-1 is void, so this offset can not be reversed.',
      ),
    );
    expect(prisma.invoice.update).not.toHaveBeenCalled();
    expect(prisma.clientDepositEntry.create).not.toHaveBeenCalled();
  });

  it('answers 409 when the invoice cannot be locked', async () => {
    const { prisma, service } = withEntry(
      { kind: 'OFFSET', deltaPaise: -8000, invoiceId: 'inv1' },
      0,
    );
    prisma.$queryRaw.mockResolvedValueOnce([]);
    await expect(service.reverse(OWNER, 'd1', 'e1', reason)).rejects.toThrow(
      'The invoice no longer shows this offset as settled.',
    );
  });

  it('turns a unique violation on the reversal insert into the already-reversed 409', async () => {
    const { prisma, service } = withEntry({}, 5000);
    prisma.clientDepositEntry.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    await expect(service.reverse(OWNER, 'd1', 'e1', reason)).rejects.toThrow(
      new ConflictException('This row is already reversed.'),
    );
  });

  it('rethrows any other error unchanged', async () => {
    const { prisma, service } = withEntry({}, 5000);
    const boom = new Error('db down');
    prisma.clientDepositEntry.create.mockRejectedValue(boom);
    await expect(service.reverse(OWNER, 'd1', 'e1', reason)).rejects.toBe(boom);
  });
});

describe('ClientDepositsService.close', () => {
  const close = (over: Partial<CloseDepositDto> = {}): CloseDepositDto =>
    over as CloseDepositDto;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-05T19:00:00Z')); // 2026-12-06 00:30 IST
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('answers 409 on an already closed deposit, before reading the balance', async () => {
    const { prisma, service } = build();
    lockedWith(prisma, 'CLOSED');
    await expect(service.close(OWNER, 'd1', close())).rejects.toThrow(
      new ConflictException(CLOSED),
    );
    expect(prisma.clientDepositEntry.aggregate).not.toHaveBeenCalled();
    expect(prisma.clientDeposit.update).not.toHaveBeenCalled();
  });

  it('closes with no balance and ignores remaining', async () => {
    const { prisma, service } = build();
    lockedWith(prisma, 'OPEN', 0);
    await service.close(OWNER, 'd1', close({ remaining: 'REFUND' }));
    expect(prisma.clientDepositEntry.create).not.toHaveBeenCalled();
    expect(prisma.clientDeposit.update).toHaveBeenCalledWith({
      where: { id: 'd1' },
      data: {
        status: 'CLOSED',
        closedAt: new Date('2026-12-05T19:00:00Z'),
        closedById: 'u1',
      },
    });
  });

  it('answers 409 when money is held and no choice is made', async () => {
    const { prisma, service } = build();
    lockedWith(prisma, 'OPEN', 4500);
    await expect(service.close(OWNER, 'd1', close())).rejects.toThrow(
      new ConflictException(
        `${formatRupees(4500)} is still held. Choose to refund or forfeit it.`,
      ),
    );
    expect(prisma.clientDeposit.update).not.toHaveBeenCalled();
  });

  it('refunds the whole balance then closes, dated by the India day', async () => {
    const { prisma, service } = build();
    lockedWith(prisma, 'OPEN', 4500, 0);
    await service.close(
      OWNER,
      'd1',
      close({ remaining: 'REFUND', note: 'settled' }),
    );
    expect(prisma.clientDepositEntry.create).toHaveBeenCalledWith({
      data: {
        depositId: 'd1',
        kind: 'REFUND',
        deltaPaise: -4500,
        occurredOn: new Date('2026-12-06T00:00:00Z'),
        note: 'settled',
        createdById: 'u1',
      },
    });
    expect(prisma.clientDeposit.update).toHaveBeenCalled();
  });

  it('forfeits the whole balance with a null note when none is given', async () => {
    const { prisma, service } = build();
    lockedWith(prisma, 'OPEN', 4500, 0);
    await service.close(OWNER, 'd1', close({ remaining: 'FORFEIT' }));
    expect(prisma.clientDepositEntry.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        kind: 'FORFEIT',
        deltaPaise: -4500,
        note: null,
      }),
    });
  });

  it('treats an empty ledger (null sum) as a zero balance and closes', async () => {
    const { prisma, service } = build();
    prisma.$queryRaw.mockResolvedValueOnce([
      { status: 'OPEN', clientId: 'c1' },
    ]);
    prisma.clientDepositEntry.aggregate.mockResolvedValueOnce(sum(null));
    await service.close(OWNER, 'd1', close());
    expect(prisma.clientDepositEntry.create).not.toHaveBeenCalled();
    expect(prisma.clientDeposit.update).toHaveBeenCalled();
  });

  it('answers 404 outside the caller scope and closes nothing', async () => {
    const { prisma, service } = build();
    lockedWith(prisma, 'OPEN');
    prisma.clientDeposit.findFirst.mockResolvedValueOnce(null);
    await expect(service.close(MANAGER, 'd1', close())).rejects.toThrow(
      new NotFoundException(DEPOSIT_NOT_FOUND),
    );
    expect(prisma.clientDeposit.update).not.toHaveBeenCalled();
  });
});
