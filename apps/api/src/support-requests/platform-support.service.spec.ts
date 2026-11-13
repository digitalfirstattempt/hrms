import { Readable } from 'node:stream';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PLATFORM_AGENCY_ID } from '@fa/shared';
import type { FileStorageService } from '../common/file-storage.service.js';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { PlatformSupportService } from './platform-support.service.js';

vi.mock('../common/create-notifications.js', () => ({ createNotifications: vi.fn() }));

const op = { id: 'op', role: 'BOSS' as const, agencyId: PLATFORM_AGENCY_ID, platformAdmin: true };
const NOW = new Date('2026-11-13T06:00:00Z');

const row = (over: Record<string, unknown> = {}) => ({
  id: 's1', code: 1, category: 'BILLING', status: 'OPEN', subject: 'Help', description: 'd', createdAt: NOW, resolutionNote: null, resolvedAt: null,
  agency: { id: 'ag', code: 'AGY-0002', name: 'Acme' }, raisedBy: { id: 'u1', name: 'Deepa' }, assignedTo: null, evidence: [], changes: [], ...over,
});

function setup(lock: { status: string; assignedToId: string | null } = { status: 'OPEN', assignedToId: null }) {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([lock]),
    supportRequest: {
      findMany: vi.fn().mockResolvedValue([row()]),
      count: vi.fn().mockResolvedValue(1),
      update: vi.fn(),
      findUniqueOrThrow: vi.fn().mockResolvedValue({ code: 1, subject: 'Help', status: 'RESOLVED', agencyId: 'ag', raisedById: 'u1' }),
    },
    supportRequestChange: { create: vi.fn() },
    user: { findFirst: vi.fn().mockResolvedValue({ id: 'op2' }), findMany: vi.fn().mockResolvedValue([]) },
  };
  const db = {
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    supportRequest: { findFirst: vi.fn().mockResolvedValue(row()) },
    supportRequestEvidence: { findFirst: vi.fn() },
    user: { findMany: vi.fn().mockResolvedValue([{ id: 'op', name: 'Operator' }]) },
  };
  const storage = { read: vi.fn() };
  const service = new PlatformSupportService(db as unknown as PrismaService, storage as unknown as FileStorageService, {} as unknown as LimitsService);
  return { service, db, tx, storage };
}

describe('platform gate', () => {
  it.each([
    ['an Owner of another agency', { ...op, agencyId: 'ag-2' }],
    ['the platform Owner without the admin flag', { ...op, platformAdmin: false }],
    ['a Manager', { ...op, role: 'MANAGER' as const }],
  ])('is 403 for %s on every method, before any query', async (_n, caller) => {
    const { service, db, tx } = setup();
    const calls = [
      service.list(caller, { page: 1, pageSize: 10 } as never),
      service.get(caller, 's1'),
      service.operators(caller),
      service.start(caller, 's1', {} as never),
      service.assign(caller, 's1', { assigneeId: null } as never),
      service.resolve(caller, 's1', { outcome: 'RESOLVED', note: 'x' } as never),
      service.addEvidence(caller, 's1', undefined),
      service.evidence(caller, 's1', 'e1'),
    ];
    for (const c of calls) await expect(c).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(db.supportRequest.findFirst).not.toHaveBeenCalled();
  });
});

