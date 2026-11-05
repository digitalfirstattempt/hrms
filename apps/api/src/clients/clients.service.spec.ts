import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { MANAGEMENT_ROLES } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ClientContactsService } from './client-contacts.service.js';
import {
  ClientsService,
  managerIdFor,
  parseClientCode,
} from './clients.service.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const BOSS = { id: id(1), role: 'BOSS' as const, reportsToId: null };
const MANAGER = { id: id(2), role: 'MANAGER' as const, reportsToId: id(1) };

const row = {
  id: id(10),
  status: 'ACTIVE' as const,
  manager: { id: id(5), name: 'Deepa' },
  closingDate: null,
  contacts: [],
  archivedAt: null,
  createdAt: new Date('2026-10-09T00:00:00.000Z'),
};

describe('parseClientCode', () => {
  it.each([
    ['CLI-0001', 1],
    ['cli-12', 12],
    ['CLI 7', 7],
    ['0042', 42],
    ['42', 42],
  ])('%s is code %d', (q, code) => {
    expect(parseClientCode(q)).toBe(code);
  });

  it.each(['Deepa', 'CLI-', '12a', '1234567890'])('%s is no code', (q) => {
    expect(parseClientCode(q)).toBeNull();
  });
});

describe('managerIdFor', () => {
  it('the Owner names a manager on create, or runs the client themselves', () => {
    expect(managerIdFor(BOSS, id(5))).toBe(id(5));
    expect(managerIdFor(BOSS, undefined)).toBe(BOSS.id);
  });

  it('the Owner keeps or changes the manager on update', () => {
    expect(managerIdFor(BOSS, undefined, id(5))).toBe(id(5));
    expect(managerIdFor(BOSS, id(6), id(5))).toBe(id(6));
  });

  it('a Manager always runs their own clients', () => {
    expect(managerIdFor(MANAGER, undefined)).toBe(MANAGER.id);
    expect(managerIdFor(MANAGER, MANAGER.id, MANAGER.id)).toBe(MANAGER.id);
  });

  it('a Manager cannot name another manager', () => {
    expect(() => managerIdFor(MANAGER, id(5))).toThrow(ForbiddenException);
    expect(() => managerIdFor(MANAGER, id(5), MANAGER.id)).toThrow(
      ForbiddenException,
    );
  });
});

