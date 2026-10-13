import {
  BadRequestException,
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
  let service: ClientsService;

  beforeEach(() => {
    clientFindFirst = vi.fn();
    userFindFirst = vi.fn();
    create = vi.fn().mockResolvedValue(row);
    update = vi.fn().mockResolvedValue(row);
    const prisma = {
      client: { findFirst: clientFindFirst, create, update },
      user: { findFirst: userFindFirst },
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
  let service: ClientContactsService;

  beforeEach(() => {
    updateMany = vi.fn().mockResolvedValue({ count: 1 });
    contactCreate = vi.fn().mockResolvedValue({ id: id(20), archivedAt: null });
    const tx = { clientContact: { updateMany, create: contactCreate } };
    const prisma = {
      client: { findFirst: vi.fn().mockResolvedValue({ id: id(10) }) },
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

  it('leaves the primary alone for a non-primary contact', async () => {
    await service.create(BOSS, id(10), { name: 'Deepa' });
    expect(updateMany).not.toHaveBeenCalled();
    expect(contactCreate).toHaveBeenCalled();
  });
});
