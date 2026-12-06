import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { Role } from '@fa/shared';
import { describe, expect, it, vi } from 'vitest';
import { BOOTSTRAP_AGENCY_ID } from '../common/agency.js';
import { toDbDate } from '../common/date-only.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ClientBillingMinimumService } from './client-billing-minimum.service.js';
import { ClientMinimumRequestsService } from './client-minimum-requests.service.js';
import type { RequestMinimumExceptionDto } from './dto/minimum-request.dto.js';
import type { ListMinimumRequestsQuery } from './dto/minimum-request.query.js';

const CLIENT = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const REQUEST = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const OWNER_ID = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const MANAGER_ID = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const as = (role: Role, id = OWNER_ID) => ({
  id,
  role,
  reportsToId: null,
  agencyId: BOOTSTRAP_AGENCY_ID,
});

const READ_ROW = {
  id: REQUEST,
  month: toDbDate('2026-12-01'),
  kind: 'WAIVED' as const,
  minMonthlyPaise: null,
  minHeadcount: null,
  reason: 'Client asked',
  status: 'PENDING' as const,
  createdAt: new Date('2026-12-06T04:30:00Z'),
  decidedAt: null,
  decisionNote: null,
  requestedBy: { id: MANAGER_ID, name: 'Deepa' },
  decidedBy: null,
};

function setup(
  figures = { minMonthlyPaise: null, minHeadcount: null } as {
    minMonthlyPaise: number | null;
    minHeadcount: number | null;
  },
) {
  const db = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: CLIENT }]),
    $transaction: vi.fn(),
    clientBillingMinimumException: {
      findFirst: vi.fn().mockResolvedValue(null),
    },
    clientBillingMinimumRequest: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      findFirst: vi.fn().mockResolvedValue(null),
      findUniqueOrThrow: vi.fn().mockResolvedValue(READ_ROW),
      create: vi.fn().mockResolvedValue({ id: REQUEST }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    clientBillingMinimumChange: { create: vi.fn().mockResolvedValue({}) },
  };
  db.$transaction.mockImplementation((arg: unknown) =>
    Array.isArray(arg)
      ? Promise.all(arg)
      : (arg as (tx: unknown) => unknown)(db),
  );
  const minimum = {
    visible: vi.fn().mockResolvedValue(undefined),
    assertInScope: vi.fn().mockResolvedValue(undefined),
    checkExceptionShape: vi.fn().mockReturnValue(figures),
    assertModelAndMonthOpenIn: vi.fn().mockResolvedValue(undefined),
    createExceptionIn: vi.fn().mockResolvedValue('exc-1'),
  };
  const service = new ClientMinimumRequestsService(
    db as unknown as PrismaService,
    minimum as unknown as ClientBillingMinimumService,
  );
  return { db, minimum, service };
}

const query = (over: Partial<ListMinimumRequestsQuery> = {}) =>
  ({ page: 1, pageSize: 20, ...over }) as ListMinimumRequestsQuery;

