import { ConflictException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ClientEscalationsService } from './client-escalations.service.js';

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
const TL = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: id(3),
  role: 'TL' as const,
  reportsToId: id(2),
};

const row = {
  id: id(30),
  status: 'OPEN',
  note: 'Joiners did not report.',
  createdAt: new Date('2026-10-31T05:00:00Z'),
  resolutionNote: null,
  resolvedAt: null,
  client: { id: id(10), code: 7, name: 'Deepa Textiles' },
  raisedBy: { id: id(2), name: 'Deepa' },
  resolvedBy: null,
};

describe('ClientEscalationsService', () => {
  let clientFindFirst: ReturnType<typeof vi.fn>;
  let escFindFirst: ReturnType<typeof vi.fn>;
  let escFindMany: ReturnType<typeof vi.fn>;
  let escCount: ReturnType<typeof vi.fn>;
  let escCreate: ReturnType<typeof vi.fn>;
  let escUpdateMany: ReturnType<typeof vi.fn>;
  let changeCreate: ReturnType<typeof vi.fn>;
  let queryRaw: ReturnType<typeof vi.fn>;
  let service: ClientEscalationsService;

  beforeEach(() => {
    clientFindFirst = vi.fn().mockResolvedValue({ id: id(10) });
    escFindFirst = vi.fn().mockResolvedValue({ id: id(30) });
    escFindMany = vi.fn().mockResolvedValue([row]);
    escCount = vi.fn().mockResolvedValue(1);
    escCreate = vi.fn().mockResolvedValue(row);
    escUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
    changeCreate = vi.fn().mockResolvedValue({});
    queryRaw = vi.fn().mockResolvedValue([{ id: id(10) }]);
    const clientEscalation = {
      findFirst: escFindFirst,
      findMany: escFindMany,
      count: escCount,
      create: escCreate,
      updateMany: escUpdateMany,
      findUniqueOrThrow: vi
        .fn()
        .mockResolvedValue({ ...row, status: 'RESOLVED' }),
    };
    const tx = {
      client: { findFirst: clientFindFirst },
      clientEscalation,
      clientEscalationChange: { create: changeCreate },
      $queryRaw: queryRaw,
    };
    const prisma = {
      client: { findFirst: clientFindFirst },
      clientEscalation,
      $transaction: vi.fn((fn: unknown) =>
        typeof fn === 'function'
          ? fn(tx)
          : Promise.all(fn as Promise<unknown>[]),
      ),
    } as unknown as PrismaService;
    service = new ClientEscalationsService(prisma);
  });

  it('listAll scopes by role, hides archived clients and filters by status', async () => {
    const page = await service.listAll(MANAGER, {
      page: 2,
      pageSize: 5,
      status: 'OPEN',
    });
    expect(escFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            { client: { managerId: MANAGER.id } },
            { client: { archivedAt: null } },
            { status: 'OPEN' },
          ],
        },
        skip: 5,
        take: 5,
      }),
    );
    expect(page).toMatchObject({ total: 1, page: 2, pageSize: 5 });
    expect(page.items[0]).toMatchObject({
      createdAt: '2026-10-31T05:00:00.000Z',
      resolvedAt: null,
    });
  });

  it('listForClient is a 404 when the client is out of scope', async () => {
    clientFindFirst.mockResolvedValue(null);
    await expect(
      service.listForClient(MANAGER, id(10), { page: 1, pageSize: 20 }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(escFindMany).not.toHaveBeenCalled();
  });

  it('a TL gets an empty scope even if a route let them in', async () => {
    await service.listAll(TL, { page: 1, pageSize: 20 });
    expect(escFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([{ client: { id: { in: [] } } }]),
        }),
      }),
    );
  });

  it('raise writes the escalation and its audit row in one transaction, under the client lock', async () => {
    await service.raise(BOSS, id(10), { note: 'Joiners did not report.' });
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(escCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          clientId: id(10),
          note: 'Joiners did not report.',
          raisedById: BOSS.id,
          changes: {
            create: {
              fromStatus: null,
              toStatus: 'OPEN',
              note: 'Joiners did not report.',
              changedById: BOSS.id,
            },
          },
        },
      }),
    );
  });

  it('raise is a 404 when the client is archived or the lock finds it gone', async () => {
    queryRaw.mockResolvedValue([]);
    await expect(
      service.raise(MANAGER, id(10), { note: 'x' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(escCreate).not.toHaveBeenCalled();
  });

  it('resolve moves only an OPEN row and logs the step', async () => {
    const res = await service.resolve(MANAGER, id(10), id(30), {
      note: 'Settled.',
    });
    expect(escUpdateMany).toHaveBeenCalledWith({
      where: { id: id(30), clientId: id(10), status: 'OPEN' },
      data: expect.objectContaining({
        status: 'RESOLVED',
        resolutionNote: 'Settled.',
        resolvedById: MANAGER.id,
      }),
    });
    expect(changeCreate).toHaveBeenCalledWith({
      data: {
        escalationId: id(30),
        fromStatus: 'OPEN',
        toStatus: 'RESOLVED',
        note: 'Settled.',
        changedById: MANAGER.id,
      },
    });
    expect(res.status).toBe('RESOLVED');
  });

  it('resolve of an already resolved escalation is a 409 and writes no audit row', async () => {
    escUpdateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.resolve(MANAGER, id(10), id(30), { note: 'Again.' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(changeCreate).not.toHaveBeenCalled();
  });

  it('resolve is a 404 when the escalation is not in scope', async () => {
    escFindFirst.mockResolvedValue(null);
    await expect(
      service.resolve(MANAGER, id(10), id(30), { note: 'x' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(escUpdateMany).not.toHaveBeenCalled();
  });
});
