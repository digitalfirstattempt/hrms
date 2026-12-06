import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { Role } from '@fa/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invoiceClientScope, receiptScope } from '../common/data-scope.js';
import { toDbDate } from '../common/date-only.js';
import type { IncentiveRaiseService } from '../incentives/incentive-raise.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ListReceiptsQuery } from './dto/list-receipts.query.js';
import { allocateReceipt, lockReceipt } from './receipt-allocation.js';
import { notifyReceiptPosted } from './receipt-notices.js';
import { ReceiptsService } from './receipts.service.js';

vi.mock('./receipt-allocation.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./receipt-allocation.js')>()),
  allocateReceipt: vi.fn(),
  lockReceipt: vi.fn(),
}));
vi.mock('./receipt-notices.js', () => ({ notifyReceiptPosted: vi.fn() }));

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const CLIENT = '9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d';
const RECEIPT = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const AGENCY = '00000000-0000-4000-8000-000000000001';
const as = (role: Role) => ({ agencyId: AGENCY, id: ME, role });
const NOW = new Date('2026-12-06T05:00:00Z');

const query = (extra: Partial<ListReceiptsQuery> = {}): ListReceiptsQuery =>
  ({ page: 1, pageSize: 20, ...extra }) as ListReceiptsQuery;

const row = (extra: Record<string, unknown> = {}) => ({
  id: RECEIPT,
  code: 7,
  amountPaise: 150000,
  allocatedPaise: 40000,
  receivedOn: toDbDate('2026-12-01'),
  method: 'BANK_TRANSFER',
  reference: null,
  notes: null,
  createdAt: new Date('2026-12-01T06:00:00Z'),
  archivedAt: null,
  voidReason: null,
  client: { id: CLIENT, name: 'Deepa Textiles' },
  recordedBy: { id: ME, name: 'Deepa' },
  voidedBy: null,
  ...extra,
});