describe('ClientMinimumRequestsService.list', () => {
  it('answers 404 for a client the caller cannot see and queries no request', async () => {
    const { db, minimum, service } = setup();
    minimum.visible.mockRejectedValue(new NotFoundException('nope'));
    const caller = as('MANAGER');
    await expect(service.list(caller, CLIENT, query())).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(minimum.visible).toHaveBeenCalledWith(caller, CLIENT);
    expect(db.clientBillingMinimumRequest.findMany).not.toHaveBeenCalled();
    expect(db.clientBillingMinimumRequest.count).not.toHaveBeenCalled();
  });

  it('filters by client, and by status only when one is given', async () => {
    const { db, service } = setup();
    await service.list(as('BOSS'), CLIENT, query({ status: 'PENDING' }));
    expect(db.clientBillingMinimumRequest.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { clientId: CLIENT, status: 'PENDING' },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
    );
    expect(db.clientBillingMinimumRequest.count).toHaveBeenLastCalledWith({
      where: { clientId: CLIENT, status: 'PENDING' },
    });
    await service.list(as('BOSS'), CLIENT, query());
    expect(db.clientBillingMinimumRequest.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { clientId: CLIENT } }),
    );
  });

  it('maps rows to days and ISO times, and keeps the total past the end', async () => {
    const { db, service } = setup();
    db.clientBillingMinimumRequest.findMany.mockResolvedValue([
      { ...READ_ROW, decidedAt: new Date('2026-12-07T00:00:00Z') },
    ]);
    db.clientBillingMinimumRequest.count.mockResolvedValue(21);
    const page = await service.list(as('BOSS'), CLIENT, query({ page: 2 }));
    expect(db.clientBillingMinimumRequest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 20, take: 20 }),
    );
    expect(page.items[0]).toMatchObject({
      month: '2026-12-01',
      createdAt: '2026-12-06T04:30:00.000Z',
      decidedAt: '2026-12-07T00:00:00.000Z',
    });
    expect(page).toMatchObject({ total: 21, page: 2, pageSize: 20 });
    db.clientBillingMinimumRequest.findMany.mockResolvedValue([]);
    db.clientBillingMinimumRequest.count.mockResolvedValue(2);
    expect(await service.list(as('BOSS'), CLIENT, query({ page: 4 }))).toEqual({
      items: [],
      total: 2,
      page: 4,
      pageSize: 20,
    });
  });
});

const requestDto = (over: Partial<RequestMinimumExceptionDto> = {}) =>
  ({
    month: '2026-12',
    kind: 'WAIVED',
    reason: 'Client asked',
    ...over,
  }) as RequestMinimumExceptionDto;

