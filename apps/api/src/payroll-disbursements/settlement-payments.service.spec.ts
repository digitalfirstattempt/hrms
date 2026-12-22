import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { ReverseDisbursementDto } from './dto/reverse-disbursement.dto.js';
import type { PaySettlementDto } from './dto/settlement-payment.dto.js';
import { SettlementPaymentsService } from './settlement-payments.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const AGENCY = '00000000-0000-4000-8000-000000000001';
const CALLER = { agencyId: AGENCY, id: ME, role: 'ACCOUNTS' as const };
const SETTLEMENT = '44444444-4444-4444-8444-444444444444';
const SETTLEMENT_B = '55555555-5555-4555-8555-555555555555';
const PAYMENT = '99999999-9999-4999-8999-999999999999';
/** 2026-12-05 15:30 India time. */
const NOW = new Date('2026-12-05T10:00:00.000Z');
const NOV = new Date('2026-11-01T00:00:00.000Z');
/** What the settlement scope is for an agency-wide role. */
const SCOPE = { deployment: { client: { agencyId: AGENCY } } };

const paymentRow = (over: Record<string, unknown> = {}) => ({
  id: PAYMENT,
  settlementId: SETTLEMENT,
  status: 'PAID' as 'PAID' | 'FAILED' | 'REVERSED',
  amountPaise: 500000,
  reference: 'UTR1',
  paidOn: new Date('2026-12-01T00:00:00.000Z'),
  failureReason: null as string | null,
  reverseReason: null as string | null,
  reversedAt: null as Date | null,
  createdAt: new Date('2026-12-02T03:00:00.000Z'),
  recordedBy: { id: ME, name: 'Deepa' },
  reversedBy: null,
  ...over,
});

const settlementRow = (over: Record<string, unknown> = {}) => ({
  id: SETTLEMENT,
  deploymentId: 'dep-1',
  month: NOV,
  lastWorkingDay: new Date('2026-11-20T00:00:00.000Z'),
  netPaise: 500000,
  approvedAt: new Date('2026-11-25T05:00:00.000Z'),
  user: { id: 'u-1', name: 'Deepa' },
  disbursements: [] as ReturnType<typeof paymentRow>[],
  ...over,
});

