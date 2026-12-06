import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { NO_BILLING_MINIMUM, type CommercialTerms } from '@fa/shared';
import { BOOTSTRAP_AGENCY_ID } from '../common/agency.js';
import { clientScope } from '../common/data-scope.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ClientBillingMinimumService } from './client-billing-minimum.service.js';
import type { AddMinimumExceptionDto } from './dto/billing-minimum.dto.js';
import type { FeeRevisionsService } from './fee-revisions.service.js';
import { lockClient } from './lock-client.js';

vi.mock('./lock-client.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lock-client.js')>()),
  lockClient: vi.fn(),
}));

const CLIENT = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const EXC = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const OWNER = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  role: 'BOSS' as const,
  reportsToId: null,
  agencyId: BOOTSTRAP_AGENCY_ID,
};
const MANAGER = { ...OWNER, role: 'MANAGER' as const };

const day = (d: string) => new Date(`${d}T00:00:00Z`);
const model = (m: CommercialTerms['model']) => ({
  terms: {
    model: m,
    feePaise: 100,
    feeBasisPoints: null,
    minFeePaise: null,
    feeBase: null,
    slabs: [],
    milestones: [],
  } satisfies CommercialTerms,
});

const stored = (over: Record<string, unknown> = {}) => ({
  minMonthlyPaise: 1000000,
  minHeadcount: 5,
  minQuarterlyPaise: null,
  retainerPaise: null,
  effectiveFrom: day('2026-10-01'),
  updatedAt: new Date('2026-11-01T05:00:00Z'),
  updatedBy: { id: OWNER.id, name: 'Deepa' },
  ...over,
});

function setup() {
  const state = {
    dated: null as unknown,
    before: null as unknown,
  };
  const db = {
    client: { findFirst: vi.fn().mockResolvedValue({ id: CLIENT }) },
    clientBillingMinimum: {
      findFirst: vi.fn(
        async (a: { where: { effectiveFrom: Record<string, Date> } }) =>
          'gt' in a.where.effectiveFrom ? state.dated : state.before,
      ),
      findMany: vi.fn().mockResolvedValue([]),
      upsert: vi.fn(),
    },
    clientBillingMinimumException: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      findUniqueOrThrow: vi.fn(),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue({ id: EXC }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    clientBillingMinimumChange: {
      create: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    invoice: { findFirst: vi.fn().mockResolvedValue(null) },
    $transaction: vi.fn((fn: unknown) =>
      typeof fn === 'function'
        ? (fn as (tx: unknown) => unknown)(db)
        : Promise.all(fn as unknown[]),
    ),
  };
  const revisions = { inForce: vi.fn().mockResolvedValue(model('PER_HEAD')) };
  const service = new ClientBillingMinimumService(
    db as unknown as PrismaService,
    revisions as unknown as FeeRevisionsService,
  );
  return { db, revisions, service, state };
}

const NOW = new Date('2026-12-06T10:00:00Z');
const q = (over: Record<string, unknown> = {}) =>
  ({ page: 1, pageSize: 20, ...over }) as never;

beforeEach(() => {
  vi.clearAllMocks();
});

describe('ClientBillingMinimumService.get', () => {
  it('is a 404 out of scope before any figure is read', async () => {
    const { db, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    await expect(service.get(MANAGER, CLIENT, NOW)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(db.client.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: CLIENT }, clientScope(MANAGER)] },
      select: { id: true },
    });
    expect(db.clientBillingMinimum.findFirst).not.toHaveBeenCalled();
  });

  it('answers the empty figures and no warning when there is no standing row', async () => {
    const { service } = setup();
    expect(await service.get(OWNER, CLIENT, NOW)).toEqual({
      ...NO_BILLING_MINIMUM,
      minQuarterlyPaise: null,
      retainerPaise: null,
      effectiveFrom: null,
      updatedAt: null,
      updatedBy: null,
      warning: null,
      later: [],
    });
  });

  it('warns when the saved figures do not suit the fee model in force', async () => {
    const { service, revisions, state } = setup();
    state.before = stored({ minHeadcount: 3, minMonthlyPaise: null });
    revisions.inForce.mockResolvedValue(model('MARKUP'));
    const out = await service.get(OWNER, CLIENT, NOW);
    expect(out.warning).toMatch(/^The saved minimum is not applied/);
    expect(revisions.inForce).toHaveBeenCalledWith(CLIENT, '2026-12-06');
  });

  it('has no warning when no terms are in force', async () => {
    const { service, revisions, state } = setup();
    state.before = stored();
    revisions.inForce.mockResolvedValue(null);
    expect((await service.get(OWNER, CLIENT, NOW)).warning).toBeNull();
  });

  it.each([
    ['1970-01-01', null],
    ['2026-10-01', '2026-10-01'],
  ])('maps a figures row dated %s to effectiveFrom %s', async (from, out) => {
    const { service, state } = setup();
    state.before = stored({ effectiveFrom: day(from) });
    const got = await service.get(OWNER, CLIENT, NOW);
    expect(got.effectiveFrom).toBe(out);
    expect(got).toMatchObject({
      minMonthlyPaise: 1000000,
      minHeadcount: 5,
      updatedAt: '2026-11-01T05:00:00.000Z',
    });
  });

  it('reads the standing row and the next 12 steps by the India month of now', async () => {
    const { db, service } = setup();
    await service.get(OWNER, CLIENT, new Date('2026-12-31T20:00:00Z'));
    expect(db.clientBillingMinimum.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { clientId: CLIENT, effectiveFrom: { lte: day('2027-01-01') } },
        orderBy: { effectiveFrom: 'desc' },
      }),
    );
    expect(db.clientBillingMinimum.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { clientId: CLIENT, effectiveFrom: { gt: day('2027-01-01') } },
        orderBy: { effectiveFrom: 'asc' },
        take: 12,
      }),
    );
  });

  it('maps the later steps', async () => {
    const { db, service } = setup();
    db.clientBillingMinimum.findMany.mockResolvedValue([
      {
        effectiveFrom: day('2027-02-01'),
        minMonthlyPaise: 5,
        minHeadcount: null,
      },
    ]);
    expect((await service.get(OWNER, CLIENT, NOW)).later).toEqual([
      { effectiveFrom: '2027-02-01', minMonthlyPaise: 5, minHeadcount: null },
    ]);
  });
});