describe('ClientMinimumRequestsService.request', () => {
  it('writes a waive request on the first of the month with a submitted audit row', async () => {
    const { db, minimum, service } = setup();
    const caller = as('MANAGER', MANAGER_ID);
    const dto = requestDto();
    const out = await service.request(caller, CLIENT, dto);
    expect(minimum.checkExceptionShape).toHaveBeenCalledWith(dto);
    expect(minimum.assertInScope).toHaveBeenCalledWith(caller, CLIENT, db);
    expect(minimum.assertModelAndMonthOpenIn).toHaveBeenCalledWith(
      db,
      CLIENT,
      '2026-12',
      { minMonthlyPaise: null, minHeadcount: null },
    );
    expect(db.clientBillingMinimumRequest.create).toHaveBeenCalledWith({
      data: {
        clientId: CLIENT,
        month: toDbDate('2026-12-01'),
        kind: 'WAIVED',
        minMonthlyPaise: null,
        minHeadcount: null,
        reason: 'Client asked',
        requestedById: MANAGER_ID,
      },
      select: { id: true },
    });
    expect(db.clientBillingMinimumChange.create).toHaveBeenCalledWith({
      data: {
        clientId: CLIENT,
        action: 'REQUEST_SUBMITTED',
        month: toDbDate('2026-12-01'),
        toMinMonthlyPaise: null,
        toMinHeadcount: null,
        note: 'Waive: Client asked',
        changedById: MANAGER_ID,
      },
    });
    expect(out).toMatchObject({
      id: REQUEST,
      month: '2026-12-01',
      decidedAt: null,
    });
  });

  it('stores the figures in paise and notes "Different figures" for an override', async () => {
    const { db, service } = setup({
      minMonthlyPaise: 5000000,
      minHeadcount: null,
    });
    await service.request(
      as('MANAGER', MANAGER_ID),
      CLIENT,
      requestDto({
        kind: 'OVERRIDE',
        minMonthlyPaise: 5000000,
        reason: 'Slow month',
      }),
    );
    expect(db.clientBillingMinimumRequest.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        kind: 'OVERRIDE',
        minMonthlyPaise: 5000000,
        minHeadcount: null,
      }),
      select: { id: true },
    });
    expect(db.clientBillingMinimumChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        toMinMonthlyPaise: 5000000,
        note: 'Different figures: Slow month',
      }),
    });
  });

  it('checks the figures before any transaction opens', async () => {
    const { db, minimum, service } = setup();
    minimum.checkExceptionShape.mockImplementation(() => {
      throw new ConflictException('bad figures');
    });
    await expect(
      service.request(as('MANAGER', MANAGER_ID), CLIENT, requestDto()),
    ).rejects.toThrow('bad figures');
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('refuses a month that already has a live exception, and writes nothing', async () => {
    const { db, service } = setup();
    db.clientBillingMinimumException.findFirst.mockResolvedValue({ id: 'e1' });
    await expect(
      service.request(as('MANAGER', MANAGER_ID), CLIENT, requestDto()),
    ).rejects.toThrow(
      new ConflictException(
        'December 2026 already has an exception. Cancel it first to ask for another.',
      ),
    );
    expect(db.clientBillingMinimumException.findFirst).toHaveBeenCalledWith({
      where: {
        clientId: CLIENT,
        month: toDbDate('2026-12-01'),
        cancelledAt: null,
      },
      select: { id: true },
    });
    expect(db.clientBillingMinimumRequest.create).not.toHaveBeenCalled();
    expect(db.clientBillingMinimumChange.create).not.toHaveBeenCalled();
  });

  it('refuses a month that already has a pending request', async () => {
    const { db, service } = setup();
    db.clientBillingMinimumRequest.findFirst.mockResolvedValue({ id: 'r0' });
    await expect(
      service.request(as('MANAGER', MANAGER_ID), CLIENT, requestDto()),
    ).rejects.toThrow(
      new ConflictException(
        'December 2026 already has a request waiting for the Owner.',
      ),
    );
    expect(db.clientBillingMinimumRequest.findFirst).toHaveBeenCalledWith({
      where: {
        clientId: CLIENT,
        month: toDbDate('2026-12-01'),
        status: 'PENDING',
      },
      select: { id: true },
    });
    expect(db.clientBillingMinimumRequest.create).not.toHaveBeenCalled();
  });

  it('answers a unique-constraint race with the pending-request 409 and rethrows other errors', async () => {
    const { db, service } = setup();
    db.clientBillingMinimumRequest.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    await expect(
      service.request(as('MANAGER', MANAGER_ID), CLIENT, requestDto()),
    ).rejects.toThrow(
      new ConflictException(
        'December 2026 already has a request waiting for the Owner.',
      ),
    );
    const boom = new Error('db down');
    db.clientBillingMinimumRequest.create.mockRejectedValueOnce(boom);
    await expect(
      service.request(as('MANAGER', MANAGER_ID), CLIENT, requestDto()),
    ).rejects.toBe(boom);
  });

  it('answers 404 out of scope after taking the lock and writes no row', async () => {
    const { db, minimum, service } = setup();
    minimum.assertInScope.mockRejectedValue(new NotFoundException('nope'));
    await expect(
      service.request(as('MANAGER', MANAGER_ID), CLIENT, requestDto()),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(db.$queryRaw).toHaveBeenCalledTimes(1);
    expect(minimum.assertModelAndMonthOpenIn).not.toHaveBeenCalled();
    expect(db.clientBillingMinimumRequest.create).not.toHaveBeenCalled();
    expect(db.clientBillingMinimumChange.create).not.toHaveBeenCalled();
  });
});

const pendingRow = (over: Record<string, unknown> = {}) => ({
  status: 'PENDING',
  month: toDbDate('2026-12-01'),
  kind: 'WAIVED',
  minMonthlyPaise: null,
  minHeadcount: null,
  reason: 'Client asked',
  requestedBy: { id: MANAGER_ID, name: 'Deepa' },
  ...over,
});

describe('ClientMinimumRequestsService.approve', () => {
  it('answers 404 for a request of another client', async () => {
    const { db, minimum, service } = setup();
    db.clientBillingMinimumRequest.findFirst.mockResolvedValue(null);
    await expect(
      service.approve(as('BOSS'), CLIENT, REQUEST, null),
    ).rejects.toThrow(new NotFoundException('This request was not found.'));
    expect(db.clientBillingMinimumRequest.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: REQUEST, clientId: CLIENT } }),
    );
    expect(minimum.createExceptionIn).not.toHaveBeenCalled();
  });

  it.each(['APPROVED', 'REJECTED', 'WITHDRAWN'])(
    'answers 409 for a request already %s',
    async (status) => {
      const { db, minimum, service } = setup();
      db.clientBillingMinimumRequest.findFirst.mockResolvedValue(
        pendingRow({ status }),
      );
      await expect(
        service.approve(as('BOSS'), CLIENT, REQUEST, null),
      ).rejects.toThrow(
        new ConflictException('This request was already decided or withdrawn.'),
      );
      expect(minimum.createExceptionIn).not.toHaveBeenCalled();
      expect(db.clientBillingMinimumRequest.updateMany).not.toHaveBeenCalled();
    },
  );

  it('makes the exception, then marks the request approved with the requester in the reason', async () => {
    const { db, minimum, service } = setup();
    db.clientBillingMinimumRequest.findFirst.mockResolvedValue(pendingRow());
    const caller = as('BOSS');
    await service.approve(caller, CLIENT, REQUEST, null);
    expect(minimum.assertInScope).toHaveBeenCalledWith(caller, CLIENT, db);
    expect(minimum.createExceptionIn).toHaveBeenCalledWith(
      db,
      caller,
      CLIENT,
      {
        month: '2026-12',
        kind: 'WAIVED',
        minMonthlyPaise: null,
        minHeadcount: null,
        reason: 'Client asked',
      },
      'requested by Deepa',
    );
    expect(db.clientBillingMinimumRequest.updateMany).toHaveBeenCalledWith({
      where: { id: REQUEST, clientId: CLIENT, status: 'PENDING' },
      data: {
        status: 'APPROVED',
        decidedById: OWNER_ID,
        decidedAt: expect.any(Date),
        decisionNote: null,
        exceptionId: 'exc-1',
      },
    });
  });

  it('adds the Owner note to the reason and stores it as the decision note', async () => {
    const { db, minimum, service } = setup();
    db.clientBillingMinimumRequest.findFirst.mockResolvedValue(pendingRow());
    await service.approve(as('BOSS'), CLIENT, REQUEST, 'ok');
    expect(minimum.createExceptionIn).toHaveBeenCalledWith(
      db,
      expect.anything(),
      CLIENT,
      expect.anything(),
      'requested by Deepa; ok',
    );
    expect(db.clientBillingMinimumRequest.updateMany).toHaveBeenCalledWith({
      where: expect.anything(),
      data: expect.objectContaining({ decisionNote: 'ok' }),
    });
  });

  it('keeps the request pending when the exception rules fail', async () => {
    const { db, minimum, service } = setup();
    db.clientBillingMinimumRequest.findFirst.mockResolvedValue(pendingRow());
    const invoiced = new ConflictException(
      'December 2026 is already invoiced.',
    );
    minimum.createExceptionIn.mockRejectedValue(invoiced);
    await expect(
      service.approve(as('BOSS'), CLIENT, REQUEST, null),
    ).rejects.toBe(invoiced);
    expect(db.clientBillingMinimumRequest.updateMany).not.toHaveBeenCalled();
  });

  it('answers 409 when a concurrent decision made the guarded update match nothing', async () => {
    const { db, service } = setup();
    db.clientBillingMinimumRequest.findFirst.mockResolvedValue(pendingRow());
    db.clientBillingMinimumRequest.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.approve(as('BOSS'), CLIENT, REQUEST, null),
    ).rejects.toThrow(
      new ConflictException('This request was already decided or withdrawn.'),
    );
  });
});

