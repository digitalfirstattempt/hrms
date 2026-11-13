import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ClientBillingMinimumService } from './client-billing-minimum.service.js';
import { ClientMinimumRequestsService } from './client-minimum-requests.service.js';
import type { RequestMinimumExceptionDto } from './dto/minimum-request.dto.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const BOSS = {
  id: id(1),
  role: 'BOSS' as const,
  reportsToId: null,
  agencyId: id(900),
};
const MANAGER = {
  id: id(2),
  role: 'MANAGER' as const,
  reportsToId: id(1),
  agencyId: id(900),
};
const CLIENT = id(10);
const REQUEST = id(80);
const PAGE = { page: 1, pageSize: 10 } as never;

const requestRow = (over: Record<string, unknown> = {}) => ({
  id: REQUEST,
  month: new Date('2026-12-01T00:00:00Z'),
  kind: 'WAIVED',
  minMonthlyPaise: null,
  minHeadcount: null,
  reason: 'Slow month',
  status: 'PENDING',
  createdAt: new Date('2026-11-01T00:00:00Z'),
  decidedAt: null as Date | null,
  decisionNote: null,
  requestedBy: { id: id(2), name: 'Deepa' },
  decidedBy: null,
  ...over,
});

const dto = {
  month: '2026-12',
  kind: 'WAIVED',
  reason: 'Slow month',
} as RequestMinimumExceptionDto;