function harness() {
  const db = {
    deploymentSettlement: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn(),
      count: vi.fn().mockResolvedValue(0),
      aggregate: vi.fn().mockResolvedValue({ _sum: {} }),
      update: vi.fn(),
    },
    settlementDisbursement: {
      aggregate: vi.fn().mockResolvedValue({ _sum: {} }),
      groupBy: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn(),
      findFirst: vi.fn(),
      updateMany: vi.fn(),
      findUniqueOrThrow: vi.fn(),
    },
    settlementDisbursementEvent: {
      create: vi.fn().mockResolvedValue({ id: 'e' }),
    },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(),
  };
  db.$transaction.mockImplementation(async (arg: unknown) =>
    Array.isArray(arg)
      ? Promise.all(arg)
      : (arg as (tx: unknown) => Promise<unknown>)(db),
  );
  const service = new SettlementPaymentsService(db as unknown as PrismaService);
  return { db, service };
}
type Harness = ReturnType<typeof harness>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('SettlementPaymentsService.list (T-1092)', () => {
  const query = { month: '2026-11', page: 1, pageSize: 20 };
  const base = { AND: [SCOPE, { status: 'APPROVED' }, { month: NOV }] };

  it('lists the approved settlements of the month in the caller deployment scope, with every read on one where', async () => {
    const h = harness();
    await h.service.list(CALLER, query);
    expect(h.db.deploymentSettlement.findMany).toHaveBeenCalledWith({
      where: base,
      select: expect.any(Object),
      orderBy: [{ lastWorkingDay: 'desc' }, { id: 'asc' }],
      skip: 0,
      take: 20,
    });
    expect(h.db.deploymentSettlement.count).toHaveBeenNthCalledWith(1, {
      where: base,
    });
    expect(h.db.deploymentSettlement.aggregate).toHaveBeenCalledWith({
      where: base,
      _sum: { netPaise: true },
    });
    expect(h.db.settlementDisbursement.aggregate).toHaveBeenCalledWith({
      where: { status: 'PAID', settlement: base },
      _sum: { amountPaise: true },
    });
    expect(h.db.$transaction).toHaveBeenCalledWith(
      expect.any(Array),
      READ_TRANSACTION,
    );
  });

  it('scopes a Manager to the clients they manage, not to the agency', async () => {
    const h = harness();
    await h.service.list({ ...CALLER, role: 'MANAGER' }, query);
    expect(
      h.db.deploymentSettlement.findMany.mock.calls[0][0].where.AND[0],
    ).toEqual({ deployment: { client: { managerId: ME } } });
  });

  it('matches nothing for a TL or a Recruiter', async () => {
    for (const role of ['TL', 'RECRUITER'] as const) {
      const h = harness();
      await h.service.list({ ...CALLER, role }, query);
      expect(
        h.db.deploymentSettlement.findMany.mock.calls[0][0].where.AND[0],
      ).toEqual({ deployment: { client: { id: { in: [] } } } });
    }
  });

  it('adds the term of each state, or none, and never counts a net of 0 as unpaid (D-22508b)', async () => {
    const paid = { disbursements: { some: { status: 'PAID' } } };
    const unpaid = { netPaise: { gt: 0 }, NOT: paid };
    const h = harness();
    await h.service.list(CALLER, { ...query, state: 'PAID' });
    const paidWhere = { AND: [base, paid] };
    expect(h.db.deploymentSettlement.findMany.mock.calls[0][0].where).toEqual(
      paidWhere,
    );
    expect(h.db.deploymentSettlement.count).toHaveBeenNthCalledWith(1, {
      where: paidWhere,
    });
    // The unpaid count is the chosen state's own matches that hold no paid payment.
    expect(h.db.deploymentSettlement.count).toHaveBeenNthCalledWith(2, {
      where: { AND: [paidWhere, unpaid] },
    });
    const h2 = harness();
    await h2.service.list(CALLER, { ...query, state: 'UNPAID' });
    expect(h2.db.deploymentSettlement.findMany.mock.calls[0][0].where).toEqual({
      AND: [base, unpaid],
    });
    const h4 = harness();
    await h4.service.list(CALLER, { ...query, state: 'NOTHING_DUE' });
    expect(h4.db.deploymentSettlement.findMany.mock.calls[0][0].where).toEqual({
      AND: [base, { netPaise: { lte: 0 }, NOT: paid }],
    });
    const h3 = harness();
    await h3.service.list(CALLER, query);
    expect(h3.db.deploymentSettlement.findMany.mock.calls[0][0].where).toEqual(
      base,
    );
  });

  it('matches the employee name or email case-insensitively for q', async () => {
    const h = harness();
    await h.service.list(CALLER, { ...query, q: 'deep' });
    const contains = { contains: 'deep', mode: 'insensitive' };
    expect(
      h.db.deploymentSettlement.findMany.mock.calls[0][0].where.AND,
    ).toContainEqual({
      user: { OR: [{ name: contains }, { email: contains }] },
    });
  });

  it('works the totals out of the approved sum and the paid sum, reading missing sums as zero', async () => {
    const h = harness();
    h.db.deploymentSettlement.aggregate.mockResolvedValue({
      _sum: { netPaise: 1000000 },
    });
    h.db.settlementDisbursement.aggregate.mockResolvedValue({
      _sum: { amountPaise: 400000 },
    });
    h.db.deploymentSettlement.count
      .mockResolvedValueOnce(3)
      .mockResolvedValueOnce(2);
    const page = await h.service.list(CALLER, query);
    expect(page.totals).toEqual({
      approvedPaise: 1000000,
      paidPaise: 400000,
      unpaidPaise: 600000,
      unpaidCount: 2,
    });
    const empty = await harness().service.list(CALLER, query);
    expect(empty.totals).toEqual({
      approvedPaise: 0,
      paidPaise: 0,
      unpaidPaise: 0,
      unpaidCount: 0,
    });
  });

  it('gives a settlement with nothing to pay its own state (D-22508b)', async () => {
    const h = harness();
    h.db.deploymentSettlement.findMany.mockResolvedValue([
      settlementRow({ netPaise: 0 }),
      settlementRow({ id: SETTLEMENT_B, netPaise: 1 }),
    ]);
    const page = await h.service.list(CALLER, query);
    expect(page.items.map((i) => i.state)).toEqual(['NOTHING_DUE', 'UNPAID']);
  });

  it('takes a row state and counts from the group-by over every payment, not the ones shown', async () => {
    const h = harness();
    h.db.deploymentSettlement.findMany.mockResolvedValue([
      settlementRow({ disbursements: [paymentRow({ status: 'FAILED' })] }),
      settlementRow({ id: SETTLEMENT_B }),
    ]);
    h.db.deploymentSettlement.count.mockResolvedValueOnce(2);
    h.db.settlementDisbursement.groupBy.mockResolvedValue([
      { settlementId: SETTLEMENT, status: 'PAID', _count: { _all: 1 } },
      { settlementId: SETTLEMENT, status: 'FAILED', _count: { _all: 2 } },
    ]);
    const page = await h.service.list(CALLER, query);
    expect(h.db.settlementDisbursement.groupBy).toHaveBeenCalledWith({
      by: ['settlementId', 'status'],
      where: { settlementId: { in: [SETTLEMENT, SETTLEMENT_B] } },
      _count: { _all: true },
    });
    expect(page.items[0]).toMatchObject({
      settlementId: SETTLEMENT,
      state: 'PAID',
      failedCount: 2,
      reversedCount: 0,
    });
    expect(page.items[1]).toMatchObject({
      settlementId: SETTLEMENT_B,
      state: 'UNPAID',
      failedCount: 0,
      reversedCount: 0,
    });
  });

  it('maps a row: month label, dates, approval time and its payments', async () => {
    const h = harness();
    h.db.deploymentSettlement.findMany.mockResolvedValue([
      settlementRow({ disbursements: [paymentRow()] }),
      settlementRow({ id: SETTLEMENT_B, approvedAt: null }),
    ]);
    const page = await h.service.list(CALLER, query);
    expect(page.items[0]).toMatchObject({
      deploymentId: 'dep-1',
      employee: { id: 'u-1', name: 'Deepa' },
      month: '2026-11',
      lastWorkingDay: '2026-11-20',
      netPaise: 500000,
      approvedAt: '2026-11-25T05:00:00.000Z',
    });
    expect(page.items[0].payments[0]).toMatchObject({
      paidOn: '2026-12-01',
      reversedAt: null,
      createdAt: '2026-12-02T03:00:00.000Z',
    });
    expect(page.items[1].approvedAt).toBeNull();
  });

  it('pages past the end with no items, the real total and an empty group-by', async () => {
    const h = harness();
    h.db.deploymentSettlement.count.mockResolvedValueOnce(3);
    const page = await h.service.list(CALLER, { ...query, page: 50 });
    expect(h.db.deploymentSettlement.findMany.mock.calls[0][0]).toMatchObject({
      skip: 49 * 20,
      take: 20,
    });
    expect(h.db.settlementDisbursement.groupBy.mock.calls[0][0].where).toEqual({
      settlementId: { in: [] },
    });
    expect(page).toMatchObject({ items: [], total: 3, page: 50, pageSize: 20 });
  });
});