describe('ClientsService rules', () => {
  let clientFindFirst: ReturnType<typeof vi.fn>;
  let userFindFirst: ReturnType<typeof vi.fn>;
  let create: ReturnType<typeof vi.fn>;
  let update: ReturnType<typeof vi.fn>;
  let changeCreate: ReturnType<typeof vi.fn>;
  let queryRaw: ReturnType<typeof vi.fn>;
  let service: ClientsService;

  beforeEach(() => {
    clientFindFirst = vi.fn();
    userFindFirst = vi.fn();
    create = vi.fn().mockResolvedValue(row);
    update = vi.fn().mockResolvedValue(row);
    changeCreate = vi.fn();
    // The locked read inside `update`: the manager and status before the edit.
    queryRaw = vi
      .fn()
      .mockResolvedValue([{ managerId: id(5), status: 'ACTIVE' }]);
    const tx = {
      client: { create, update },
      clientChange: { create: changeCreate },
      $queryRaw: queryRaw,
    };
    const prisma = {
      client: { findFirst: clientFindFirst },
      user: { findFirst: userFindFirst },
      $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    } as unknown as PrismaService;
    service = new ClientsService(prisma);
  });

  it('sets the manager and creator from the session for a Manager', async () => {
    userFindFirst.mockResolvedValueOnce({ id: MANAGER.id });
    await service.create(MANAGER, { name: 'Deepa Textiles' });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          managerId: MANAGER.id,
          createdById: MANAGER.id,
        }),
      }),
    );
  });

  it('rejects a manager who is not an active Manager or the Owner', async () => {
    userFindFirst.mockResolvedValueOnce(null);
    await expect(
      service.create(BOSS, { name: 'Deepa Textiles', managerId: id(5) }),
    ).rejects.toThrow(BadRequestException);
    expect(userFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: id(5),
          role: { in: [...MANAGEMENT_ROLES] },
          archivedAt: null,
        },
      }),
    );
    expect(create).not.toHaveBeenCalled();
  });

  it("an edit outside the Manager's clients is a 404", async () => {
    clientFindFirst.mockResolvedValueOnce(null);
    await expect(
      service.update(MANAGER, id(10), { name: 'Deepa' }),
    ).rejects.toThrow(NotFoundException);
    expect(clientFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            { id: id(10) },
            { archivedAt: null },
            { managerId: MANAGER.id },
          ],
        },
      }),
    );
    expect(update).not.toHaveBeenCalled();
  });

  it('writes the first change row with the client, in the same transaction', async () => {
    userFindFirst.mockResolvedValueOnce({ id: MANAGER.id });
    await service.create(MANAGER, { name: 'Deepa Textiles' });
    expect(changeCreate).toHaveBeenCalledWith({
      data: {
        clientId: id(10),
        toManagerId: MANAGER.id,
        toStatus: 'ACTIVE',
        changedById: MANAGER.id,
      },
    });
  });

  it('logs a changed manager and status with from and to, by the caller', async () => {
    clientFindFirst.mockResolvedValue({ id: id(10), managerId: id(5) });
    userFindFirst.mockResolvedValueOnce({ id: id(6) });
    update.mockResolvedValueOnce({
      ...row,
      status: 'ON_HOLD',
      manager: { id: id(6), name: 'Deepa' },
    });
    await service.update(BOSS, id(10), { managerId: id(6), status: 'ON_HOLD' });
    expect(changeCreate).toHaveBeenCalledWith({
      data: {
        clientId: id(10),
        fromManagerId: id(5),
        toManagerId: id(6),
        fromStatus: 'ACTIVE',
        toStatus: 'ON_HOLD',
        changedById: BOSS.id,
      },
    });
  });

  it('writes no change row when only other fields change', async () => {
    clientFindFirst.mockResolvedValue({ id: id(10), managerId: id(5) });
    await service.update(BOSS, id(10), { name: 'Deepa Traders' });
    expect(update).toHaveBeenCalled();
    expect(changeCreate).not.toHaveBeenCalled();
  });

  it('a client archived before the lock is a 404 and nothing is written', async () => {
    clientFindFirst.mockResolvedValue({ id: id(10), managerId: id(5) });
    queryRaw.mockResolvedValueOnce([]);
    await expect(
      service.update(BOSS, id(10), { name: 'Deepa' }),
    ).rejects.toThrow(NotFoundException);
    expect(update).not.toHaveBeenCalled();
    expect(changeCreate).not.toHaveBeenCalled();
  });

  it('a client moved to another manager after the scope check is a 409 and nothing is written', async () => {
    // The Manager passed `editable` as the manager, then the Owner reassigned the client; the
    // locked read now shows someone else.
    clientFindFirst.mockResolvedValue({ id: id(10), managerId: MANAGER.id });
    queryRaw.mockResolvedValueOnce([{ managerId: id(5), status: 'ACTIVE' }]);
    await expect(
      service.update(MANAGER, id(10), { managerId: MANAGER.id }),
    ).rejects.toThrow(ConflictException);
    expect(update).not.toHaveBeenCalled();
    expect(changeCreate).not.toHaveBeenCalled();
  });

  it('an Owner edit that names no manager still goes through when the client moved, and logs the locked manager (T-462)', async () => {
    // `editable` read manager id(4); behind the lock it is id(5). The Owner's right to edit does
    // not depend on the manager and the body names none, so nothing stale is written back.
    clientFindFirst.mockResolvedValue({ id: id(10), managerId: id(4) });
    update.mockResolvedValueOnce({ ...row, status: 'ON_HOLD' });
    await service.update(BOSS, id(10), { status: 'ON_HOLD' });
    expect(update.mock.calls[0][0].data.managerId).toBeUndefined();
    expect(changeCreate).toHaveBeenCalledWith({
      data: {
        clientId: id(10),
        fromManagerId: id(5),
        toManagerId: id(5),
        fromStatus: 'ACTIVE',
        toStatus: 'ON_HOLD',
        changedById: BOSS.id,
      },
    });
  });

  it('an Owner edit that names a manager is a 409 when the client moved after the scope check', async () => {
    clientFindFirst.mockResolvedValue({ id: id(10), managerId: id(4) });
    await expect(
      service.update(BOSS, id(10), { managerId: id(4), status: 'ON_HOLD' }),
    ).rejects.toThrow(ConflictException);
    expect(update).not.toHaveBeenCalled();
    expect(changeCreate).not.toHaveBeenCalled();
  });

  it('a Manager edit that names no manager is a 409 when the client moved after the scope check', async () => {
    clientFindFirst.mockResolvedValue({ id: id(10), managerId: MANAGER.id });
    await expect(
      service.update(MANAGER, id(10), { name: 'Deepa' }),
    ).rejects.toThrow(ConflictException);
    expect(update).not.toHaveBeenCalled();
  });

  it('checks a new manager only when it changes', async () => {
    clientFindFirst.mockResolvedValue({ id: id(10), managerId: id(5) });
    await service.update(BOSS, id(10), { name: 'Deepa' });
    expect(userFindFirst).not.toHaveBeenCalled();

    userFindFirst.mockResolvedValueOnce({ id: id(6) });
    await service.update(BOSS, id(10), { managerId: id(6) });
    expect(userFindFirst).toHaveBeenCalledTimes(1);
  });
});