describe('ClientMinimumRequestsService.reject', () => {
  it('stores the reason as the decision note and writes a rejected audit row with the figures asked for', async () => {
    const { db, service } = setup();
    db.clientBillingMinimumRequest.findFirst.mockResolvedValue(
      pendingRow({ kind: 'OVERRIDE', minMonthlyPaise: 2500000 }),
    );
    await service.reject(as('BOSS'), CLIENT, REQUEST, 'Not in budget');
    expect(db.clientBillingMinimumRequest.updateMany).toHaveBeenCalledWith({
      where: { id: REQUEST, clientId: CLIENT, status: 'PENDING' },
      data: {
        status: 'REJECTED',
        decidedById: OWNER_ID,
        decidedAt: expect.any(Date),
        decisionNote: 'Not in budget',
      },
    });
    expect(db.clientBillingMinimumChange.create).toHaveBeenCalledWith({
      data: {
        clientId: CLIENT,
        action: 'REQUEST_REJECTED',
        month: toDbDate('2026-12-01'),
        toMinMonthlyPaise: 2500000,
        toMinHeadcount: null,
        note: 'Not in budget',
        changedById: OWNER_ID,
      },
    });
  });

  it('answers 404 for an unknown request and 409 for one already closed, with no audit row', async () => {
    const { db, service } = setup();
    db.clientBillingMinimumRequest.findFirst.mockResolvedValue(null);
    await expect(
      service.reject(as('BOSS'), CLIENT, REQUEST, 'No'),
    ).rejects.toThrow(new NotFoundException('This request was not found.'));
    db.clientBillingMinimumRequest.findFirst.mockResolvedValue(
      pendingRow({ requestedById: MANAGER_ID }),
    );
    db.clientBillingMinimumRequest.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.reject(as('BOSS'), CLIENT, REQUEST, 'No'),
    ).rejects.toThrow(
      new ConflictException('This request was already decided or withdrawn.'),
    );
    expect(db.clientBillingMinimumChange.create).not.toHaveBeenCalled();
  });

  it('answers 404 out of scope before reading the request', async () => {
    const { db, minimum, service } = setup();
    minimum.assertInScope.mockRejectedValue(new NotFoundException('nope'));
    await expect(
      service.reject(as('BOSS'), CLIENT, REQUEST, 'No'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(db.clientBillingMinimumRequest.findFirst).not.toHaveBeenCalled();
  });
});

describe('ClientMinimumRequestsService.withdraw', () => {
  it('lets only the requester withdraw: another person gets 403 and no update', async () => {
    const { db, service } = setup();
    db.clientBillingMinimumRequest.findFirst.mockResolvedValue(
      pendingRow({ requestedById: MANAGER_ID }),
    );
    await expect(
      service.withdraw(as('MANAGER', OWNER_ID), CLIENT, REQUEST),
    ).rejects.toThrow(
      new ForbiddenException('Only the person who asked can withdraw.'),
    );
    expect(db.clientBillingMinimumRequest.updateMany).not.toHaveBeenCalled();
    expect(db.clientBillingMinimumChange.create).not.toHaveBeenCalled();
  });

  it('withdraws for the requester without a decider, with a null-note audit row', async () => {
    const { db, service } = setup();
    db.clientBillingMinimumRequest.findFirst.mockResolvedValue(
      pendingRow({ requestedById: MANAGER_ID, minHeadcount: 4 }),
    );
    await service.withdraw(as('MANAGER', MANAGER_ID), CLIENT, REQUEST);
    expect(db.clientBillingMinimumRequest.updateMany).toHaveBeenCalledWith({
      where: { id: REQUEST, clientId: CLIENT, status: 'PENDING' },
      data: { status: 'WITHDRAWN' },
    });
    expect(db.clientBillingMinimumChange.create).toHaveBeenCalledWith({
      data: {
        clientId: CLIENT,
        action: 'REQUEST_WITHDRAWN',
        month: toDbDate('2026-12-01'),
        toMinMonthlyPaise: null,
        toMinHeadcount: 4,
        note: null,
        changedById: MANAGER_ID,
      },
    });
  });

  it('answers 404 for an unknown request and 409 once it was decided', async () => {
    const { db, service } = setup();
    db.clientBillingMinimumRequest.findFirst.mockResolvedValue(null);
    await expect(
      service.withdraw(as('MANAGER', MANAGER_ID), CLIENT, REQUEST),
    ).rejects.toThrow(new NotFoundException('This request was not found.'));
    db.clientBillingMinimumRequest.findFirst.mockResolvedValue(
      pendingRow({ status: 'APPROVED', requestedById: MANAGER_ID }),
    );
    db.clientBillingMinimumRequest.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.withdraw(as('MANAGER', MANAGER_ID), CLIENT, REQUEST),
    ).rejects.toThrow(
      new ConflictException('This request was already decided or withdrawn.'),
    );
    expect(db.clientBillingMinimumChange.create).not.toHaveBeenCalled();
  });
});