describe('SettlementPaymentsService.pay (T-1092, D-1105)', () => {
  const dto = (over: Record<string, unknown> = {}) =>
    ({
      settlementId: SETTLEMENT,
      outcome: 'PAID',
      reference: 'UTR1',
      paidOn: '2026-12-01',
      reason: null,
      ...over,
    }) as unknown as PaySettlementDto;

  function payable(h: Harness, locked: Record<string, unknown> = {}) {
    h.db.deploymentSettlement.findFirst.mockResolvedValue({ id: SETTLEMENT });
    h.db.$queryRaw.mockResolvedValue([
      { status: 'APPROVED', netPaise: 500000, month: NOV, ...locked },
    ]);
    h.db.settlementDisbursement.create.mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) =>
        paymentRow({
          status: data.status,
          amountPaise: data.amountPaise,
          reference: data.reference,
          paidOn: data.paidOn,
          failureReason: data.failureReason,
        }),
    );
  }

  it('refuses a future date by the India day before any read', async () => {
    const h = harness();
    // 2026-12-05 19:00 UTC is already 2026-12-06 in India.
    vi.setSystemTime(new Date('2026-12-05T19:00:00.000Z'));
    payable(h);
    await expect(
      h.service.pay(CALLER, dto({ paidOn: '2026-12-07' })),
    ).rejects.toThrow(
      new BadRequestException("The date can't be in the future."),
    );
    expect(h.db.deploymentSettlement.findFirst).not.toHaveBeenCalled();
    const row = await h.service.pay(CALLER, dto({ paidOn: '2026-12-06' }));
    expect(row.paidOn).toBe('2026-12-06');
  });

  it('refuses a failed payment with no reason and a paid one with a reason, before any read', async () => {
    const h = harness();
    await expect(
      h.service.pay(CALLER, dto({ outcome: 'FAILED', reason: null })),
    ).rejects.toThrow(
      new BadRequestException("Enter the bank's reason for the failure."),
    );
    await expect(
      h.service.pay(CALLER, dto({ outcome: 'PAID', reason: 'x' })),
    ).rejects.toThrow(
      new BadRequestException('A reason is only for a failed payment.'),
    );
    expect(h.db.deploymentSettlement.findFirst).not.toHaveBeenCalled();
    expect(h.db.$transaction).not.toHaveBeenCalled();
  });

  it('is a 404 for a settlement outside the deployment scope, with no transaction', async () => {
    const h = harness();
    h.db.deploymentSettlement.findFirst.mockResolvedValue(null);
    await expect(h.service.pay(CALLER, dto())).rejects.toThrow(
      new NotFoundException('This settlement was not found.'),
    );
    expect(h.db.deploymentSettlement.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: SETTLEMENT }, SCOPE] },
      select: { id: true },
    });
    expect(h.db.$transaction).not.toHaveBeenCalled();
  });

  it('is a 404 when the settlement row is gone at lock time, and locks it FOR UPDATE by id', async () => {
    const h = harness();
    h.db.deploymentSettlement.findFirst.mockResolvedValue({ id: SETTLEMENT });
    h.db.$queryRaw.mockResolvedValue([]);
    await expect(h.service.pay(CALLER, dto())).rejects.toThrow(
      new NotFoundException('This settlement was not found.'),
    );
    const [strings, ...values] = h.db.$queryRaw.mock.calls[0];
    expect(strings.join('?')).toContain('FOR UPDATE');
    expect(values).toEqual([SETTLEMENT]);
    expect(h.db.settlementDisbursement.create).not.toHaveBeenCalled();
  });

  it.each(['DRAFT', 'PENDING', 'REJECTED'])(
    'refuses a settlement that is %s',
    async (status) => {
      const h = harness();
      payable(h, { status });
      await expect(h.service.pay(CALLER, dto())).rejects.toThrow(
        new ConflictException('Only an approved settlement can be paid.'),
      );
      expect(h.db.settlementDisbursement.count).not.toHaveBeenCalled();
      expect(h.db.settlementDisbursement.create).not.toHaveBeenCalled();
    },
  );

  it.each([0, -1])(
    'refuses a settlement with net %i paise',
    async (netPaise) => {
      const h = harness();
      payable(h, { netPaise });
      await expect(h.service.pay(CALLER, dto())).rejects.toThrow(
        new ConflictException('This settlement has nothing to pay.'),
      );
    },
  );

  it('pays a settlement of exactly one paise', async () => {
    const h = harness();
    payable(h, { netPaise: 1 });
    const row = await h.service.pay(CALLER, dto());
    expect(row.amountPaise).toBe(1);
  });

  it('refuses a date before the settlement month and allows its first day', async () => {
    const h = harness();
    payable(h);
    await expect(
      h.service.pay(CALLER, dto({ paidOn: '2026-10-31' })),
    ).rejects.toThrow(
      new BadRequestException(
        "The date can't be before the month this settlement is for.",
      ),
    );
    const row = await h.service.pay(CALLER, dto({ paidOn: '2026-11-01' }));
    expect(row.paidOn).toBe('2026-11-01');
  });

  it('refuses a second PAID row, with a message for each outcome', async () => {
    const h = harness();
    payable(h);
    h.db.settlementDisbursement.count.mockResolvedValue(1);
    await expect(h.service.pay(CALLER, dto())).rejects.toThrow(
      new ConflictException('This settlement is already paid.'),
    );
    await expect(
      h.service.pay(
        CALLER,
        dto({ outcome: 'FAILED', reason: 'Account closed' }),
      ),
    ).rejects.toThrow(
      new ConflictException(
        'This settlement is already paid; reverse the payment before recording a failure.',
      ),
    );
    expect(h.db.settlementDisbursement.count).toHaveBeenCalledWith({
      where: { settlementId: SETTLEMENT, status: 'PAID' },
    });
    expect(h.db.settlementDisbursement.create).not.toHaveBeenCalled();
  });

  it('refuses a repeated bank reference with the same status', async () => {
    const h = harness();
    payable(h);
    h.db.settlementDisbursement.count
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(1);
    await expect(h.service.pay(CALLER, dto())).rejects.toThrow(
      new ConflictException(
        'This bank reference is already recorded for this settlement.',
      ),
    );
    expect(h.db.settlementDisbursement.count).toHaveBeenNthCalledWith(2, {
      where: { settlementId: SETTLEMENT, reference: 'UTR1', status: 'PAID' },
    });
    expect(h.db.settlementDisbursement.create).not.toHaveBeenCalled();
  });

  it('stores the settlement net as the amount and writes its event', async () => {
    const h = harness();
    payable(h);
    const row = await h.service.pay(CALLER, dto());
    expect(h.db.settlementDisbursement.create).toHaveBeenCalledWith({
      data: {
        settlementId: SETTLEMENT,
        status: 'PAID',
        amountPaise: 500000,
        reference: 'UTR1',
        paidOn: new Date('2026-12-01T00:00:00.000Z'),
        failureReason: null,
        recordedById: ME,
        events: { create: { toStatus: 'PAID', note: null, byId: ME } },
      },
      select: expect.any(Object),
    });
    expect(row).toMatchObject({
      status: 'PAID',
      amountPaise: 500000,
      paidOn: '2026-12-01',
      createdAt: '2026-12-02T03:00:00.000Z',
    });
  });

  it('stores the bank reason of a failed payment with the full net as its amount', async () => {
    const h = harness();
    payable(h);
    await h.service.pay(
      CALLER,
      dto({ outcome: 'FAILED', reason: 'Account closed' }),
    );
    expect(
      h.db.settlementDisbursement.create.mock.calls[0][0].data,
    ).toMatchObject({
      status: 'FAILED',
      amountPaise: 500000,
      failureReason: 'Account closed',
      events: {
        create: { toStatus: 'FAILED', note: 'Account closed', byId: ME },
      },
    });
    expect(
      h.db.settlementDisbursement.count.mock.calls[1][0].where.status,
    ).toBe('FAILED');
  });
});