describe('ClientsService list, findOne, archive and history', () => {
  const sampleClient = {
    id: id(10),
    code: 1,
    name: 'Deepa Corp',
    status: 'ACTIVE' as const,
    manager: { id: id(5), name: 'Deepa' },
    closingDate: new Date('2026-10-15T00:00:00.000Z'),
    contacts: [],
    archivedAt: null,
    createdAt: new Date('2026-10-09T00:00:00.000Z'),
  };

  it('lists clients with filters and code search', async () => {
    const prisma = {
      $transaction: vi.fn().mockResolvedValue([[sampleClient], 1]),
      client: {
        findMany: vi.fn(),
        count: vi.fn(),
      },
    } as unknown as PrismaService;

    const s = new ClientsService(prisma);
    const res = await s.list(BOSS, {
      page: 1,
      pageSize: 20,
      sort: 'name',
      status: 'ACTIVE',
      managerId: id(5),
      q: 'CLI-0001',
    });

    expect(res.total).toBe(1);
    expect(res.items).toHaveLength(1);
    expect(res.items[0]?.name).toBe('Deepa Corp');
    expect(res.items[0]?.closingDate).toBe('2026-10-15');
  });

  it('findOne returns a client or throws 404', async () => {
    const prisma = {
      client: {
        findFirst: vi
          .fn()
          .mockResolvedValueOnce(sampleClient)
          .mockResolvedValueOnce(null),
      },
    } as unknown as PrismaService;

    const s = new ClientsService(prisma);
    const found = await s.findOne(BOSS, id(10));
    expect(found.id).toBe(id(10));

    await expect(s.findOne(BOSS, id(99))).rejects.toThrow(NotFoundException);
  });

  it('archive sets archivedAt and returns the archived client', async () => {
    const prisma = {
      client: {
        findFirst: vi.fn().mockResolvedValue({ id: id(10), managerId: id(5) }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          ...sampleClient,
          archivedAt: new Date('2026-10-25T12:00:00.000Z'),
        }),
      },
    } as unknown as PrismaService;

    const s = new ClientsService(prisma);
    const archived = await s.archive(BOSS, id(10));
    expect(archived.archivedAt).toBeTruthy();
  });

  it('archive throws 404 when client is already archived concurrently', async () => {
    const prisma = {
      client: {
        findFirst: vi.fn().mockResolvedValue({ id: id(10), managerId: id(5) }),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    } as unknown as PrismaService;

    const s = new ClientsService(prisma);
    await expect(s.archive(BOSS, id(10))).rejects.toThrow(NotFoundException);
  });

  it('changes returns paginated changes or throws 404 for missing client', async () => {
    const changeRow = {
      id: id(30),
      fromManager: null,
      toManager: { id: id(5), name: 'Deepa' },
      fromStatus: null,
      toStatus: 'ACTIVE' as const,
      changedBy: { id: BOSS.id, name: 'Boss' },
      createdAt: new Date('2026-10-10T10:00:00.000Z'),
    };

    const prisma = {
      client: {
        findFirst: vi
          .fn()
          .mockResolvedValueOnce({ id: id(10) })
          .mockResolvedValueOnce(null),
      },
      clientChange: {
        findMany: vi.fn(),
        count: vi.fn(),
      },
      $transaction: vi.fn().mockResolvedValue([[changeRow], 1]),
    } as unknown as PrismaService;

    const s = new ClientsService(prisma);
    const history = await s.changes(BOSS, id(10), { page: 1, pageSize: 10 });
    expect(history.total).toBe(1);
    expect(history.items[0]?.toStatus).toBe('ACTIVE');
    expect(history.items[0]?.createdAt).toBe('2026-10-10T10:00:00.000Z');

    await expect(
      s.changes(BOSS, id(99), { page: 1, pageSize: 10 }),
    ).rejects.toThrow(NotFoundException);
  });
});

