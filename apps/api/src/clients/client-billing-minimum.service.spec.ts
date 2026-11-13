import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { CommercialTerms } from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ClientBillingMinimumService } from './client-billing-minimum.service.js';
import type { FeeRevisionsService } from './fee-revisions.service.js';
import type {
  AddMinimumExceptionDto,
  SetBillingMinimumDto,
} from './dto/billing-minimum.dto.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const BOSS = {
  id: id(1),
  role: 'BOSS' as const,
  reportsToId: null,
  agencyId: id(900),
};
const CLIENT = id(10);
const NOW = new Date('2026-11-13T06:00:00Z');
const PAGE = { page: 1, pageSize: 10 } as never;

const terms = (
  model: CommercialTerms['model'],
): { terms: CommercialTerms } => ({
  terms: {
    model,
    feePaise: 100,
    feeBasisPoints: null,
    minFeePaise: null,
    feeBase: null,
    slabs: [],
    milestones: [],
  },
});

const stepRow = (over: Record<string, unknown> = {}) => ({
  minMonthlyPaise: 500000,
  minHeadcount: null,
  minQuarterlyPaise: null,
  effectiveFrom: new Date('1970-01-01T00:00:00Z'),
  updatedAt: new Date('2026-10-01T00:00:00Z'),
  updatedBy: { id: id(1), name: 'Deepa' },
  ...over,
});

const exRow = (over: Record<string, unknown> = {}) => ({
  id: id(60),
  month: new Date('2026-12-01T00:00:00Z'),
  kind: 'WAIVED' as const,
  minMonthlyPaise: null,
  minHeadcount: null,
  reason: 'Slow month',
  createdAt: new Date('2026-11-01T00:00:00Z'),
  cancelledAt: null as Date | null,
  cancelReason: null,
  createdBy: { id: id(1), name: 'Deepa' },
  ...over,
});