describe('list and operators', () => {
  it('applies every filter across agencies and lets the platform act on live requests', async () => {
    const { service, tx } = setup();
    tx.supportRequest.findMany.mockResolvedValue([row(), row({ status: 'CLOSED' })]);
    const out = await service.list(op, { page: 1, pageSize: 10, status: 'OPEN', category: 'BILLING', agencyId: 'ag', mine: true, q: 'acme' } as never);
    const and = tx.supportRequest.findMany.mock.calls[0][0].where.AND;
    expect(and).toEqual([
      { status: 'OPEN' }, { category: 'BILLING' }, { agencyId: 'ag' }, { assignedToId: 'op' },
      { OR: [{ subject: { contains: 'acme', mode: 'insensitive' } }, { agency: { name: { contains: 'acme', mode: 'insensitive' } } }] },
    ]);
    expect(out.items.map((i) => i.canAct)).toEqual([true, false]);
  });

  it('lists no filters when none is given, and the operators are the active platform admins only', async () => {
    const { service, tx, db } = setup();
    await service.list(op, { page: 1, pageSize: 10 } as never);
    expect(tx.supportRequest.findMany.mock.calls[0][0].where.AND).toEqual([]);
    expect(await service.operators(op)).toEqual([{ id: 'op', name: 'Operator' }]);
    expect(db.user.findMany.mock.calls[0][0].where).toEqual({ role: 'BOSS', agencyId: PLATFORM_AGENCY_ID, platformAdmin: true, archivedAt: null });
  });

  it('get is 404 for an unknown request', async () => {
    const { service, db } = setup();
    db.supportRequest.findFirst.mockResolvedValue(null);
    await expect(service.get(op, 'x')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('start', () => {
  it('takes an open request into progress, gives it to the caller when nobody has it and tells the agency', async () => {
    const { service, tx } = setup();
    await service.start(op, 's1', { note: 'looking' } as never);
    expect(tx.supportRequest.update.mock.calls[0][0].data).toEqual({ status: 'IN_PROGRESS', assignedToId: 'op' });
    expect(tx.supportRequestChange.create.mock.calls[0][0].data).toMatchObject({ fromStatus: 'OPEN', toStatus: 'IN_PROGRESS', toAssigneeId: 'op', note: 'looking', byAgency: false });
    expect(tx.supportRequest.findUniqueOrThrow).toHaveBeenCalled();
  });

  it('keeps an existing assignee and records no note when none is given', async () => {
    const { service, tx } = setup({ status: 'OPEN', assignedToId: 'op2' });
    await service.start(op, 's1', {} as never);
    expect(tx.supportRequest.update.mock.calls[0][0].data.assignedToId).toBe('op2');
    expect(tx.supportRequestChange.create.mock.calls[0][0].data.note).toBeNull();
  });

  it('is 409 for a request that is not open', async () => {
    const { service, tx } = setup({ status: 'IN_PROGRESS', assignedToId: null });
    await expect(service.start(op, 's1', {} as never)).rejects.toBeInstanceOf(ConflictException);
    expect(tx.supportRequest.update).not.toHaveBeenCalled();
  });
});

describe('assign', () => {
  it('gives a live request to another platform admin without moving its status', async () => {
    const { service, tx } = setup({ status: 'IN_PROGRESS', assignedToId: 'op' });
    await service.assign(op, 's1', { assigneeId: 'op2', note: 'hand over' } as never);
    expect(tx.user.findFirst.mock.calls[0][0].where.AND[0]).toEqual({ id: 'op2' });
    expect(tx.supportRequest.update).toHaveBeenCalledWith({ where: { id: 's1' }, data: { assignedToId: 'op2' } });
    expect(tx.supportRequestChange.create.mock.calls[0][0].data).toMatchObject({ fromStatus: 'IN_PROGRESS', toStatus: 'IN_PROGRESS', fromAssigneeId: 'op', toAssigneeId: 'op2', note: 'hand over' });
  });

  it('takes it back with null and records no note when none is given', async () => {
    const { service, tx } = setup({ status: 'OPEN', assignedToId: 'op' });
    await service.assign(op, 's1', { assigneeId: null } as never);
    expect(tx.user.findFirst).not.toHaveBeenCalled();
    expect(tx.supportRequestChange.create.mock.calls[0][0].data).toMatchObject({ toAssigneeId: null, note: null });
  });

  it('refuses an ended request, a no-op assignment either way, and a person outside the platform team', async () => {
    const ended = setup({ status: 'CLOSED', assignedToId: null });
    await expect(ended.service.assign(op, 's1', { assigneeId: 'op2' } as never)).rejects.toThrow('already ended');
    const same = setup({ status: 'OPEN', assignedToId: 'op2' });
    await expect(same.service.assign(op, 's1', { assigneeId: 'op2' } as never)).rejects.toThrow('already has this person');
    const none = setup({ status: 'OPEN', assignedToId: null });
    await expect(none.service.assign(op, 's1', { assigneeId: null } as never)).rejects.toThrow('Nobody has this request.');
    const outsider = setup({ status: 'OPEN', assignedToId: null });
    outsider.tx.user.findFirst.mockResolvedValue(null);
    await expect(outsider.service.assign(op, 's1', { assigneeId: 'stranger' } as never)).rejects.toBeInstanceOf(BadRequestException);
    expect(outsider.tx.supportRequest.update).not.toHaveBeenCalled();
  });
});

describe('resolve', () => {
  it.each(['OPEN', 'IN_PROGRESS'])('ends a %s request with the outcome, the note and the decider, and tells the agency', async (from) => {
    const { service, tx } = setup({ status: from, assignedToId: 'op' });
    await service.resolve(op, 's1', { outcome: 'RESOLVED', note: 'fixed' } as never);
    const data = tx.supportRequest.update.mock.calls[0][0].data;
    expect(data).toMatchObject({ status: 'RESOLVED', resolutionNote: 'fixed', resolvedById: 'op' });
    expect(data.resolvedAt).toBeInstanceOf(Date);
    expect(tx.supportRequestChange.create.mock.calls[0][0].data).toMatchObject({ fromStatus: from, toStatus: 'RESOLVED', fromAssigneeId: 'op', toAssigneeId: 'op' });
  });

  it('is final: a second decision is 409', async () => {
    const { service, tx } = setup({ status: 'RESOLVED', assignedToId: null });
    await expect(service.resolve(op, 's1', { outcome: 'CLOSED', note: 'x' } as never)).rejects.toBeInstanceOf(ConflictException);
    expect(tx.supportRequest.update).not.toHaveBeenCalled();
  });
});

describe('evidence', () => {
  it('needs the request to exist, then refuses a missing file and streams a file', async () => {
    const { service, db, storage } = setup();
    db.supportRequest.findFirst.mockResolvedValueOnce(null);
    await expect(service.addEvidence(op, 'x', undefined)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.addEvidence(op, 's1', undefined)).rejects.toThrow('Choose a file to upload.');
    db.supportRequestEvidence.findFirst.mockResolvedValue({ id: 'e1', key: 'k', fileName: 'a.pdf', mimeType: 'application/pdf' });
    storage.read.mockResolvedValue({ stream: Readable.from(['x']), size: 2 });
    expect(await service.evidence(op, 's1', 'e1')).toMatchObject({ fileName: 'a.pdf' });
  });
});