describe('ClientMinimumRequestsService', () => {
  let req: Record<string, ReturnType<typeof vi.fn>>;
  let exception: { findFirst: ReturnType<typeof vi.fn> };
  let change: { create: ReturnType<typeof vi.fn> };
  let minimum: Record<string, ReturnType<typeof vi.fn>>;
  let service: ClientMinimumRequestsService;

  beforeEach(() => {
    req = {
      findMany: vi.fn().mockResolvedValue([requestRow()]),
      count: vi.fn().mockResolvedValue(1),
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ id: REQUEST }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: vi.fn().mockResolvedValue(requestRow()),
    };
    exception = { findFirst: vi.fn().mockResolvedValue(null) };
    change = { create: vi.fn().mockResolvedValue({}) };
    minimum = {
      visible: vi.fn().mockResolvedValue(undefined),
      assertInScope: vi.fn().mockResolvedValue(undefined),
      assertModelAndMonthOpenIn: vi.fn().mockResolvedValue(undefined),
      checkExceptionShape: vi
        .fn()
        .mockReturnValue({ minMonthlyPaise: null, minHeadcount: null }),
      createExceptionIn: vi.fn().mockResolvedValue(id(90)),
    };
    const tx = {
      clientBillingMinimumRequest: req,
      clientBillingMinimumException: exception,
      clientBillingMinimumChange: change,
      $queryRaw: vi.fn().mockResolvedValue([{ id: CLIENT }]),
    };
    const prisma = {
      ...tx,
      $transaction: vi.fn((arg: unknown) =>
        typeof arg === 'function'
          ? arg(tx)
          : Promise.all(arg as Promise<unknown>[]),
      ),
    };
    service = new ClientMinimumRequestsService(
      prisma as unknown as PrismaService,
      minimum as unknown as ClientBillingMinimumService,
    );
  });

  describe('list', () => {
    it('checks scope, filters by status and formats rows', async () => {
      const page = await service.list(MANAGER, CLIENT, {
        page: 1,
        pageSize: 10,
        status: 'PENDING',
      } as never);
      expect(req.count).toHaveBeenCalledWith({
        where: { clientId: CLIENT, status: 'PENDING' },
      });
      expect(page.items[0]).toMatchObject({
        month: '2026-12-01',
        createdAt: '2026-11-01T00:00:00.000Z',
        decidedAt: null,
      });
    });

    it('lists every status by default and shows a decision time', async () => {
      req.findMany.mockResolvedValue([
        requestRow({ decidedAt: new Date('2026-11-05T00:00:00Z') }),
      ]);
      const page = await service.list(MANAGER, CLIENT, PAGE);
      expect(req.count).toHaveBeenCalledWith({ where: { clientId: CLIENT } });
      expect(page.items[0]?.decidedAt).toBe('2026-11-05T00:00:00.000Z');
    });

    it('is a 404 outside scope', async () => {
      minimum.visible.mockRejectedValue(new NotFoundException());
      await expect(service.list(MANAGER, CLIENT, PAGE)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('request', () => {
    it('refuses a month that already has an exception', async () => {
      exception.findFirst.mockResolvedValue({ id: id(91) });
      await expect(service.request(MANAGER, CLIENT, dto)).rejects.toThrow(
        /already has an exception/,
      );
    });

    it('refuses a second waiting request', async () => {
      req.findFirst.mockResolvedValue({ id: id(81) });
      await expect(service.request(MANAGER, CLIENT, dto)).rejects.toThrow(
        /already has a request waiting/,
      );
    });

    it('turns a unique race into the same message', async () => {
      req.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('dup', {
          code: 'P2002',
          clientVersion: 'x',
        }),
      );
      await expect(service.request(MANAGER, CLIENT, dto)).rejects.toThrow(
        /already has a request waiting/,
      );
    });

    it('rethrows other failures', async () => {
      req.create.mockRejectedValue(new Error('boom'));
      await expect(service.request(MANAGER, CLIENT, dto)).rejects.toThrow(
        'boom',
      );
    });

    it('records the request and its change row for a waiver and for new figures', async () => {
      await service.request(MANAGER, CLIENT, dto);
      await service.request(MANAGER, CLIENT, {
        ...dto,
        kind: 'OVERRIDE',
      } as RequestMinimumExceptionDto);
      const notes = change.create.mock.calls.map(
        (c) => (c[0] as { data: { note: string } }).data.note,
      );
      expect(notes).toEqual([
        'Waive: Slow month',
        'Different figures: Slow month',
      ]);
    });

    it('stops at the shape check before locking anything', async () => {
      minimum.checkExceptionShape.mockImplementation(() => {
        throw new ConflictException('bad shape');
      });
      await expect(service.request(MANAGER, CLIENT, dto)).rejects.toThrow(
        'bad shape',
      );
      expect(minimum.assertInScope).not.toHaveBeenCalled();
    });
  });

  describe('approve', () => {
    const found = (over: Record<string, unknown> = {}) => ({
      status: 'PENDING',
      month: new Date('2026-12-01T00:00:00Z'),
      kind: 'WAIVED',
      minMonthlyPaise: null,
      minHeadcount: null,
      reason: 'Slow month',
      requestedBy: { id: id(2), name: 'Deepa' },
      ...over,
    });

    it('is a 404 for an unknown request', async () => {
      await expect(
        service.approve(BOSS, CLIENT, REQUEST, null),
      ).rejects.toThrow(/request was not found/);
    });

    it('refuses a request already decided', async () => {
      req.findFirst.mockResolvedValue(found({ status: 'APPROVED' }));
      await expect(
        service.approve(BOSS, CLIENT, REQUEST, null),
      ).rejects.toThrow(/already decided or withdrawn/);
    });

    it('creates the exception and notes who asked, with the Owner note', async () => {
      req.findFirst.mockResolvedValue(found());
      await service.approve(BOSS, CLIENT, REQUEST, 'Fine');
      const call = minimum.createExceptionIn.mock.calls[0] as unknown[];
      expect(call[3]).toMatchObject({ month: '2026-12', kind: 'WAIVED' });
      expect(call[4]).toBe('requested by Deepa; Fine');
      const upd = req.updateMany.mock.calls[0]?.[0] as {
        data: { exceptionId: string; status: string };
      };
      expect(upd.data).toMatchObject({
        status: 'APPROVED',
        exceptionId: id(90),
      });
    });

    it('leaves the note out when there is none', async () => {
      req.findFirst.mockResolvedValue(found());
      await service.approve(BOSS, CLIENT, REQUEST, null);
      expect((minimum.createExceptionIn.mock.calls[0] as unknown[])[4]).toBe(
        'requested by Deepa',
      );
    });

    it('is a conflict when it was decided under us', async () => {
      req.findFirst.mockResolvedValue(found());
      req.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        service.approve(BOSS, CLIENT, REQUEST, null),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('reject and withdraw', () => {
    const open = (over: Record<string, unknown> = {}) =>
      req.findFirst.mockResolvedValue({
        status: 'PENDING',
        month: new Date('2026-12-01T00:00:00Z'),
        kind: 'WAIVED',
        minMonthlyPaise: null,
        minHeadcount: null,
        requestedById: id(2),
        ...over,
      });

    it('is a 404 for an unknown request', async () => {
      await expect(
        service.reject(BOSS, CLIENT, REQUEST, 'No'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('rejects with the reason and the deciding person', async () => {
      open();
      await service.reject(BOSS, CLIENT, REQUEST, 'Too generous');
      const upd = req.updateMany.mock.calls[0]?.[0] as {
        data: { decisionNote: string; decidedById: string };
      };
      expect(upd.data).toMatchObject({
        decisionNote: 'Too generous',
        decidedById: BOSS.id,
      });
      const log = change.create.mock.calls[0]?.[0] as {
        data: { action: string };
      };
      expect(log.data.action).toBe('REQUEST_REJECTED');
    });

    it('lets only the requester withdraw', async () => {
      open();
      await expect(
        service.withdraw(BOSS, CLIENT, REQUEST),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('withdraws without a decision record', async () => {
      open();
      await service.withdraw(MANAGER, CLIENT, REQUEST);
      const upd = req.updateMany.mock.calls[0]?.[0] as {
        data: Record<string, unknown>;
      };
      expect(upd.data).toEqual({ status: 'WITHDRAWN' });
      const log = change.create.mock.calls[0]?.[0] as {
        data: { action: string; note: null };
      };
      expect(log.data).toMatchObject({
        action: 'REQUEST_WITHDRAWN',
        note: null,
      });
    });

    it('is a conflict when the request is no longer pending', async () => {
      open();
      req.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.reject(BOSS, CLIENT, REQUEST, 'No')).rejects.toThrow(
        /already decided or withdrawn/,
      );
    });
  });
});