describe('ClientBillingMinimumService', () => {
  let min: Record<string, ReturnType<typeof vi.fn>>;
  let ex: Record<string, ReturnType<typeof vi.fn>>;
  let chg: Record<string, ReturnType<typeof vi.fn>>;
  let invoice: { findFirst: ReturnType<typeof vi.fn> };
  let client: { findFirst: ReturnType<typeof vi.fn> };
  let revisions: { inForce: ReturnType<typeof vi.fn> };
  let queryRaw: ReturnType<typeof vi.fn>;
  let service: ClientBillingMinimumService;

  beforeEach(() => {
    min = {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      upsert: vi.fn().mockResolvedValue({}),
    };
    ex = {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      findUniqueOrThrow: vi.fn().mockResolvedValue(exRow()),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue({ id: id(60) }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    };
    chg = {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue({}),
    };
    invoice = { findFirst: vi.fn().mockResolvedValue(null) };
    client = { findFirst: vi.fn().mockResolvedValue({ id: CLIENT }) };
    revisions = { inForce: vi.fn().mockResolvedValue(terms('PER_HEAD')) };
    queryRaw = vi.fn().mockResolvedValue([{ id: CLIENT }]);
    const tx = {
      client,
      invoice,
      clientBillingMinimum: min,
      clientBillingMinimumException: ex,
      clientBillingMinimumChange: chg,
      $queryRaw: queryRaw,
    };
    const prisma = {
      ...tx,
      $transaction: vi.fn((arg: unknown) =>
        typeof arg === 'function'
          ? arg(tx)
          : Promise.all(arg as Promise<unknown>[]),
      ),
    };
    service = new ClientBillingMinimumService(
      prisma as unknown as PrismaService,
      revisions as unknown as FeeRevisionsService,
    );
  });

  describe('get', () => {
    it('is a 404 outside scope', async () => {
      client.findFirst.mockResolvedValue(null);
      await expect(service.get(BOSS, CLIENT, NOW)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('answers empty figures when the client has none, with later steps listed', async () => {
      min.findMany.mockResolvedValue([
        {
          effectiveFrom: new Date('2027-01-01T00:00:00Z'),
          minMonthlyPaise: 9,
          minHeadcount: null,
        },
      ]);
      revisions.inForce.mockResolvedValue(null);
      const out = await service.get(BOSS, CLIENT, NOW);
      expect(out).toMatchObject({
        minMonthlyPaise: null,
        minHeadcount: null,
        effectiveFrom: null,
        updatedAt: null,
        warning: null,
      });
      expect(out.later).toEqual([
        { effectiveFrom: '2027-01-01', minMonthlyPaise: 9, minHeadcount: null },
      ]);
    });

    it('hides the placeholder start date of undated figures', async () => {
      min.findFirst.mockResolvedValue(stepRow());
      const out = await service.get(BOSS, CLIENT, NOW);
      expect(out.effectiveFrom).toBeNull();
      expect(out.minMonthlyPaise).toBe(500000);
      expect(out.warning).toBeNull();
    });

    it('shows a dated start and warns when the fee model ignores the figures', async () => {
      min.findFirst.mockResolvedValue(
        stepRow({ effectiveFrom: new Date('2026-10-01T00:00:00Z') }),
      );
      revisions.inForce.mockResolvedValue(terms('RETAINER'));
      const out = await service.get(BOSS, CLIENT, NOW);
      expect(out.effectiveFrom).toBe('2026-10-01');
      expect(out.warning).toMatch(/not applied/);
    });
  });

  describe('set', () => {
    const body = (
      over: Partial<SetBillingMinimumDto> = {},
    ): SetBillingMinimumDto =>
      ({ minMonthlyPaise: 700000, ...over }) as SetBillingMinimumDto;

    const savedAfter = () => {
      // get() after the write reads the saved row
      min.findFirst.mockResolvedValue(stepRow({ minMonthlyPaise: 700000 }));
    };

    it('is a 404 when the client is outside scope', async () => {
      client.findFirst.mockResolvedValue(null);
      await expect(
        service.set(BOSS, CLIENT, body(), NOW),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('refuses figures the fee model does not take', async () => {
      revisions.inForce.mockResolvedValue(terms('RETAINER'));
      await expect(
        service.set(BOSS, CLIENT, body(), NOW),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuses a quarterly commitment on a retainer', async () => {
      revisions.inForce.mockResolvedValue(terms('RETAINER'));
      await expect(
        service.set(
          BOSS,
          CLIENT,
          { minQuarterlyPaise: 100 } as SetBillingMinimumDto,
          NOW,
        ),
      ).rejects.toThrow(/quarterly commitment/);
    });

    it('writes nothing when the figures equal what already applies', async () => {
      min.findFirst.mockResolvedValue(stepRow({ minMonthlyPaise: 700000 }));
      await service.set(BOSS, CLIENT, body(), NOW);
      expect(min.upsert).not.toHaveBeenCalled();
      expect(chg.create).not.toHaveBeenCalled();
    });

    it('saves undated figures when the client has no dated step', async () => {
      savedAfter();
      min.findFirst
        .mockResolvedValueOnce(null) // dated step check
        .mockResolvedValueOnce(null) // before
        .mockResolvedValue(stepRow({ minMonthlyPaise: 700000 }));
      await service.set(BOSS, CLIENT, body(), NOW);
      const arg = min.upsert.mock.calls[0]?.[0] as {
        where: { clientId_effectiveFrom: { effectiveFrom: Date } };
      };
      expect(arg.where.clientId_effectiveFrom.effectiveFrom).toEqual(
        new Date('1970-01-01T00:00:00Z'),
      );
      expect(invoice.findFirst).not.toHaveBeenCalled();
      const log = chg.create.mock.calls[0]?.[0] as {
        data: { month: null; action: string; fromMinMonthlyPaise: null };
      };
      expect(log.data).toMatchObject({
        action: 'TERMS_SET',
        month: null,
        fromMinMonthlyPaise: null,
      });
    });

    it('starts this month once a dated step exists', async () => {
      min.findFirst
        .mockResolvedValueOnce({ id: id(5) }) // dated step exists
        .mockResolvedValueOnce(null) // before
        .mockResolvedValue(stepRow());
      await service.set(BOSS, CLIENT, body(), NOW);
      const arg = min.upsert.mock.calls[0]?.[0] as {
        create: { effectiveFrom: Date };
      };
      expect(arg.create.effectiveFrom).toEqual(
        new Date('2026-11-01T00:00:00Z'),
      );
    });

    it('takes an explicit start month and a quarterly figure', async () => {
      revisions.inForce.mockResolvedValue(terms('PER_HEAD'));
      min.findFirst.mockResolvedValueOnce(null).mockResolvedValue(stepRow());
      await service.set(
        BOSS,
        CLIENT,
        body({ effectiveFrom: '2027-02', minQuarterlyPaise: 900 }),
        NOW,
      );
      const arg = min.upsert.mock.calls[0]?.[0] as {
        create: { effectiveFrom: Date; minQuarterlyPaise: number };
      };
      expect(arg.create.effectiveFrom).toEqual(
        new Date('2027-02-01T00:00:00Z'),
      );
      expect(arg.create.minQuarterlyPaise).toBe(900);
      // priced on the terms of the start month, a future month
      expect(revisions.inForce.mock.calls[0]?.[1]).toBe('2027-02-01');
    });

    it('refuses a step reaching into an invoiced month', async () => {
      invoice.findFirst.mockResolvedValue({
        number: 'FA/26-27/0001',
        billingMonth: new Date('2026-12-01T00:00:00Z'),
      });
      min.findFirst.mockResolvedValue(null);
      await expect(
        service.set(BOSS, CLIENT, body({ effectiveFrom: '2026-12' }), NOW),
      ).rejects.toThrow(/already invoiced \(FA\/26-27\/0001\)/);
    });

    it('passes when the invoice found has no billing month', async () => {
      invoice.findFirst.mockResolvedValue({ number: 'X', billingMonth: null });
      min.findFirst.mockResolvedValue(null);
      await service.set(BOSS, CLIENT, body({ effectiveFrom: '2026-12' }), NOW);
      expect(min.upsert).toHaveBeenCalled();
    });

    it('saves without a known fee model', async () => {
      revisions.inForce.mockResolvedValue(null);
      min.findFirst.mockResolvedValue(null);
      await service.set(BOSS, CLIENT, body({ minQuarterlyPaise: 5 }), NOW);
      expect(min.upsert).toHaveBeenCalled();
    });
  });

  describe('forMonth', () => {
    it('answers the standing figures with no exception', async () => {
      min.findFirst.mockResolvedValue({
        minMonthlyPaise: 500000,
        minHeadcount: null,
        minQuarterlyPaise: 900,
      });
      const out = await service.forMonth(CLIENT, '2026-12');
      expect(out.standing.minMonthlyPaise).toBe(500000);
      expect(out.quarterlyPaise).toBe(900);
      expect(out.exception).toBeNull();
      expect(out.effective.minMonthlyPaise).toBe(500000);
    });

    it('falls back to no minimum', async () => {
      const out = await service.forMonth(CLIENT, '2026-12');
      expect(out.standing).toEqual({
        minMonthlyPaise: null,
        minHeadcount: null,
      });
      expect(out.quarterlyPaise).toBeNull();
    });

    it('a waiver clears the monthly and the quarterly figures', async () => {
      min.findFirst.mockResolvedValue({
        minMonthlyPaise: 500000,
        minHeadcount: null,
        minQuarterlyPaise: 900,
      });
      ex.findFirst.mockResolvedValue({
        kind: 'WAIVED',
        minMonthlyPaise: null,
        minHeadcount: null,
        reason: 'Slow',
      });
      const out = await service.forMonth(CLIENT, '2026-12');
      expect(out.quarterlyPaise).toBeNull();
      expect(out.exception?.reason).toBe('Slow');
      expect(out.effective.minMonthlyPaise).toBeNull();
    });

    it('a replacing exception keeps the quarterly figure', async () => {
      min.findFirst.mockResolvedValue({
        minMonthlyPaise: 500000,
        minHeadcount: null,
        minQuarterlyPaise: 900,
      });
      ex.findFirst.mockResolvedValue({
        kind: 'OVERRIDE',
        minMonthlyPaise: 100,
        minHeadcount: null,
        reason: 'Deal',
      });
      const out = await service.forMonth(CLIENT, '2026-12');
      expect(out.quarterlyPaise).toBe(900);
      expect(out.effective.minMonthlyPaise).toBe(100);
    });
  });

  describe('exceptions', () => {
    it('is a 404 outside scope', async () => {
      client.findFirst.mockResolvedValue(null);
      await expect(
        service.exceptions(BOSS, CLIENT, PAGE, false),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('hides cancelled exceptions unless asked', async () => {
      ex.findMany.mockResolvedValue([
        exRow({ cancelledAt: new Date('2026-11-05T00:00:00Z') }),
        exRow({ id: id(61) }),
      ]);
      const page = await service.exceptions(BOSS, CLIENT, PAGE, false);
      expect(ex.count).toHaveBeenCalledWith({
        where: { clientId: CLIENT, cancelledAt: null },
      });
      expect(page.items[0]?.cancelledAt).toBe('2026-11-05T00:00:00.000Z');
      expect(page.items[1]?.cancelledAt).toBeNull();
      await service.exceptions(BOSS, CLIENT, PAGE, true);
      expect(ex.count).toHaveBeenLastCalledWith({
        where: { clientId: CLIENT },
      });
    });
  });

  describe('checkExceptionShape', () => {
    const dto = (over: Partial<AddMinimumExceptionDto>) =>
      ({ month: '2026-12', reason: 'r', ...over }) as AddMinimumExceptionDto;

    it('a waiver takes no figures', () => {
      expect(() =>
        service.checkExceptionShape(dto({ kind: 'WAIVED', minHeadcount: 3 })),
      ).toThrow(/waiver takes no figures/);
      expect(() =>
        service.checkExceptionShape(
          dto({ kind: 'WAIVED', minMonthlyPaise: 3 }),
        ),
      ).toThrow(BadRequestException);
      expect(service.checkExceptionShape(dto({ kind: 'WAIVED' }))).toEqual({
        minMonthlyPaise: null,
        minHeadcount: null,
      });
    });

    it('other kinds need at least one figure', () => {
      expect(() =>
        service.checkExceptionShape(dto({ kind: 'OVERRIDE' })),
      ).toThrow(/Give the minimum/);
      expect(
        service.checkExceptionShape(dto({ kind: 'OVERRIDE', minHeadcount: 4 })),
      ).toEqual({ minMonthlyPaise: null, minHeadcount: 4 });
    });
  });

  describe('addException', () => {
    const waive = {
      month: '2026-12',
      kind: 'WAIVED',
      reason: 'Slow month',
    } as AddMinimumExceptionDto;

    it('records a waiver and its change row', async () => {
      const out = await service.addException(BOSS, CLIENT, waive);
      expect(out.id).toBe(id(60));
      const log = chg.create.mock.calls[0]?.[0] as {
        data: { action: string; note: string };
      };
      expect(log.data.action).toBe('EXCEPTION_ADDED');
      expect(log.data.note).toBe('Waived: Slow month');
    });

    it('describes replacing figures and where the request came from', async () => {
      await service.createExceptionIn(
        {
          client,
          invoice,
          clientBillingMinimumException: ex,
          clientBillingMinimumChange: chg,
          $queryRaw: queryRaw,
        } as unknown as Prisma.TransactionClient,
        BOSS,
        CLIENT,
        {
          month: '2026-12',
          kind: 'OVERRIDE',
          minMonthlyPaise: 100,
          reason: 'Deal',
        } as AddMinimumExceptionDto,
        'asked by Deepa',
      );
      const log = chg.create.mock.calls[0]?.[0] as { data: { note: string } };
      expect(log.data.note).toBe('Different figures: Deal (asked by Deepa)');
    });

    it('refuses figures the fee model does not take', async () => {
      revisions.inForce.mockResolvedValue(terms('RETAINER'));
      await expect(
        service.addException(BOSS, CLIENT, {
          month: '2026-12',
          kind: 'OVERRIDE',
          minMonthlyPaise: 100,
          reason: 'Deal',
        } as AddMinimumExceptionDto),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuses an already invoiced month', async () => {
      invoice.findFirst.mockResolvedValue({ number: 'FA/26-27/0007' });
      await expect(service.addException(BOSS, CLIENT, waive)).rejects.toThrow(
        /already invoiced \(FA\/26-27\/0007\)/,
      );
    });

    it('allows one live exception per month', async () => {
      ex.findFirst.mockResolvedValue({ id: id(61) });
      await expect(service.addException(BOSS, CLIENT, waive)).rejects.toThrow(
        /already has an exception/,
      );
    });

    it('turns a unique race into the same sentence', async () => {
      ex.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('dup', {
          code: 'P2002',
          clientVersion: 'x',
        }),
      );
      await expect(service.addException(BOSS, CLIENT, waive)).rejects.toThrow(
        /already has an exception/,
      );
    });

    it('rethrows other failures', async () => {
      ex.create.mockRejectedValue(new Error('boom'));
      await expect(service.addException(BOSS, CLIENT, waive)).rejects.toThrow(
        'boom',
      );
    });

    it('is a 404 outside scope', async () => {
      client.findFirst.mockResolvedValue(null);
      await expect(
        service.addException(BOSS, CLIENT, waive),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('cancelException', () => {
    it('cancels and logs the figures that were dropped', async () => {
      ex.findFirst.mockResolvedValue({
        month: new Date('2026-12-01T00:00:00Z'),
        minMonthlyPaise: 100,
        minHeadcount: null,
      });
      const out = await service.cancelException(BOSS, CLIENT, id(60), 'Wrong');
      expect(out.id).toBe(id(60));
      const log = chg.create.mock.calls[0]?.[0] as {
        data: { action: string; fromMinMonthlyPaise: number; note: string };
      };
      expect(log.data).toMatchObject({
        action: 'EXCEPTION_CANCELLED',
        fromMinMonthlyPaise: 100,
        note: 'Wrong',
      });
    });

    it('is a 404 for an unknown exception', async () => {
      await expect(
        service.cancelException(BOSS, CLIENT, id(60), 'x'),
      ).rejects.toThrow(/not found/);
    });

    it('is a 404 when it was cancelled in between', async () => {
      ex.findFirst.mockResolvedValue({
        month: new Date('2026-12-01T00:00:00Z'),
        minMonthlyPaise: null,
        minHeadcount: null,
      });
      ex.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        service.cancelException(BOSS, CLIENT, id(60), 'x'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('changes', () => {
    it('is a 404 outside scope', async () => {
      client.findFirst.mockResolvedValue(null);
      await expect(service.changes(BOSS, CLIENT, PAGE)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('formats months and times, null for an undated change', async () => {
      chg.findMany.mockResolvedValue([
        {
          id: id(70),
          action: 'TERMS_SET',
          month: new Date('2026-12-01T00:00:00Z'),
          createdAt: new Date('2026-11-01T00:00:00Z'),
          changedBy: { id: id(1), name: 'Deepa' },
        },
        {
          id: id(71),
          action: 'TERMS_SET',
          month: null,
          createdAt: new Date('2026-11-02T00:00:00Z'),
          changedBy: { id: id(1), name: 'Deepa' },
        },
      ]);
      const page = await service.changes(BOSS, CLIENT, PAGE);
      expect(page.items.map((i) => i.month)).toEqual(['2026-12-01', null]);
    });
  });
});
