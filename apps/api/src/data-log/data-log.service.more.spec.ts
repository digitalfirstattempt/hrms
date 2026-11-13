import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { DataLogService } from './data-log.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const mgr = { id: 'mgr', role: 'MANAGER' as const, reportsToId: 'boss', agencyId: AGENCY };
const dup = () => new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 't' });

function setup() {
  const db = {
    $transaction: vi.fn(async (arg: Promise<unknown>[]) => Promise.all(arg)),
    dataLogEntry: {
      findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0), findFirst: vi.fn().mockResolvedValue({ id: 'e1', ownerId: 'o1' }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  return { service: new DataLogService(db as unknown as PrismaService), db };
}

describe('list filters', () => {
  it('always hides archived rows and applies the scope, and adds the source, status and search filters only when asked', async () => {
    const { service, db } = setup();
    await service.list(mgr, { page: 1, pageSize: 10 } as never);
    expect(db.dataLogEntry.findMany.mock.calls[0][0].where.AND).toHaveLength(2);
    expect(db.dataLogEntry.findMany.mock.calls[0][0].where.AND[1]).toEqual({ archivedAt: null });
    await service.list(mgr, { page: 1, pageSize: 10, source: 'WEBSITE', status: 'NEW', q: 'asha' } as never);
    const and = db.dataLogEntry.findMany.mock.calls[1][0].where.AND;
    expect(and).toHaveLength(5);
    expect(and).toContainEqual({ source: 'WEBSITE' });
    expect(and).toContainEqual({ status: 'NEW' });
    expect(and.at(-1).OR.length).toBeGreaterThan(0);
  });
});

describe('update and archive races', () => {
  it('an edit after a racing archive is 404, and a phone another row already has is 409 even when the unique index catches it', async () => {
    const a = setup();
    a.db.dataLogEntry.updateMany.mockResolvedValue({ count: 0 });
    await expect(a.service.update(mgr, 'e1', {} as never)).rejects.toBeInstanceOf(NotFoundException);
    expect(a.db.dataLogEntry.updateMany.mock.calls[0][0].where).toEqual({ id: 'e1', archivedAt: null });
    const b = setup();
    b.db.dataLogEntry.updateMany.mockRejectedValue(dup());
    await expect(b.service.update(mgr, 'e1', {} as never)).rejects.toBeInstanceOf(ConflictException);
    const c = setup();
    c.db.dataLogEntry.updateMany.mockRejectedValue(new Error('db'));
    await expect(c.service.update(mgr, 'e1', {} as never)).rejects.toThrow('db');
  });

  it('a second archive at once is 404 so the first archive time is never overwritten', async () => {
    const { service, db } = setup();
    db.dataLogEntry.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.archive(mgr, 'e1')).rejects.toBeInstanceOf(NotFoundException);
    expect(db.dataLogEntry.updateMany.mock.calls[0][0].where).toEqual({ id: 'e1', archivedAt: null });
  });

  it('is 404 for a row outside the caller scope before anything is written', async () => {
    const { service, db } = setup();
    db.dataLogEntry.findFirst.mockResolvedValue(null);
    await expect(service.archive(mgr, 'e9')).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.update(mgr, 'e9', {} as never)).rejects.toBeInstanceOf(NotFoundException);
    expect(db.dataLogEntry.updateMany).not.toHaveBeenCalled();
  });
});