describe('ReceiptsService', () => {
  const AMOUNT_FIELD = { ref: 'receipt.amountPaise' };
  let prisma: {
    receipt: Record<
      'findMany' | 'count' | 'aggregate' | 'findFirst' | 'create' | 'update',
      ReturnType<typeof vi.fn>
    > & { fields: { amountPaise: unknown } };
    client: { findFirst: ReturnType<typeof vi.fn> };
    $transaction: ReturnType<typeof vi.fn>;
  };
  let incentives: { raiseOnPayment: ReturnType<typeof vi.fn> };
  let service: ReceiptsService;

  beforeEach(() => {
    vi.mocked(allocateReceipt).mockReset().mockResolvedValue([]);
    vi.mocked(lockReceipt).mockReset();
    vi.mocked(notifyReceiptPosted).mockReset();
    prisma = {
      receipt: {
        findMany: vi.fn().mockResolvedValue([row()]),
        count: vi.fn().mockResolvedValue(1),
        aggregate: vi.fn().mockResolvedValue({
          _sum: { amountPaise: 150000, allocatedPaise: 40000 },
        }),
        findFirst: vi.fn().mockResolvedValue(row()),
        create: vi.fn().mockResolvedValue({ id: RECEIPT }),
        update: vi.fn().mockResolvedValue({ id: RECEIPT }),
        fields: { amountPaise: AMOUNT_FIELD },
      },
      client: { findFirst: vi.fn().mockResolvedValue({ id: CLIENT }) },
      $transaction: vi.fn(),
    };
    // Callback form runs against `prisma` itself as the transaction client; the array form resolves its promises.
    prisma.$transaction.mockImplementation((arg: unknown) =>
      Array.isArray(arg)
        ? Promise.all(arg)
        : (arg as (tx: unknown) => Promise<unknown>)(prisma),
    );
    incentives = { raiseOnPayment: vi.fn().mockResolvedValue(undefined) };
    service = new ReceiptsService(
      prisma as unknown as PrismaService,
      incentives as unknown as IncentiveRaiseService,
    );
  });

  describe('list', () => {
    it('lists a Manager’s own clients only, with count and rows on one where', async () => {
      await service.list(as('MANAGER'), query());
      const where = prisma.receipt.findMany.mock.calls[0][0].where;
      expect(where).toEqual({
        AND: [{ client: { managerId: ME } }, { archivedAt: null }],
      });
      expect(prisma.receipt.count).toHaveBeenCalledWith({ where });
      expect(receiptScope(as('MANAGER'))).toEqual({
        client: { managerId: ME },
      });
    });

    it('lists the Owner’s agency and pages with skip and take', async () => {
      await service.list(as('BOSS'), query({ page: 3, pageSize: 10 }));
      const call = prisma.receipt.findMany.mock.calls[0][0];
      expect(call.where.AND[0]).toEqual({ client: { agencyId: AGENCY } });
      expect(call.skip).toBe(20);
      expect(call.take).toBe(10);
      expect(call.orderBy).toEqual([{ receivedOn: 'desc' }, { code: 'desc' }]);
    });

    it.each<Role>(['TL', 'RECRUITER'])(
      'gives a %s a scope that matches nothing',
      async (role) => {
        await service.list(as(role), query());
        const scope = prisma.receipt.findMany.mock.calls[0][0].where.AND[0];
        expect(scope).toEqual(receiptScope(as(role)));
        expect(scope).toEqual({ client: invoiceClientScope(as(role)) });
        expect(scope).toEqual({ client: { id: { in: [] } } });
      },
    );

    it('hides voided receipts unless includeVoided is set, but totals never count them', async () => {
      await service.list(as('BOSS'), query());
      expect(prisma.receipt.findMany.mock.calls[0][0].where.AND).toContainEqual(
        { archivedAt: null },
      );

      prisma.receipt.findMany.mockClear();
      prisma.receipt.aggregate.mockClear();
      await service.list(as('BOSS'), query({ includeVoided: true }));
      const where = prisma.receipt.findMany.mock.calls[0][0].where;
      expect(where.AND).not.toContainEqual({ archivedAt: null });
      expect(prisma.receipt.aggregate).toHaveBeenCalledWith({
        where: { AND: [where, { archivedAt: null }] },
        _sum: { amountPaise: true, allocatedPaise: true },
      });
    });

    it('totals the live amount and what is still unallocated', async () => {
      const page = await service.list(as('BOSS'), query());
      expect(page).toMatchObject({
        total: 1,
        page: 1,
        pageSize: 20,
        totalAmountPaise: 150000,
        totalUnallocatedPaise: 110000,
      });
      expect(page.items[0]).toMatchObject({
        id: RECEIPT,
        allocatedPaise: 40000,
        unallocatedPaise: 110000,
        receivedOn: '2026-12-01',
        voided: null,
      });
    });

    it('reports zero totals when no row matches (null sums)', async () => {
      prisma.receipt.findMany.mockResolvedValue([]);
      prisma.receipt.count.mockResolvedValue(0);
      prisma.receipt.aggregate.mockResolvedValue({
        _sum: { amountPaise: null, allocatedPaise: null },
      });
      const page = await service.list(as('BOSS'), query());
      expect(page.items).toEqual([]);
      expect(page.total).toBe(0);
      expect(page.totalAmountPaise).toBe(0);
      expect(page.totalUnallocatedPaise).toBe(0);
    });

    it('returns an empty page past the end with the real total', async () => {
      prisma.receipt.findMany.mockResolvedValue([]);
      prisma.receipt.count.mockResolvedValue(5);
      const page = await service.list(as('BOSS'), query({ page: 9 }));
      expect(page.items).toEqual([]);
      expect(page.total).toBe(5);
      expect(page.page).toBe(9);
    });

    it('filters by client and by the received-on bounds', async () => {
      await service.list(
        as('BOSS'),
        query({ clientId: CLIENT, from: '2026-04-01', to: '2026-04-30' }),
      );
      const filters = prisma.receipt.findMany.mock.calls[0][0].where.AND;
      expect(filters).toContainEqual({ clientId: CLIENT });
      expect(filters).toContainEqual({
        receivedOn: { gte: toDbDate('2026-04-01') },
      });
      expect(filters).toContainEqual({
        receivedOn: { lte: toDbDate('2026-04-30') },
      });
    });

    it('adds no date term when neither bound is set', async () => {
      await service.list(as('BOSS'), query());
      const filters = prisma.receipt.findMany.mock.calls[0][0].where
        .AND as Record<string, unknown>[];
      expect(filters.some((f) => 'receivedOn' in f)).toBe(false);
    });

    it('compares allocatedPaise with the amount column for the unallocated filter', async () => {
      await service.list(as('BOSS'), query({ unallocated: true }));
      const filters = prisma.receipt.findMany.mock.calls[0][0].where.AND;
      expect(filters).toContainEqual({
        archivedAt: null,
        allocatedPaise: { lt: AMOUNT_FIELD },
      });
    });

    it.each([
      ['RCT-0007', 7],
      ['rct 7', 7],
      ['rct7', 7],
      ['7', 7],
      ['000', 0],
    ])('searches a receipt code from %s', async (q, code) => {
      await service.list(as('BOSS'), query({ q }));
      const filters = prisma.receipt.findMany.mock.calls[0][0].where.AND;
      const or = filters.find((f: { OR?: unknown[] }) => f.OR).OR;
      expect(or).toHaveLength(3);
      expect(or).toContainEqual({ code });
    });

    it.each(['abc', '1234567890', 'RCT-', 'rct-12x'])(
      'adds no code term for the search %s, only reference and client name',
      async (q) => {
        await service.list(as('BOSS'), query({ q }));
        const filters = prisma.receipt.findMany.mock.calls[0][0].where.AND;
        const contains = { contains: q, mode: 'insensitive' };
        expect(filters.find((f: { OR?: unknown[] }) => f.OR).OR).toEqual([
          { reference: contains },
          { client: { name: contains } },
        ]);
      },
    );
  });

  describe('findOne', () => {
    it('is a 404 outside the caller’s scope and asks with the scope builder', async () => {
      prisma.receipt.findFirst.mockResolvedValue(null);
      await expect(service.findOne(as('MANAGER'), RECEIPT)).rejects.toThrow(
        new NotFoundException('This receipt was not found.'),
      );
      expect(prisma.receipt.findFirst.mock.calls[0][0].where).toEqual({
        AND: [{ id: RECEIPT }, receiptScope(as('MANAGER'))],
      });
    });

    it('shows a voided receipt with nothing allocated and who, when and why', async () => {
      prisma.receipt.findFirst.mockResolvedValue(
        row({
          archivedAt: new Date('2026-12-02T10:00:00Z'),
          voidReason: 'Entered twice',
          voidedBy: { id: ME, name: 'Deepa' },
        }),
      );
      const found = await service.findOne(as('BOSS'), RECEIPT);
      expect(found.allocatedPaise).toBe(0);
      expect(found.unallocatedPaise).toBe(0);
      expect(found.voided).toEqual({
        reason: 'Entered twice',
        voidedBy: { id: ME, name: 'Deepa' },
        voidedAt: '2026-12-02T10:00:00.000Z',
      });
      expect(found).not.toHaveProperty('archivedAt');
      expect(found).not.toHaveProperty('voidReason');
    });

    it('uses an empty reason when a voided row has none', async () => {
      prisma.receipt.findFirst.mockResolvedValue(
        row({
          archivedAt: new Date('2026-12-02T10:00:00Z'),
          voidedBy: { id: ME, name: 'Deepa' },
        }),
      );
      expect((await service.findOne(as('BOSS'), RECEIPT)).voided?.reason).toBe(
        '',
      );
    });

    it('shows a live receipt with its unallocated balance and ISO dates', async () => {
      const found = await service.findOne(as('BOSS'), RECEIPT);
      expect(found.unallocatedPaise).toBe(110000);
      expect(found.voided).toBeNull();
      expect(found.createdAt).toBe('2026-12-01T06:00:00.000Z');
      expect(found.receivedOn).toBe('2026-12-01');
    });
  });

  describe('create', () => {
    const dto = {
      clientId: CLIENT,
      amountPaise: 150000,
      receivedOn: '2026-12-06',
      method: 'BANK_TRANSFER',
    } as never;

    it('refuses a date in the future (India day) before any read', async () => {
      await expect(
        service.create(
          as('BOSS'),
          { ...(dto as object), receivedOn: '2026-12-07' } as never,
          NOW,
        ),
      ).rejects.toThrow(
        new BadRequestException("The date received can't be in the future."),
      );
      expect(prisma.client.findFirst).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('uses the India day for “today”: late UTC evening is already tomorrow', async () => {
      // 2026-12-06T20:00Z is 7 Dec 01:30 in India.
      const late = new Date('2026-12-06T20:00:00Z');
      await expect(
        service.create(
          as('BOSS'),
          { ...(dto as object), receivedOn: '2026-12-07' } as never,
          late,
        ),
      ).resolves.toBeDefined();
    });

    it('accepts today’s date', async () => {
      await expect(service.create(as('BOSS'), dto, NOW)).resolves.toMatchObject(
        { id: RECEIPT },
      );
    });

    it('is a 404 for a client outside the scope and writes nothing', async () => {
      prisma.client.findFirst.mockResolvedValue(null);
      await expect(service.create(as('MANAGER'), dto, NOW)).rejects.toThrow(
        new NotFoundException('This client was not found.'),
      );
      expect(prisma.client.findFirst.mock.calls[0][0].where).toEqual({
        AND: [{ id: CLIENT }, invoiceClientScope(as('MANAGER'))],
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.receipt.create).not.toHaveBeenCalled();
    });

    it('records the receipt with the caller as recorder and skips allocation without allocations', async () => {
      await service.create(
        as('ACCOUNTS'),
        { ...(dto as object), reference: 'UTR1', notes: 'Q3' } as never,
        NOW,
      );
      expect(prisma.receipt.create).toHaveBeenCalledWith({
        data: {
          clientId: CLIENT,
          amountPaise: 150000,
          receivedOn: toDbDate('2026-12-06'),
          method: 'BANK_TRANSFER',
          reference: 'UTR1',
          notes: 'Q3',
          recordedById: ME,
        },
        select: { id: true },
      });
      expect(allocateReceipt).not.toHaveBeenCalled();
      expect(incentives.raiseOnPayment).not.toHaveBeenCalled();
      expect(notifyReceiptPosted).toHaveBeenCalledWith(
        prisma,
        as('ACCOUNTS'),
        RECEIPT,
      );
    });

    it('treats an empty allocations list like none', async () => {
      await service.create(
        as('BOSS'),
        { ...(dto as object), allocations: [] } as never,
        NOW,
      );
      expect(allocateReceipt).not.toHaveBeenCalled();
      expect(incentives.raiseOnPayment).not.toHaveBeenCalled();
    });

    it('stores a missing reference and notes as null', async () => {
      await service.create(as('BOSS'), dto, NOW);
      const data = prisma.receipt.create.mock.calls[0][0].data;
      expect(data.reference).toBeNull();
      expect(data.notes).toBeNull();
    });

    it('allocates in the same transaction, then raises incentives after it commits', async () => {
      const order: string[] = [];
      prisma.$transaction.mockImplementation(async (fn: never) => {
        const out = await (fn as (tx: unknown) => Promise<unknown>)(prisma);
        order.push('committed');
        return out;
      });
      vi.mocked(allocateReceipt).mockImplementation(async () => {
        order.push('allocate');
        return [];
      });
      incentives.raiseOnPayment.mockImplementation(async () => {
        order.push('raise');
      });
      await service.create(
        as('BOSS'),
        {
          ...(dto as object),
          allocations: [
            { invoiceId: 'I1', amountPaise: 50000, tdsPaise: null },
          ],
        } as never,
        NOW,
      );
      expect(allocateReceipt).toHaveBeenCalledWith(
        prisma,
        as('BOSS'),
        {
          id: RECEIPT,
          clientId: CLIENT,
          receivedOn: '2026-12-06',
          method: 'BANK_TRANSFER',
          reference: null,
          notes: null,
        },
        [{ invoiceId: 'I1', amountPaise: 50000, tdsPaise: 0 }],
      );
      expect(incentives.raiseOnPayment).toHaveBeenCalledTimes(1);
      expect(incentives.raiseOnPayment).toHaveBeenCalledWith(
        AGENCY,
        ['I1'],
        NOW,
      );
      expect(order).toEqual(['allocate', 'committed', 'raise']);
    });

    it('keeps a given TDS amount when allocating', async () => {
      await service.create(
        as('BOSS'),
        {
          ...(dto as object),
          allocations: [{ invoiceId: 'I1', amountPaise: 50000, tdsPaise: 500 }],
        } as never,
        NOW,
      );
      expect(vi.mocked(allocateReceipt).mock.calls[0][3]).toEqual([
        { invoiceId: 'I1', amountPaise: 50000, tdsPaise: 500 },
      ]);
    });

    it('rolls back when the allocation is refused: no incentives, error unchanged', async () => {
      const refusal = new BadRequestException('too much');
      vi.mocked(allocateReceipt).mockRejectedValue(refusal);
      await expect(
        service.create(
          as('BOSS'),
          {
            ...(dto as object),
            allocations: [{ invoiceId: 'I1', amountPaise: 1, tdsPaise: 0 }],
          } as never,
          NOW,
        ),
      ).rejects.toBe(refusal);
      expect(incentives.raiseOnPayment).not.toHaveBeenCalled();
      expect(notifyReceiptPosted).not.toHaveBeenCalled();
      expect(prisma.receipt.findFirst).not.toHaveBeenCalled();
    });
  });

  describe('allocate', () => {
    const head = {
      id: RECEIPT,
      clientId: CLIENT,
      receivedOn: toDbDate('2026-12-01'),
      method: 'CASH',
      reference: 'R',
      notes: null,
    };
    const dto = {
      allocations: [
        { invoiceId: 'I1', amountPaise: 1000 },
        { invoiceId: 'I2', amountPaise: 500, tdsPaise: 50 },
      ],
    } as never;

    it('reads the receipt in scope, allocates it and raises incentives without a clock', async () => {
      prisma.receipt.findFirst.mockResolvedValueOnce(head);
      await service.allocate(as('ACCOUNTS'), RECEIPT, dto);
      expect(prisma.receipt.findFirst.mock.calls[0][0].where).toEqual({
        AND: [{ id: RECEIPT }, receiptScope(as('ACCOUNTS'))],
      });
      expect(allocateReceipt).toHaveBeenCalledWith(
        prisma,
        as('ACCOUNTS'),
        { ...head, receivedOn: '2026-12-01' },
        [
          { invoiceId: 'I1', amountPaise: 1000, tdsPaise: 0 },
          { invoiceId: 'I2', amountPaise: 500, tdsPaise: 50 },
        ],
      );
      expect(incentives.raiseOnPayment).toHaveBeenCalledWith(AGENCY, [
        'I1',
        'I2',
      ]);
    });

    it('is a 404 outside the scope and allocates nothing', async () => {
      prisma.receipt.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.allocate(as('MANAGER'), RECEIPT, dto),
      ).rejects.toThrow(new NotFoundException('This receipt was not found.'));
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(allocateReceipt).not.toHaveBeenCalled();
      expect(incentives.raiseOnPayment).not.toHaveBeenCalled();
    });

    it('raises no incentives when the allocation is refused', async () => {
      prisma.receipt.findFirst.mockResolvedValueOnce(head);
      const refusal = new ConflictException('voided');
      vi.mocked(allocateReceipt).mockRejectedValue(refusal);
      await expect(service.allocate(as('BOSS'), RECEIPT, dto)).rejects.toBe(
        refusal,
      );
      expect(incentives.raiseOnPayment).not.toHaveBeenCalled();
    });
  });

  describe('void', () => {
    const locked = (extra: Record<string, unknown> = {}) => ({
      code: 7,
      amountPaise: 150000,
      allocatedPaise: 0,
      archivedAt: null,
      ...extra,
    });

    it('sets who, when and why on a receipt with no live allocation', async () => {
      prisma.receipt.findFirst.mockResolvedValueOnce({ id: RECEIPT });
      vi.mocked(lockReceipt).mockResolvedValue(locked());
      await service.void(as('BOSS'), RECEIPT, 'Entered twice');
      expect(prisma.receipt.findFirst.mock.calls[0][0].where).toEqual({
        AND: [{ id: RECEIPT }, receiptScope(as('BOSS'))],
      });
      expect(lockReceipt).toHaveBeenCalledWith(prisma, RECEIPT);
      const call = prisma.receipt.update.mock.calls[0][0];
      expect(call.where).toEqual({ id: RECEIPT });
      expect(call.data).toEqual({
        archivedAt: expect.any(Date),
        voidReason: 'Entered twice',
        voidedById: ME,
      });
    });

    it('is a 404 outside the scope and locks nothing', async () => {
      prisma.receipt.findFirst.mockResolvedValueOnce(null);
      await expect(service.void(as('MANAGER'), RECEIPT, 'x')).rejects.toThrow(
        new NotFoundException('This receipt was not found.'),
      );
      expect(lockReceipt).not.toHaveBeenCalled();
      expect(prisma.receipt.update).not.toHaveBeenCalled();
    });

    it('is a 404 when the receipt vanished between the scope read and the lock', async () => {
      prisma.receipt.findFirst.mockResolvedValueOnce({ id: RECEIPT });
      vi.mocked(lockReceipt).mockResolvedValue(null);
      await expect(service.void(as('BOSS'), RECEIPT, 'x')).rejects.toThrow(
        new NotFoundException('This receipt was not found.'),
      );
      expect(prisma.receipt.update).not.toHaveBeenCalled();
    });

    it('is a 409 naming the code when it is already voided', async () => {
      prisma.receipt.findFirst.mockResolvedValueOnce({ id: RECEIPT });
      vi.mocked(lockReceipt).mockResolvedValue(
        locked({ archivedAt: new Date() }),
      );
      await expect(service.void(as('BOSS'), RECEIPT, 'x')).rejects.toThrow(
        new ConflictException('RCT-0007 is already voided.'),
      );
      expect(prisma.receipt.update).not.toHaveBeenCalled();
    });

    it('is a 409 while one paisa is still allocated', async () => {
      prisma.receipt.findFirst.mockResolvedValueOnce({ id: RECEIPT });
      vi.mocked(lockReceipt).mockResolvedValue(locked({ allocatedPaise: 1 }));
      await expect(service.void(as('BOSS'), RECEIPT, 'x')).rejects.toThrow(
        new ConflictException(
          'RCT-0007 is still allocated to invoices. Reverse those payments first.',
        ),
      );
      expect(prisma.receipt.update).not.toHaveBeenCalled();
    });
  });
});