describe('ClientContactsService primary contact', () => {
  let updateMany: ReturnType<typeof vi.fn>;
  let contactCreate: ReturnType<typeof vi.fn>;
  let contactUpdate: ReturnType<typeof vi.fn>;
  let contactFindFirst: ReturnType<typeof vi.fn>;
  let queryRaw: ReturnType<typeof vi.fn>;
  let service: ClientContactsService;

  beforeEach(() => {
    updateMany = vi.fn().mockResolvedValue({ count: 1 });
    contactCreate = vi.fn().mockResolvedValue({ id: id(20), archivedAt: null });
    contactUpdate = vi.fn().mockResolvedValue({ id: id(20), archivedAt: null });
    contactFindFirst = vi.fn().mockResolvedValue({ id: id(20) });
    // The client row lock; empty = archived before the lock.
    queryRaw = vi.fn().mockResolvedValue([{ id: id(10) }]);
    const tx = {
      clientContact: {
        updateMany,
        create: contactCreate,
        update: contactUpdate,
        findFirst: contactFindFirst,
      },
      client: { findFirst: vi.fn().mockResolvedValue({ id: id(10) }) },
      $queryRaw: queryRaw,
    };
    const prisma = {
      client: { findFirst: vi.fn().mockResolvedValue({ id: id(10) }) },
      clientContact: { findFirst: contactFindFirst },
      $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    } as unknown as PrismaService;
    service = new ClientContactsService(prisma);
  });

  it('clears the other primary contacts before adding a primary one', async () => {
    await service.create(BOSS, id(10), { name: 'Deepa', isPrimary: true });
    expect(updateMany).toHaveBeenCalledWith({
      where: { clientId: id(10), isPrimary: true, archivedAt: null },
      data: { isPrimary: false },
    });
    expect(updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      contactCreate.mock.invocationCallOrder[0],
    );
  });

  it('locks the client row before it clears and writes, on create and update', async () => {
    await service.create(BOSS, id(10), { name: 'Deepa', isPrimary: true });
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      updateMany.mock.invocationCallOrder[0],
    );
    await service.update(BOSS, id(10), id(20), { isPrimary: true });
    expect(queryRaw).toHaveBeenCalledTimes(2);
    expect(queryRaw.mock.invocationCallOrder[1]).toBeLessThan(
      updateMany.mock.invocationCallOrder[1],
    );
    expect(queryRaw.mock.invocationCallOrder[1]).toBeLessThan(
      contactUpdate.mock.invocationCallOrder[0],
    );
  });

  it('leaves the primary alone for a non-primary contact', async () => {
    await service.create(BOSS, id(10), { name: 'Deepa' });
    expect(updateMany).not.toHaveBeenCalled();
    expect(contactCreate).toHaveBeenCalled();
  });

  it('a contact archived before the lock is a 404 and no primary is cleared', async () => {
    // Passes the check outside the transaction, is gone when read again under the lock.
    contactFindFirst
      .mockResolvedValueOnce({ id: id(20) })
      .mockResolvedValueOnce(null);
    await expect(
      service.update(BOSS, id(10), id(20), { isPrimary: true }),
    ).rejects.toThrow(NotFoundException);
    expect(updateMany).not.toHaveBeenCalled();
    expect(contactUpdate).not.toHaveBeenCalled();
  });

  it('a client archived before the lock is a 404 on create and update', async () => {
    queryRaw.mockResolvedValue([]);
    await expect(
      service.create(BOSS, id(10), { name: 'Deepa', isPrimary: true }),
    ).rejects.toThrow(NotFoundException);
    await expect(
      service.update(BOSS, id(10), id(20), { isPrimary: true }),
    ).rejects.toThrow(NotFoundException);
    expect(updateMany).not.toHaveBeenCalled();
    expect(contactCreate).not.toHaveBeenCalled();
    expect(contactUpdate).not.toHaveBeenCalled();
  });
});