describe('SettlementPaymentsService.reverse (T-1092)', () => {
  const reverseDto = { reason: 'Bank took it back' } as ReverseDisbursementDto;

  function reversible(h: Harness) {
    h.db.settlementDisbursement.findFirst.mockResolvedValue({
      settlementId: SETTLEMENT,
    });
    h.db.$queryRaw.mockResolvedValue([
      { status: 'APPROVED', netPaise: 500000, month: NOV },
    ]);
    h.db.settlementDisbursement.updateMany.mockResolvedValue({ count: 1 });
    h.db.settlementDisbursement.findUniqueOrThrow.mockResolvedValue(
      paymentRow({
        status: 'REVERSED',
        reverseReason: 'Bank took it back',
        reversedAt: NOW,
        reversedBy: { id: ME, name: 'Deepa' },
      }),
    );
  }

  it('is a 404 for a payment whose settlement is outside the deployment scope', async () => {
    const h = harness();
    h.db.settlementDisbursement.findFirst.mockResolvedValue(null);
    await expect(
      h.service.reverse(CALLER, PAYMENT, reverseDto),
    ).rejects.toThrow(new NotFoundException('This payment was not found.'));
    expect(h.db.settlementDisbursement.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: PAYMENT }, { settlement: SCOPE }] },
      select: { settlementId: true },
    });
    expect(h.db.$transaction).not.toHaveBeenCalled();
  });

  it('refuses a payment that is not PAID (409) and writes no event', async () => {
    const h = harness();
    reversible(h);
    h.db.settlementDisbursement.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      h.service.reverse(CALLER, PAYMENT, reverseDto),
    ).rejects.toThrow(
      new ConflictException('Only a paid payment can be reversed.'),
    );
    expect(h.db.settlementDisbursementEvent.create).not.toHaveBeenCalled();
    expect(
      h.db.settlementDisbursement.findUniqueOrThrow,
    ).not.toHaveBeenCalled();
  });

  it('is a 404 when the settlement row is gone at lock time', async () => {
    const h = harness();
    reversible(h);
    h.db.$queryRaw.mockResolvedValue([]);
    await expect(
      h.service.reverse(CALLER, PAYMENT, reverseDto),
    ).rejects.toThrow(new NotFoundException('This settlement was not found.'));
    expect(h.db.settlementDisbursement.updateMany).not.toHaveBeenCalled();
  });

  it('marks the payment reversed with the reason and actor, writes the event and answers the row', async () => {
    const h = harness();
    reversible(h);
    const row = await h.service.reverse(CALLER, PAYMENT, reverseDto);
    expect(h.db.$queryRaw.mock.calls[0].slice(1)).toEqual([SETTLEMENT]);
    expect(h.db.settlementDisbursement.updateMany).toHaveBeenCalledWith({
      where: { id: PAYMENT, status: 'PAID' },
      data: {
        status: 'REVERSED',
        reverseReason: 'Bank took it back',
        reversedAt: NOW,
        reversedById: ME,
      },
    });
    expect(h.db.settlementDisbursementEvent.create).toHaveBeenCalledWith({
      data: {
        disbursementId: PAYMENT,
        toStatus: 'REVERSED',
        note: 'Bank took it back',
        byId: ME,
      },
      select: { id: true },
    });
    expect(row).toMatchObject({
      status: 'REVERSED',
      reversedAt: NOW.toISOString(),
      reverseReason: 'Bank took it back',
    });
  });

  it('leaves the settlement row alone, so paying again is decided by the PAID count only', async () => {
    const h = harness();
    reversible(h);
    await h.service.reverse(CALLER, PAYMENT, reverseDto);
    expect(h.db.deploymentSettlement.update).not.toHaveBeenCalled();
  });
});
