import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ClientContactsService } from './client-contacts.service.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const BOSS = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: id(1),
  role: 'BOSS' as const,
  reportsToId: null,
};
const MANAGER = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: id(2),
  role: 'MANAGER' as const,
  reportsToId: id(1),
};

const contactRow = {
  id: id(20),
  clientId: id(10),
  name: 'Anita Roy',
  designation: 'HR Director',
  email: 'anita@acme.com',
  phone: '9876543210',
  isPrimary: true,
  function: 'HR' as const,
  escalationLevel: 1,
  archivedAt: null,
  archivedBy: null,
};

describe('ClientContactsService', () => {
  let clientFindFirst: ReturnType<typeof vi.fn>;
  let contactFindFirst: ReturnType<typeof vi.fn>;
  let contactFindMany: ReturnType<typeof vi.fn>;
  let contactCount: ReturnType<typeof vi.fn>;
  let contactCreate: ReturnType<typeof vi.fn>;
  let contactUpdate: ReturnType<typeof vi.fn>;
  let contactUpdateMany: ReturnType<typeof vi.fn>;
  let queryRaw: ReturnType<typeof vi.fn>;
  let service: ClientContactsService;

  beforeEach(() => {
    clientFindFirst = vi.fn().mockResolvedValue({ id: id(10) });
    contactFindFirst = vi.fn().mockResolvedValue({ id: id(20) });
    contactFindMany = vi.fn().mockResolvedValue([contactRow]);
    contactCount = vi.fn().mockResolvedValue(1);
    contactCreate = vi.fn().mockResolvedValue(contactRow);
    contactUpdate = vi.fn().mockResolvedValue(contactRow);
    contactUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
    queryRaw = vi.fn().mockResolvedValue([{ id: id(10) }]);

    const tx = {
      client: { findFirst: clientFindFirst },
      clientContact: {
        findFirst: contactFindFirst,
        findMany: contactFindMany,
        count: contactCount,
        create: contactCreate,
        update: contactUpdate,
        updateMany: contactUpdateMany,
      },
      $queryRaw: queryRaw,
    };

    const prisma = {
      client: { findFirst: clientFindFirst },
      clientContact: {
        findFirst: contactFindFirst,
        findMany: contactFindMany,
        count: contactCount,
      },
      $transaction: vi.fn((fn: unknown) => {
        if (typeof fn === 'function') {
          return fn(tx);
        }
        if (Array.isArray(fn)) {
          return Promise.all(fn);
        }
        return Promise.resolve(fn);
      }),
    } as unknown as PrismaService;

    service = new ClientContactsService(prisma);
  });

  describe('list', () => {
    it('returns active contacts for a client in scope', async () => {
      const result = await service.list(BOSS, id(10), {
        page: 1,
        pageSize: 20,
        order: 'primary',
      });

      expect(result.items).toHaveLength(1);
      expect(result.items[0]).toMatchObject({
        id: id(20),
        name: 'Anita Roy',
        isPrimary: true,
      });
      expect(result.total).toBe(1);
      expect(result.page).toBe(1);
      expect(result.pageSize).toBe(20);
    });

    it('filters by search q matching name, designation, email, or phone', async () => {
      await service.list(BOSS, id(10), {
        page: 1,
        pageSize: 10,
        q: 'anita@acme.com',
        order: 'primary',
      });

      expect(contactFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [
              expect.anything(),
              { clientId: id(10), archivedAt: null },
              {
                OR: [
                  { name: { contains: 'anita@acme.com', mode: 'insensitive' } },
                  {
                    designation: {
                      contains: 'anita@acme.com',
                      mode: 'insensitive',
                    },
                  },
                  {
                    email: { contains: 'anita@acme.com', mode: 'insensitive' },
                  },
                  {
                    phone: { contains: 'anita@acme.com', mode: 'insensitive' },
                  },
                ],
              },
            ],
          },
          orderBy: [{ isPrimary: 'desc' }, { name: 'asc' }, { id: 'asc' }],
        }),
      );
    });

    it('orders the matrix by function, escalation level, then name', async () => {
      await service.list(BOSS, id(10), {
        page: 1,
        pageSize: 100,
        order: 'escalation',
      });

      expect(contactFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          orderBy: [
            { function: 'asc' },
            { escalationLevel: 'asc' },
            { name: 'asc' },
            { id: 'asc' },
          ],
        }),
      );
    });

    it('throws 404 when client is not found or outside caller scope', async () => {
      clientFindFirst.mockResolvedValueOnce(null);

      await expect(
        service.list(MANAGER, id(999), {
          page: 1,
          pageSize: 10,
          order: 'primary',
        }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('create', () => {
    it('creates a non-primary contact without clearing existing primary', async () => {
      contactCreate.mockResolvedValueOnce({
        ...contactRow,
        isPrimary: false,
      });

      const result = await service.create(BOSS, id(10), {
        name: 'Vikram',
        email: 'vikram@acme.com',
        isPrimary: false,
      });

      expect(contactUpdateMany).not.toHaveBeenCalled();
      expect(contactCreate).toHaveBeenCalledWith({
        data: {
          name: 'Vikram',
          email: 'vikram@acme.com',
          isPrimary: false,
          clientId: id(10),
        },
        select: expect.anything(),
      });
      expect(result.isPrimary).toBe(false);
    });

    it('clears existing primary contact when creating a new primary contact', async () => {
      await service.create(BOSS, id(10), {
        name: 'New Primary',
        email: 'primary@acme.com',
        isPrimary: true,
      });

      expect(queryRaw).toHaveBeenCalled();
      expect(contactUpdateMany).toHaveBeenCalledWith({
        where: { clientId: id(10), isPrimary: true, archivedAt: null },
        data: { isPrimary: false },
      });
      expect(contactUpdateMany.mock.invocationCallOrder[0]).toBeLessThan(
        contactCreate.mock.invocationCallOrder[0],
      );
    });

    it('locks client row FOR UPDATE on create', async () => {
      await service.create(BOSS, id(10), {
        name: 'Test',
        isPrimary: true,
      });

      expect(queryRaw).toHaveBeenCalledTimes(1);
      expect(queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
        contactCreate.mock.invocationCallOrder[0],
      );
    });

    it('throws 404 if client is archived before the write', async () => {
      clientFindFirst.mockResolvedValueOnce(null);

      await expect(
        service.create(BOSS, id(10), { name: 'Test' }),
      ).rejects.toThrow(NotFoundException);
      expect(contactCreate).not.toHaveBeenCalled();
    });

    it('throws 404 if client is archived between check and lock', async () => {
      queryRaw.mockResolvedValueOnce([]);

      await expect(
        service.create(BOSS, id(10), { name: 'Test' }),
      ).rejects.toThrow(NotFoundException);
      expect(contactCreate).not.toHaveBeenCalled();
    });

    it('throws 404 if client moved out of scope between outer check and locked check', async () => {
      clientFindFirst
        .mockResolvedValueOnce({ id: id(10) }) // outer check
        .mockResolvedValueOnce(null); // inner check under lock

      await expect(
        service.create(MANAGER, id(10), { name: 'Test' }),
      ).rejects.toThrow(NotFoundException);
      expect(contactCreate).not.toHaveBeenCalled();
    });
  });

  describe('update', () => {
    it('updates contact fields and clears primary if promoted to primary', async () => {
      contactUpdate.mockResolvedValueOnce({
        ...contactRow,
        name: 'Anita Sharma',
        isPrimary: true,
      });

      const result = await service.update(BOSS, id(10), id(20), {
        name: 'Anita Sharma',
        isPrimary: true,
      });

      expect(contactUpdateMany).toHaveBeenCalledWith({
        where: { clientId: id(10), isPrimary: true, archivedAt: null },
        data: { isPrimary: false },
      });
      expect(contactUpdate).toHaveBeenCalledWith({
        where: { id: id(20) },
        data: { name: 'Anita Sharma', isPrimary: true },
        select: expect.anything(),
      });
      expect(result.name).toBe('Anita Sharma');
    });

    it('updates contact fields without clearing primary when isPrimary is not true', async () => {
      await service.update(BOSS, id(10), id(20), {
        designation: 'VP People',
      });

      expect(contactUpdateMany).not.toHaveBeenCalled();
      expect(contactUpdate).toHaveBeenCalledWith({
        where: { id: id(20) },
        data: { designation: 'VP People' },
        select: expect.anything(),
      });
    });

    it('throws 404 when contact is not found or not in scope', async () => {
      contactFindFirst.mockResolvedValueOnce(null);

      await expect(
        service.update(BOSS, id(10), id(999), { name: 'Ghost' }),
      ).rejects.toThrow(NotFoundException);
      expect(contactUpdate).not.toHaveBeenCalled();
    });

    it('throws 404 when contact is archived before lock is acquired', async () => {
      contactFindFirst
        .mockResolvedValueOnce({ id: id(20) }) // outer check
        .mockResolvedValueOnce(null); // inner check under lock

      await expect(
        service.update(BOSS, id(10), id(20), { name: 'Ghost' }),
      ).rejects.toThrow(NotFoundException);
      expect(contactUpdate).not.toHaveBeenCalled();
    });

    it('throws 404 when client is archived before lock', async () => {
      queryRaw.mockResolvedValueOnce([]);

      await expect(
        service.update(BOSS, id(10), id(20), { name: 'Ghost' }),
      ).rejects.toThrow(NotFoundException);
      expect(contactUpdate).not.toHaveBeenCalled();
    });
  });

  describe('archive', () => {
    it('archives a contact, unsets primary, and records who archived it', async () => {
      const archivedDate = new Date('2026-10-24T12:00:00.000Z');
      contactUpdate.mockResolvedValueOnce({
        ...contactRow,
        isPrimary: false,
        archivedAt: archivedDate,
        archivedBy: { id: BOSS.id, name: 'Boss' },
      });

      const result = await service.archive(BOSS, id(10), id(20));

      expect(queryRaw).toHaveBeenCalled();
      expect(contactUpdate).toHaveBeenCalledWith({
        where: { id: id(20) },
        data: {
          archivedAt: expect.any(Date),
          archivedById: BOSS.id,
          isPrimary: false,
        },
        select: expect.anything(),
      });
      expect(result.archivedAt).toBe(archivedDate.toISOString());
      expect(result.isPrimary).toBe(false);
    });

    it('throws 404 when contact is not found on archive', async () => {
      contactFindFirst.mockResolvedValueOnce(null);

      await expect(service.archive(BOSS, id(10), id(999))).rejects.toThrow(
        NotFoundException,
      );
      expect(contactUpdate).not.toHaveBeenCalled();
    });

    it('throws 404 when client is archived before lock in archive', async () => {
      queryRaw.mockResolvedValueOnce([]);

      await expect(service.archive(BOSS, id(10), id(20))).rejects.toThrow(
        NotFoundException,
      );
      expect(contactUpdate).not.toHaveBeenCalled();
    });

    it('throws 404 when contact is archived between outer check and lock in archive', async () => {
      contactFindFirst
        .mockResolvedValueOnce({ id: id(20) }) // outer check
        .mockResolvedValueOnce(null); // inner check under lock

      await expect(service.archive(BOSS, id(10), id(20))).rejects.toThrow(
        NotFoundException,
      );
      expect(contactUpdate).not.toHaveBeenCalled();
    });
  });
});