describe('ClientsService list: filters, sorts and text search', () => {
  const found = { id: id(10), name: 'Deepa Corp' };
  function build() {
    const prisma = {
      $transaction: vi.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
      client: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
    };
    return {
      prisma,
      service: new ClientsService(prisma as unknown as PrismaService),
    };
  }
  const query = (over: Record<string, unknown> = {}) =>
    ({ page: 1, pageSize: 20, sort: 'name', ...over }) as Parameters<
      ClientsService['list']
    >[1];

  it('with no filter or search, lists only the caller scope and active clients', async () => {
    const { prisma, service } = build();
    await service.list(MANAGER, query());
    expect(prisma.client.findMany.mock.calls[0][0].where).toEqual({
      AND: [{ managerId: MANAGER.id }, { archivedAt: null }],
    });
    expect(prisma.client.count.mock.calls[0][0].where).toEqual(
      prisma.client.findMany.mock.calls[0][0].where,
    );
  });

  it('applies the status and manager filters when given', async () => {
    const { prisma, service } = build();
    await service.list(BOSS, query({ status: 'ON_HOLD', managerId: id(5) }));
    expect(prisma.client.findMany.mock.calls[0][0].where.AND).toEqual([
      {},
      { archivedAt: null },
      { status: 'ON_HOLD' },
      { managerId: id(5) },
    ]);
  });

  it('searches name, industry, city and GSTIN for text that is no client code', async () => {
    const { prisma, service } = build();
    await service.list(BOSS, query({ q: 'Pune' }));
    const contains = { contains: 'Pune', mode: 'insensitive' };
    expect(prisma.client.findMany.mock.calls[0][0].where.AND[2]).toEqual({
      OR: [
        { name: contains },
        { industry: contains },
        { city: contains },
        { gstin: contains },
      ],
    });
  });

  it('adds the code match for numeric search text', async () => {
    const { prisma, service } = build();
    await service.list(BOSS, query({ q: '12' }));
    expect(
      prisma.client.findMany.mock.calls[0][0].where.AND[2].OR,
    ).toContainEqual({
      code: 12,
    });
  });

  it.each([
    ['name', { name: 'asc' }],
    ['-name', { name: 'desc' }],
    ['code', { code: 'asc' }],
    ['-code', { code: 'desc' }],
    ['createdAt', { createdAt: 'asc' }],
    ['-createdAt', { createdAt: 'desc' }],
  ] as const)('sorts by the allow-listed %s', async (sort, order) => {
    const { prisma, service } = build();
    await service.list(BOSS, query({ sort }));
    expect(prisma.client.findMany.mock.calls[0][0].orderBy).toEqual([
      order,
      { id: 'asc' },
    ]);
  });

  it('returns the found client mapped with its primary contact and dates', async () => {
    const { prisma, service } = build();
    prisma.client.findMany.mockResolvedValueOnce([
      {
        ...row,
        ...found,
        code: 1,
        name: 'Deepa Corp',
        status: 'ACTIVE',
        industry: null,
        gstin: null,
        address: null,
        city: null,
        state: null,
        billingDays: null,
        feeModel: null,
        feePaise: null,
        targetJoinings: null,
        closingDate: null,
        archivedBy: null,
        contacts: [{ id: id(20), name: 'Asha', email: null, phone: null }],
      },
    ]);
    prisma.client.count.mockResolvedValueOnce(1);
    const page = await service.list(BOSS, query());
    expect(page.items[0]).toMatchObject({
      id: id(10),
      primaryContact: { id: id(20), name: 'Asha' },
      closingDate: null,
    });
    expect(page.total).toBe(1);
  });
});
