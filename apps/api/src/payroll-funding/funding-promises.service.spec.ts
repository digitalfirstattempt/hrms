import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { Role } from '@fa/shared';
import { CLIENT_NOT_FOUND } from '../clients/lock-client.js';
import { invoiceClientScope } from '../common/data-scope.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  FundingPromisesService,
  MAX_LIVE_PROMISES,
} from './funding-promises.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const CLIENT = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const PROMISE = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const as = (role: Role) => ({
  id: ME,
  role,
  reportsToId: null,
  agencyId: AGENCY,
});
// 20:00 UTC on 5 Dec is already 6 Dec in India.
const NOW = new Date('2026-12-05T20:00:00Z');

const row = (over: Record<string, unknown> = {}) => ({
  id: PROMISE,
  clientId: CLIENT,
  month: new Date('2026-12-01T00:00:00.000Z'),
  amountPaise: 2_500_000,
  expectedOn: new Date('2026-12-10T00:00:00.000Z'),
  note: 'Wire on Friday',
  createdAt: new Date('2026-12-01T10:00:00Z'),
  archivedAt: null as Date | null,
  createdBy: { name: 'Deepa' },
  ...over,
});

describe('FundingPromisesService', () => {
  type Fn = ReturnType<typeof vi.fn>;
  let order: string[];
  let prisma: {
    client: { findFirst: Fn };
    clientFundingPromise: Record<
      | 'findMany'
      | 'count'
      | 'create'
      | 'findFirst'
      | 'updateMany'
      | 'findUniqueOrThrow',
      Fn
    >;
    $queryRaw: Fn;
    $transaction: Fn;
  };
  let service: FundingPromisesService;

  beforeEach(() => {
    order = [];
    prisma = {
      client: { findFirst: vi.fn().mockResolvedValue({ id: CLIENT }) },
      clientFundingPromise: {
        findMany: vi.fn().mockResolvedValue([row()]),
        count: vi.fn(() => {
          order.push('count');
          return Promise.resolve(0);
        }),
        create: vi.fn().mockResolvedValue(row()),
        findFirst: vi.fn().mockResolvedValue({ id: PROMISE }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: vi
          .fn()
          .mockResolvedValue(
            row({ archivedAt: new Date('2026-12-02T09:00:00Z') }),
          ),
      },
      $queryRaw: vi.fn(() => {
        order.push('lock');
        return Promise.resolve([{ id: CLIENT }]);
      }),
      $transaction: vi.fn((arg: unknown) =>
        typeof arg === 'function'
          ? (arg as (tx: unknown) => unknown)(prisma)
          : Promise.all(arg as Promise<unknown>[]),
      ),
    };
    service = new FundingPromisesService(prisma as unknown as PrismaService);
  });

  const dto = (over: Record<string, unknown> = {}) => ({
    clientId: CLIENT,
    month: '2026-12',
    amountPaise: 2_500_000,
    expectedOn: '2026-12-10',
    ...over,
  });

  describe('list', () => {
    it('filters one month under the client scope, in a read transaction, paged', async () => {
      const caller = as('MANAGER');
      const page = await service.list(caller, {
        month: '2026-12',
        page: 2,
        pageSize: 20,
      });
      const where = {
        AND: [
          { client: invoiceClientScope(caller) },
          { month: new Date('2026-12-01T00:00:00.000Z') },
          {},
        ],
      };
      expect(prisma.clientFundingPromise.findMany).toHaveBeenCalledWith({
        where,
        select: expect.any(Object),
        orderBy: [{ expectedOn: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        skip: 20,
        take: 20,
      });
      expect(prisma.clientFundingPromise.count).toHaveBeenCalledWith({ where });
      expect(prisma.$transaction).toHaveBeenCalledWith(
        expect.any(Array),
        READ_TRANSACTION,
      );
      expect(page).toMatchObject({ total: 0, page: 2, pageSize: 20 });
      expect(page.items[0]).toEqual({
        id: PROMISE,
        clientId: CLIENT,
        month: '2026-12',
        amountPaise: 2_500_000,
        expectedOn: '2026-12-10',
        note: 'Wire on Friday',
        createdByName: 'Deepa',
        createdAt: '2026-12-01T10:00:00.000Z',
        archivedAt: null,
      });
    });

    it('adds the client term only when one is given', async () => {
      await service.list(as('BOSS'), {
        month: '2026-12',
        clientId: CLIENT,
        page: 1,
        pageSize: 20,
      });
      expect(
        prisma.clientFundingPromise.findMany.mock.calls[0][0].where.AND[2],
      ).toEqual({ clientId: CLIENT });
    });

    it.each<Role>(['TL', 'RECRUITER'])(
      'carries a scope that matches nothing for %s',
      async (role) => {
        prisma.clientFundingPromise.findMany.mockResolvedValue([]);
        const page = await service.list(as(role), {
          month: '2026-12',
          page: 1,
          pageSize: 20,
        });
        expect(
          prisma.clientFundingPromise.findMany.mock.calls[0][0].where.AND[0],
        ).toEqual({ client: invoiceClientScope(as(role)) });
        expect(invoiceClientScope(as(role))).toEqual({ id: { in: [] } });
        expect(page.items).toEqual([]);
      },
    );

    it('keeps a cancelled promise in the list, with its cancel time', async () => {
      prisma.clientFundingPromise.findMany.mockResolvedValue([
        row({ archivedAt: new Date('2026-12-02T09:00:00Z') }),
      ]);
      const page = await service.list(as('ACCOUNTS'), {
        month: '2026-12',
        page: 1,
        pageSize: 20,
      });
      const where = JSON.stringify(
        prisma.clientFundingPromise.findMany.mock.calls[0][0].where,
      );
      expect(where).not.toContain('archivedAt');
      expect(page.items[0].archivedAt).toBe('2026-12-02T09:00:00.000Z');
    });
  });

  describe('create', () => {
    it('refuses a promised day before today in India, and accepts today', async () => {
      await expect(
        service.create(as('BOSS'), dto({ expectedOn: '2026-12-05' }), NOW),
      ).rejects.toThrow(
        new BadRequestException('The promised day cannot be in the past.'),
      );
      expect(prisma.client.findFirst).not.toHaveBeenCalled();
      await service.create(as('BOSS'), dto({ expectedOn: '2026-12-06' }), NOW);
      expect(prisma.clientFundingPromise.create).toHaveBeenCalledTimes(1);
    });

    it('is 404 when the client is outside the scope or archived, with no transaction', async () => {
      prisma.client.findFirst.mockResolvedValue(null);
      const caller = as('MANAGER');
      await expect(service.create(caller, dto(), NOW)).rejects.toThrow(
        new NotFoundException(CLIENT_NOT_FOUND),
      );
      expect(prisma.client.findFirst).toHaveBeenCalledWith({
        where: {
          AND: [
            { id: CLIENT },
            invoiceClientScope(caller),
            { archivedAt: null },
          ],
        },
        select: { id: true },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('is 404 when the client is archived between the lookup and the lock', async () => {
      prisma.$queryRaw.mockResolvedValue([]);
      await expect(service.create(as('BOSS'), dto(), NOW)).rejects.toThrow(
        new NotFoundException(CLIENT_NOT_FOUND),
      );
      expect(prisma.clientFundingPromise.create).not.toHaveBeenCalled();
    });

    it('stores the month as its first day, the amount in paise and the caller as creator', async () => {
      await service.create(as('ACCOUNTS'), dto({ month: '2026-12' }), NOW);
      expect(prisma.clientFundingPromise.create).toHaveBeenCalledWith({
        data: {
          clientId: CLIENT,
          month: new Date('2026-12-01T00:00:00.000Z'),
          amountPaise: 2_500_000,
          expectedOn: new Date('2026-12-10T00:00:00.000Z'),
          note: null,
          createdById: ME,
        },
        select: expect.any(Object),
      });
    });

    it('keeps the note when one is given', async () => {
      await service.create(as('BOSS'), dto({ note: 'Cheque' }), NOW);
      expect(
        prisma.clientFundingPromise.create.mock.calls[0][0].data.note,
      ).toBe('Cheque');
    });

    it('locks the client row before it counts the live promises of the month', async () => {
      await service.create(as('BOSS'), dto(), NOW);
      expect(order).toEqual(['lock', 'count']);
      expect(prisma.clientFundingPromise.count).toHaveBeenCalledWith({
        where: {
          clientId: CLIENT,
          month: new Date('2026-12-01T00:00:00.000Z'),
          archivedAt: null,
        },
      });
    });

    it('accepts the last promise below the limit and refuses the one past it', async () => {
      prisma.clientFundingPromise.count.mockResolvedValue(
        MAX_LIVE_PROMISES - 1,
      );
      await service.create(as('BOSS'), dto(), NOW);
      expect(prisma.clientFundingPromise.create).toHaveBeenCalledTimes(1);
      prisma.clientFundingPromise.count.mockResolvedValue(MAX_LIVE_PROMISES);
      await expect(service.create(as('BOSS'), dto(), NOW)).rejects.toThrow(
        new ConflictException(
          'A client can have at most 20 promises for one month. Cancel one first.',
        ),
      );
      expect(prisma.clientFundingPromise.create).toHaveBeenCalledTimes(1);
    });
  });

  describe('cancel', () => {
    it('is 404 when the promise is missing, already cancelled or out of scope', async () => {
      prisma.clientFundingPromise.findFirst.mockResolvedValue(null);
      const caller = as('MANAGER');
      await expect(service.cancel(caller, PROMISE)).rejects.toThrow(
        new NotFoundException('This promise was not found.'),
      );
      expect(prisma.clientFundingPromise.findFirst).toHaveBeenCalledWith({
        where: {
          AND: [
            { id: PROMISE },
            { archivedAt: null },
            { client: invoiceClientScope(caller) },
          ],
        },
        select: { id: true },
      });
      expect(prisma.clientFundingPromise.updateMany).not.toHaveBeenCalled();
    });

    it('stamps archivedAt and who cancelled, then returns the re-read row', async () => {
      const result = await service.cancel(as('ACCOUNTS'), PROMISE);
      expect(prisma.clientFundingPromise.updateMany).toHaveBeenCalledWith({
        where: { id: PROMISE, archivedAt: null },
        data: { archivedAt: expect.any(Date), archivedById: ME },
      });
      expect(
        prisma.clientFundingPromise.findUniqueOrThrow,
      ).toHaveBeenCalledWith({
        where: { id: PROMISE },
        select: expect.any(Object),
      });
      expect(result.archivedAt).toBe('2026-12-02T09:00:00.000Z');
    });

    it('is 409 when it was cancelled in between, with no re-read', async () => {
      prisma.clientFundingPromise.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.cancel(as('BOSS'), PROMISE)).rejects.toThrow(
        new ConflictException('This promise was already cancelled.'),
      );
      expect(
        prisma.clientFundingPromise.findUniqueOrThrow,
      ).not.toHaveBeenCalled();
    });
  });
});