describe('ClientBillingMinimumService.set', () => {
  const dto = (over: Record<string, unknown> = {}) =>
    ({ minMonthlyPaise: 2000000, minHeadcount: 5, ...over }) as never;

  it('locks the client and is a 404 when scope fails under the lock, writing nothing', async () => {
    const { db, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    await expect(service.set(OWNER, CLIENT, dto(), NOW)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(lockClient).toHaveBeenCalledWith(db, CLIENT);
    expect(db.clientBillingMinimum.upsert).not.toHaveBeenCalled();
    expect(db.clientBillingMinimumChange.create).not.toHaveBeenCalled();
  });

  it('rejects figures the model in force cannot take', async () => {
    const { db, revisions, service } = setup();
    revisions.inForce.mockResolvedValue(model('FLAT'));
    await expect(
      service.set(OWNER, CLIENT, dto({ minHeadcount: null }), NOW),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(db.clientBillingMinimum.upsert).not.toHaveBeenCalled();
  });

  it('rejects figures out of range even with no terms in force', async () => {
    const { revisions, service } = setup();
    revisions.inForce.mockResolvedValue(null);
    await expect(
      service.set(OWNER, CLIENT, dto({ minMonthlyPaise: 0 }), NOW),
    ).rejects.toThrow('Set the minimum monthly charge above zero.');
  });

  it('rejects a quarterly commitment on a non-staffing model but skips the check with no terms', async () => {
    const { revisions, service, db } = setup();
    revisions.inForce.mockResolvedValue(model('FLAT'));
    await expect(
      service.set(
        OWNER,
        CLIENT,
        dto({
          minMonthlyPaise: null,
          minHeadcount: null,
          minQuarterlyPaise: 500000,
        }),
        NOW,
      ),
    ).rejects.toThrow(/quarterly commitment applies to per head/i);
    revisions.inForce.mockResolvedValue(null);
    await service.set(
      OWNER,
      CLIENT,
      dto({
        minMonthlyPaise: null,
        minHeadcount: null,
        minQuarterlyPaise: 500000,
      }),
      NOW,
    );
    expect(db.clientBillingMinimum.upsert).toHaveBeenCalledTimes(1);
  });

  it('with no start month and no dated step the figures are undated, and the change row month is null', async () => {
    const { db, revisions, service } = setup();
    await service.set(OWNER, CLIENT, dto(), NOW);
    expect(db.clientBillingMinimum.upsert).toHaveBeenCalledWith({
      where: {
        clientId_effectiveFrom: {
          clientId: CLIENT,
          effectiveFrom: day('1970-01-01'),
        },
      },
      create: {
        clientId: CLIENT,
        effectiveFrom: day('1970-01-01'),
        minMonthlyPaise: 2000000,
        minHeadcount: 5,
        retainerPaise: null,
        minQuarterlyPaise: null,
        updatedById: OWNER.id,
      },
      update: {
        minMonthlyPaise: 2000000,
        minHeadcount: 5,
        retainerPaise: null,
        minQuarterlyPaise: null,
        updatedById: OWNER.id,
      },
    });
    expect(revisions.inForce.mock.calls[0][1]).toBe('2026-12-06');
    expect(
      db.clientBillingMinimumChange.create.mock.calls[0][0].data.month,
    ).toBeNull();
    expect(db.invoice.findFirst).not.toHaveBeenCalled();
  });

  it('with a dated step already present the figures start this India month', async () => {
    const { db, service, state } = setup();
    state.dated = { id: 'd' };
    await service.set(OWNER, CLIENT, dto(), new Date('2026-12-31T20:00:00Z'));
    expect(
      db.clientBillingMinimum.upsert.mock.calls[0][0].create.effectiveFrom,
    ).toEqual(day('2027-01-01'));
  });

  it('uses the requested month and reads the terms for today when it is in the past, else for its own day', async () => {
    const { db, revisions, service } = setup();
    // set() reads the terms inside its transaction (3 args); the closing get() reads them with 2.
    const inTx = () =>
      revisions.inForce.mock.calls
        .filter((c) => c.length === 3)
        .map((c) => c[1]);
    await service.set(OWNER, CLIENT, dto({ effectiveFrom: '2026-11' }), NOW);
    await service.set(OWNER, CLIENT, dto({ effectiveFrom: '2027-03' }), NOW);
    await service.set(OWNER, CLIENT, dto({ effectiveFrom: '2026-12' }), NOW);
    expect(inTx()).toEqual(['2026-12-06', '2027-03-01', '2026-12-06']);
    expect(
      db.clientBillingMinimumChange.create.mock.calls[1][0].data.month,
    ).toEqual(day('2027-03-01'));
  });

  it('writes nothing when the figures in force from that month are unchanged', async () => {
    const { db, service, state } = setup();
    state.before = stored({ minMonthlyPaise: 2000000, minHeadcount: 5 });
    await service.set(OWNER, CLIENT, dto(), NOW);
    expect(db.clientBillingMinimum.upsert).not.toHaveBeenCalled();
    expect(db.clientBillingMinimumChange.create).not.toHaveBeenCalled();
  });

  it('is a no-op for all-empty input with no prior row, but writes when only the quarterly changes', async () => {
    const { db, service, state } = setup();
    await service.set(
      OWNER,
      CLIENT,
      dto({ minMonthlyPaise: null, minHeadcount: null }),
      NOW,
    );
    expect(db.clientBillingMinimum.upsert).not.toHaveBeenCalled();
    state.before = stored({ minMonthlyPaise: 2000000, minHeadcount: 5 });
    await service.set(OWNER, CLIENT, dto({ minQuarterlyPaise: 600000 }), NOW);
    expect(db.clientBillingMinimum.upsert).toHaveBeenCalledTimes(1);
  });

  it('refuses a step reaching an invoiced month and names the invoice', async () => {
    const { db, service } = setup();
    db.invoice.findFirst.mockResolvedValue({
      number: 'INV-0042',
      billingMonth: day('2026-12-01'),
    });
    await expect(
      service.set(OWNER, CLIENT, dto({ effectiveFrom: '2026-11' }), NOW),
    ).rejects.toThrow(
      new ConflictException(
        'December 2026 is already invoiced (INV-0042). Start the figures after the last invoiced month, or void that invoice first.',
      ),
    );
    expect(db.invoice.findFirst).toHaveBeenCalledWith({
      where: {
        clientId: CLIENT,
        kind: 'STAFFING',
        status: 'ISSUED',
        billingMonth: { gte: day('2026-11-01') },
      },
      orderBy: { billingMonth: 'desc' },
      select: { number: true, billingMonth: true },
    });
    expect(db.clientBillingMinimum.upsert).not.toHaveBeenCalled();
  });

  it('writes the step and a TERMS_SET row with the before and after figures', async () => {
    const { db, service, state } = setup();
    state.before = stored({
      minMonthlyPaise: 1000000,
      minHeadcount: 3,
      retainerPaise: null,
    });
    await service.set(
      OWNER,
      CLIENT,
      dto({ effectiveFrom: '2027-02', minQuarterlyPaise: 700000 }),
      NOW,
    );
    expect(db.clientBillingMinimumChange.create).toHaveBeenCalledWith({
      data: {
        clientId: CLIENT,
        action: 'TERMS_SET',
        month: day('2027-02-01'),
        fromMinMonthlyPaise: 1000000,
        toMinMonthlyPaise: 2000000,
        fromMinHeadcount: 3,
        toMinHeadcount: 5,
        fromMinQuarterlyPaise: null,
        toMinQuarterlyPaise: 700000,
        fromRetainerPaise: null,
        toRetainerPaise: null,
        changedById: OWNER.id,
      },
    });
    expect(
      db.clientBillingMinimum.upsert.mock.calls[0][0].update.minQuarterlyPaise,
    ).toBe(700000);
  });
});

describe('ClientBillingMinimumService.forMonth', () => {
  it('keeps retainer and quarterly null with no standing row', async () => {
    const { service } = setup();
    expect(await service.forMonth(CLIENT, '2026-12')).toEqual({
      standing: {
        minMonthlyPaise: null,
        minHeadcount: null,
        retainerPaise: null,
      },
      quarterlyPaise: null,
      exception: null,
      effective: NO_BILLING_MINIMUM,
    });
  });

  it('reads the latest step on or before the month and only a live exception', async () => {
    const { db, service } = setup();
    await service.forMonth(CLIENT, '2026-12');
    expect(db.clientBillingMinimum.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { clientId: CLIENT, effectiveFrom: { lte: day('2026-12-01') } },
        orderBy: { effectiveFrom: 'desc' },
      }),
    );
    expect(db.clientBillingMinimumException.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          clientId: CLIENT,
          month: day('2026-12-01'),
          cancelledAt: null,
        },
      }),
    );
  });

  it('a waiver clears the quarterly commitment and the effective figures', async () => {
    const { db, service, state } = setup();
    state.before = stored({ minQuarterlyPaise: 300000 });
    db.clientBillingMinimumException.findFirst.mockResolvedValue({
      kind: 'WAIVED',
      minMonthlyPaise: null,
      minHeadcount: null,
      reason: 'Goodwill',
    });
    const out = await service.forMonth(CLIENT, '2026-12');
    expect(out.quarterlyPaise).toBeNull();
    expect(out.effective).toEqual(NO_BILLING_MINIMUM);
    expect(out.standing.minMonthlyPaise).toBe(1000000);
  });

  it('a different-figures exception wins over the standing figures and keeps the quarterly', async () => {
    const { db, service, state } = setup();
    state.before = stored({ minQuarterlyPaise: 300000, retainerPaise: 100 });
    db.clientBillingMinimumException.findFirst.mockResolvedValue({
      kind: 'OVERRIDE',
      minMonthlyPaise: null,
      minHeadcount: 3,
      reason: 'Fewer people',
    });
    const out = await service.forMonth(CLIENT, '2026-12');
    expect(out.quarterlyPaise).toBe(300000);
    expect(out.effective).toMatchObject({
      minMonthlyPaise: 1000000,
      minHeadcount: 3,
      retainerPaise: 100,
    });
    expect(out.exception?.reason).toBe('Fewer people');
  });
});

