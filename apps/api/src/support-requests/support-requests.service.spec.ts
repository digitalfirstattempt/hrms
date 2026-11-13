import { Readable } from 'node:stream';
import { ConflictException, NotFoundException } from '@nestjs/common';
import type { FileStorageService } from '../common/file-storage.service.js';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { SupportRequestsService } from './support-requests.service.js';

vi.mock('../common/create-notifications.js', () => ({ createNotifications: vi.fn() }));

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const boss = { id: 'boss', role: 'BOSS' as const, agencyId: AGENCY };
const manager = { id: 'mgr', role: 'MANAGER' as const, agencyId: AGENCY };
const NOW = new Date('2026-11-13T06:00:00Z');

const row = (over: Record<string, unknown> = {}) => ({
  id: 's1', code: 1, category: 'BILLING', status: 'OPEN', subject: 'Help', description: 'd', createdAt: NOW, resolutionNote: null, resolvedAt: null,
  agency: { id: AGENCY, code: 'AGY-0001', name: 'Acme' }, raisedBy: { id: 'mgr', name: 'Deepa' }, assignedTo: null, evidence: [], changes: [], ...over,
});

function setup(lock: { status: string; assignedToId: string | null } = { status: 'OPEN', assignedToId: null }) {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([lock]),
    supportRequest: {
      findMany: vi.fn().mockResolvedValue([row()]),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue({ id: 's1' }),
      findFirst: vi.fn().mockResolvedValue({ id: 's1' }),
      update: vi.fn(),
      findUniqueOrThrow: vi.fn().mockResolvedValue({ code: 1, subject: 'Help', agency: { name: 'Acme' } }),
    },
    supportRequestChange: { create: vi.fn() },
    user: { findMany: vi.fn().mockResolvedValue([]) },
  };
  const db = {
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    supportRequest: { findFirst: vi.fn().mockResolvedValue(row()) },
    supportRequestEvidence: { findFirst: vi.fn() },
  };
  const storage = { read: vi.fn() };
  const service = new SupportRequestsService(db as unknown as PrismaService, storage as unknown as FileStorageService, {} as unknown as LimitsService);
  return { service, db, tx, storage };
}

describe('list', () => {
  it('is bound to the caller agency, filters by status, category and subject, and lets the Owner or the raiser withdraw a live request', async () => {
    const { service, tx } = setup();
    tx.supportRequest.findMany.mockResolvedValue([row(), row({ id: 's2', raisedBy: { id: 'other', name: 'X' } }), row({ id: 's3', status: 'RESOLVED' })]);
    const asMgr = await service.list(manager, { page: 1, pageSize: 10, status: 'OPEN', category: 'BILLING', q: 'help' } as never);
    const and = tx.supportRequest.findMany.mock.calls[0][0].where.AND;
    expect(and).toContainEqual({ status: 'OPEN' });
    expect(and).toContainEqual({ category: 'BILLING' });
    expect(and).toContainEqual({ subject: { contains: 'help', mode: 'insensitive' } });
    expect(asMgr.items.map((i) => i.canAct)).toEqual([true, false, false]);
    const asBoss = await service.list(boss, { page: 1, pageSize: 10 } as never);
    expect(asBoss.items.map((i) => i.canAct)).toEqual([true, true, false]);
    expect(tx.supportRequest.findMany.mock.calls[1][0].where.AND).toHaveLength(1);
  });
});

describe('get', () => {
  it('is 404 for a request outside the caller scope', async () => {
    const { service, db } = setup();
    db.supportRequest.findFirst.mockResolvedValue(null);
    await expect(service.get(manager, 's1')).rejects.toThrow('This support request was not found.');
    expect((await setup().service.get(manager, 's1')).id).toBe('s1');
  });
});

describe('raise', () => {
  const dto = { category: 'BILLING', subject: 'Help', description: 'Please' } as never;

  it('creates the request for the caller agency and person (never from the body), logs the first step and tells the platform', async () => {
    const { service, tx } = setup();
    await service.raise(manager, dto);
    expect(tx.supportRequest.create.mock.calls[0][0].data).toEqual({ agencyId: AGENCY, raisedById: 'mgr', category: 'BILLING', subject: 'Help', description: 'Please' });
    expect(tx.supportRequestChange.create.mock.calls[0][0].data).toEqual({ requestId: 's1', fromStatus: null, toStatus: 'OPEN', changedById: 'mgr', byAgency: true });
    expect(tx.supportRequest.findUniqueOrThrow).toHaveBeenCalled();
  });

  it('is 409 when the agency already has 50 live requests', async () => {
    const { service, tx } = setup();
    tx.supportRequest.count.mockResolvedValue(50);
    await expect(service.raise(manager, dto)).rejects.toThrow('too many open requests');
    expect(tx.supportRequest.count.mock.calls[0][0].where).toEqual({ agencyId: AGENCY, status: { in: ['OPEN', 'IN_PROGRESS'] } });
    expect(tx.supportRequest.create).not.toHaveBeenCalled();
  });
});

describe('withdraw', () => {
  it('closes a live request with the default or given note and logs it as an agency step', async () => {
    const { service, tx } = setup({ status: 'IN_PROGRESS', assignedToId: 'op' });
    await service.withdraw(manager, 's1', {} as never);
    expect(tx.supportRequest.update.mock.calls[0][0].data).toMatchObject({ status: 'CLOSED', resolutionNote: 'Withdrawn by the agency.', resolvedById: 'mgr' });
    expect(tx.supportRequestChange.create.mock.calls[0][0].data).toMatchObject({ fromStatus: 'IN_PROGRESS', toStatus: 'CLOSED', fromAssigneeId: 'op', toAssigneeId: 'op', byAgency: true });
    await service.withdraw(manager, 's1', { note: 'solved it' } as never);
    expect(tx.supportRequest.update.mock.calls[1][0].data.resolutionNote).toBe('solved it');
  });

  it('is 409 for a request already ended and 404 for one outside scope or that left scope after the lock', async () => {
    const a = setup({ status: 'RESOLVED', assignedToId: null });
    await expect(a.service.withdraw(manager, 's1', {} as never)).rejects.toBeInstanceOf(ConflictException);
    const b = setup();
    b.db.supportRequest.findFirst.mockResolvedValue(null);
    await expect(b.service.withdraw(manager, 's1', {} as never)).rejects.toBeInstanceOf(NotFoundException);
    expect(b.tx.$queryRaw).not.toHaveBeenCalled();
    const c = setup();
    c.tx.supportRequest.findFirst.mockResolvedValue(null);
    await expect(c.service.withdraw(manager, 's1', {} as never)).rejects.toBeInstanceOf(NotFoundException);
    expect(c.tx.supportRequest.update).not.toHaveBeenCalled();
  });
});

describe('evidence', () => {
  it('is 404 outside scope, refuses a missing file for a visible request and streams its file', async () => {
    const { service, db, storage } = setup();
    db.supportRequest.findFirst.mockResolvedValueOnce(null);
    await expect(service.addEvidence(manager, 's1', undefined)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.addEvidence(manager, 's1', undefined)).rejects.toThrow('Choose a file to upload.');
    db.supportRequestEvidence.findFirst.mockResolvedValue({ id: 'e1', key: 'k', fileName: 'a.pdf', mimeType: 'application/pdf' });
    storage.read.mockResolvedValue({ stream: Readable.from(['x']), size: 2 });
    expect(await service.evidence(manager, 's1', 'e1')).toMatchObject({ fileName: 'a.pdf' });
  });
});
