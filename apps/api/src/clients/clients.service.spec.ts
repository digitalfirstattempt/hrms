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