describe('ClientBillingMinimumService exceptions', () => {
  const excRow = (over: Record<string, unknown> = {}) => ({
    id: EXC,
    month: day('2027-02-01'),
    kind: 'OVERRIDE',
    minMonthlyPaise: 800000,
    minHeadcount: null,
    reason: 'Slow month',
    createdAt: new Date('2026-12-01T05:00:00Z'),
    cancelledAt: null,
    cancelReason: null,
    createdBy: { id: OWNER.id, name: 'Deepa' },
    ...over,
  });
  const add = (over: Partial<AddMinimumExceptionDto> = {}) =>
    ({
      month: '2027-02',
      kind: 'OVERRIDE',
      minMonthlyPaise: 800000,
      reason: 'Slow month',
      ...over,
    }) as AddMinimumExceptionDto;

  describe('list', () => {
    it('is a 404 out of scope', async () => {
      const { db, service } = setup();
      db.client.findFirst.mockResolvedValue(null);
      await expect(
        service.exceptions(MANAGER, CLIENT, q(), false),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('lists live exceptions by default and everything when asked', async () => {
      const { db, service } = setup();
      await service.exceptions(OWNER, CLIENT, q({ page: 2 }), false);
      expect(
        db.clientBillingMinimumException.findMany,
      ).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: { clientId: CLIENT, cancelledAt: null },
          orderBy: [{ month: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
          skip: 20,
          take: 20,
        }),
      );
      expect(db.clientBillingMinimumException.count).toHaveBeenLastCalledWith({
        where: { clientId: CLIENT, cancelledAt: null },
      });
      await service.exceptions(OWNER, CLIENT, q(), true);
      expect(db.clientBillingMinimumException.count).toHaveBeenLastCalledWith({
        where: { clientId: CLIENT },
      });
    });

    it('maps month and the cancel time', async () => {
      const { db, service } = setup();
      db.clientBillingMinimumException.findMany.mockResolvedValue([
        excRow(),
        excRow({ id: 'c', cancelledAt: new Date('2026-12-02T01:00:00Z') }),
      ]);
      const { items } = await service.exceptions(OWNER, CLIENT, q(), true);
      expect(items[0]).toMatchObject({
        month: '2027-02-01',
        cancelledAt: null,
      });
      expect(items[1].cancelledAt).toBe('2026-12-02T01:00:00.000Z');
    });
  });

  describe('checkExceptionShape', () => {
    it('a waiver takes no figures, and zero counts as a figure', () => {
      const { service } = setup();
      expect(() =>
        service.checkExceptionShape(
          add({ kind: 'WAIVED', minMonthlyPaise: 0 }),
        ),
      ).toThrow('A waiver takes no figures.');
      expect(() =>
        service.checkExceptionShape(
          add({ kind: 'WAIVED', minHeadcount: 2, minMonthlyPaise: null }),
        ),
      ).toThrow('A waiver takes no figures.');
      expect(
        service.checkExceptionShape(
          add({ kind: 'WAIVED', minMonthlyPaise: null }),
        ),
      ).toEqual({ minMonthlyPaise: null, minHeadcount: null });
    });

    it('different figures need at least one figure; zero is accepted as given', () => {
      const { service } = setup();
      expect(() =>
        service.checkExceptionShape(add({ minMonthlyPaise: null })),
      ).toThrow(
        'Give the minimum monthly charge or the head count to use that month.',
      );
      expect(service.checkExceptionShape(add({ minMonthlyPaise: 0 }))).toEqual({
        minMonthlyPaise: 0,
        minHeadcount: null,
      });
    });
  });

  describe('assertModelAndMonthOpenIn', () => {
    it('rejects an incompatible fee model', async () => {
      const { db, revisions, service } = setup();
      revisions.inForce.mockResolvedValue(model('FLAT'));
      await expect(
        service.assertModelAndMonthOpenIn(db as never, CLIENT, '2027-02', {
          minMonthlyPaise: 5,
          minHeadcount: null,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(db.invoice.findFirst).not.toHaveBeenCalled();
    });

    it('rejects an exactly invoiced month and names the invoice', async () => {
      const { db, service } = setup();
      db.invoice.findFirst.mockResolvedValue({ number: 'INV-0050' });
      await expect(
        service.assertModelAndMonthOpenIn(db as never, CLIENT, '2027-02', {
          minMonthlyPaise: 5,
          minHeadcount: null,
        }),
      ).rejects.toThrow(
        'February 2027 is already invoiced (INV-0050). Void that invoice first, or the exception would change nothing.',
      );
      expect(db.invoice.findFirst).toHaveBeenCalledWith({
        where: {
          clientId: CLIENT,
          kind: 'STAFFING',
          status: 'ISSUED',
          billingMonth: day('2027-02-01'),
        },
        select: { number: true },
      });
    });

    it('passes when the month is open', async () => {
      const { db, service } = setup();
      await expect(
        service.assertModelAndMonthOpenIn(db as never, CLIENT, '2027-02', {
          minMonthlyPaise: 5,
          minHeadcount: null,
        }),
      ).resolves.toBeUndefined();
    });
  });

  describe('createExceptionIn / addException', () => {
    it('refuses a second live exception for the month', async () => {
      const { db, service } = setup();
      db.clientBillingMinimumException.findFirst.mockResolvedValue({ id: 'x' });
      await expect(
        service.createExceptionIn(db as never, OWNER, CLIENT, add()),
      ).rejects.toThrow(
        'February 2027 already has an exception. Cancel it first to add another.',
      );
      expect(db.clientBillingMinimumException.findFirst).toHaveBeenCalledWith({
        where: {
          clientId: CLIENT,
          month: day('2027-02-01'),
          cancelledAt: null,
        },
        select: { id: true },
      });
      expect(db.clientBillingMinimumException.create).not.toHaveBeenCalled();
    });

    it('is a 404 out of scope, after the lock', async () => {
      const { db, service } = setup();
      db.client.findFirst.mockResolvedValue(null);
      await expect(
        service.createExceptionIn(db as never, OWNER, CLIENT, add()),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(lockClient).toHaveBeenCalled();
      expect(db.clientBillingMinimumException.create).not.toHaveBeenCalled();
    });

    it('writes the exception and a change row, with the Manager request noted', async () => {
      const { db, service } = setup();
      await service.createExceptionIn(
        db as never,
        OWNER,
        CLIENT,
        add(),
        'Manager request 12',
      );
      expect(db.clientBillingMinimumException.create).toHaveBeenCalledWith({
        data: {
          clientId: CLIENT,
          month: day('2027-02-01'),
          kind: 'OVERRIDE',
          minMonthlyPaise: 800000,
          minHeadcount: null,
          reason: 'Slow month',
          createdById: OWNER.id,
        },
        select: { id: true },
      });
      expect(db.clientBillingMinimumChange.create).toHaveBeenCalledWith({
        data: {
          clientId: CLIENT,
          action: 'EXCEPTION_ADDED',
          month: day('2027-02-01'),
          toMinMonthlyPaise: 800000,
          toMinHeadcount: null,
          note: 'Different figures: Slow month (Manager request 12)',
          changedById: OWNER.id,
        },
      });
    });

    it('words a waiver note with Waived and no suffix', async () => {
      const { db, service } = setup();
      await service.createExceptionIn(
        db as never,
        OWNER,
        CLIENT,
        add({ kind: 'WAIVED', minMonthlyPaise: null, reason: 'Goodwill' }),
      );
      expect(
        db.clientBillingMinimumChange.create.mock.calls[0][0].data.note,
      ).toBe('Waived: Goodwill');
    });

    it('addException returns the re-read exception', async () => {
      const { db, service } = setup();
      db.clientBillingMinimumException.findUniqueOrThrow.mockResolvedValue(
        excRow(),
      );
      const out = await service.addException(OWNER, CLIENT, add());
      expect(out).toMatchObject({
        id: EXC,
        month: '2027-02-01',
        cancelledAt: null,
      });
    });

    it('addException maps a unique violation to a 409 naming the month and rethrows others', async () => {
      const { db, service } = setup();
      db.$transaction.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('x', {
          code: 'P2002',
          clientVersion: 'x',
        }),
      );
      await expect(service.addException(OWNER, CLIENT, add())).rejects.toThrow(
        'February 2027 already has an exception. Cancel it first to add another.',
      );
      const boom = new Error('boom');
      db.$transaction.mockRejectedValueOnce(boom);
      await expect(service.addException(OWNER, CLIENT, add())).rejects.toBe(
        boom,
      );
    });
  });

  describe('cancelException', () => {
    it('is a 404 for an unknown exception', async () => {
      const { db, service } = setup();
      db.clientBillingMinimumException.findFirst.mockResolvedValue(null);
      await expect(
        service.cancelException(OWNER, CLIENT, EXC, 'why'),
      ).rejects.toThrow(
        'This exception was not found, or it was already cancelled.',
      );
      expect(db.clientBillingMinimumException.findFirst).toHaveBeenCalledWith({
        where: { id: EXC, clientId: CLIENT },
        select: expect.any(Object),
      });
    });

    it('is a 404 with no change row when it was cancelled between the read and the update', async () => {
      const { db, service } = setup();
      db.clientBillingMinimumException.findFirst.mockResolvedValue({
        month: day('2027-02-01'),
        minMonthlyPaise: 1,
        minHeadcount: null,
      });
      db.clientBillingMinimumException.updateMany.mockResolvedValue({
        count: 0,
      });
      await expect(
        service.cancelException(OWNER, CLIENT, EXC, 'why'),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(db.clientBillingMinimumChange.create).not.toHaveBeenCalled();
    });

    it('is a 404 out of scope before reading the exception', async () => {
      const { db, service } = setup();
      db.client.findFirst.mockResolvedValue(null);
      await expect(
        service.cancelException(MANAGER, CLIENT, EXC, 'why'),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(db.clientBillingMinimumException.findFirst).not.toHaveBeenCalled();
    });

    it('cancels, logs the old figures and returns the re-read exception', async () => {
      const { db, service } = setup();
      db.clientBillingMinimumException.findFirst.mockResolvedValue({
        month: day('2027-02-01'),
        minMonthlyPaise: 800000,
        minHeadcount: null,
      });
      db.clientBillingMinimumException.findUniqueOrThrow.mockResolvedValue(
        excRow({
          cancelledAt: new Date('2026-12-06T10:00:00Z'),
          cancelReason: 'Changed mind',
        }),
      );
      const out = await service.cancelException(
        OWNER,
        CLIENT,
        EXC,
        'Changed mind',
      );
      expect(db.clientBillingMinimumException.updateMany).toHaveBeenCalledWith({
        where: { id: EXC, clientId: CLIENT, cancelledAt: null },
        data: {
          cancelledAt: expect.any(Date),
          cancelledById: OWNER.id,
          cancelReason: 'Changed mind',
        },
      });
      expect(db.clientBillingMinimumChange.create).toHaveBeenCalledWith({
        data: {
          clientId: CLIENT,
          action: 'EXCEPTION_CANCELLED',
          month: day('2027-02-01'),
          fromMinMonthlyPaise: 800000,
          fromMinHeadcount: null,
          note: 'Changed mind',
          changedById: OWNER.id,
        },
      });
      expect(out).toMatchObject({
        cancelledAt: '2026-12-06T10:00:00.000Z',
        cancelReason: 'Changed mind',
      });
    });
  });
});

describe('ClientBillingMinimumService.changes', () => {
  it('is a 404 out of scope', async () => {
    const { db, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    await expect(service.changes(MANAGER, CLIENT, q())).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('pages newest first and maps a missing month to null', async () => {
    const { db, service } = setup();
    db.clientBillingMinimumChange.findMany.mockResolvedValue([
      { id: 'a', month: null, createdAt: new Date('2026-12-01T05:00:00Z') },
      {
        id: 'b',
        month: day('2027-02-01'),
        createdAt: new Date('2026-12-02T05:00:00Z'),
      },
    ]);
    db.clientBillingMinimumChange.count.mockResolvedValue(2);
    const out = await service.changes(
      OWNER,
      CLIENT,
      q({ page: 3, pageSize: 10 }),
    );
    expect(db.clientBillingMinimumChange.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { clientId: CLIENT },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: 20,
        take: 10,
      }),
    );
    expect(out.items.map((i) => i.month)).toEqual([null, '2027-02-01']);
    expect(out.items[0].createdAt).toBe('2026-12-01T05:00:00.000Z');
    expect(out).toMatchObject({ total: 2, page: 3, pageSize: 10 });
  });
});
