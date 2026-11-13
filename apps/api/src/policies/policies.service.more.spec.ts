import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';

const created = vi.hoisted(() => vi.fn());
vi.mock('../common/create-notifications.js', () => ({ createNotifications: created }));
const audience = vi.hoisted(() => vi.fn());
vi.mock('../common/notification-audience.js', () => ({ audienceIds: audience }));

import { PoliciesService } from './policies.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const boss = { id: 'boss', name: 'Owner', role: 'BOSS' as const, agencyId: AGENCY };
const recruiter = { id: 'rec', name: 'Deepa', role: 'RECRUITER' as const, agencyId: AGENCY };
const NOW = new Date('2026-11-13T06:00:00Z');

const row = (over: Record<string, unknown> = {}) => ({
  id: 'p1', title: 'Leave', body: 'Text', version: 2, createdBy: { id: 'boss', name: 'Owner' }, createdAt: NOW, updatedAt: NOW, archivedAt: null,
  acknowledgements: [{ version: 2, createdAt: NOW }], ...over,
});

function setup() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ title: 'Leave', body: 'Text', version: 2 }]),
    policy: { create: vi.fn().mockResolvedValue(row({ version: 1 })), update: vi.fn().mockResolvedValue(row({ version: 3 })) },
    policyChange: { create: vi.fn() },
  };
  const db = {
    $transaction: vi.fn(async (arg: unknown) => (typeof arg === 'function' ? (arg as (t: unknown) => unknown)(tx) : Promise.all(arg as Promise<unknown>[]))),
    policy: { findMany: vi.fn().mockResolvedValue([row()]), count: vi.fn().mockResolvedValue(1), findFirst: vi.fn().mockResolvedValue({ id: 'p1', version: 2 }), updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    policyAcknowledgement: { createMany: vi.fn() },
    policyChange: { findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0) },
    user: { count: vi.fn().mockResolvedValue(3), findMany: vi.fn().mockResolvedValue([{ id: 'u1', name: 'Asha' }]) },
  };
  return { service: new PoliciesService(db as unknown as PrismaService), db, tx };
}

beforeEach(() => {
  created.mockClear();
  audience.mockReset().mockResolvedValue(['u1', 'u2']);
});

describe('list', () => {
  it("lists live policies of the caller agency, searched by title or text, with the caller's own tick and the pending count only for managers", async () => {
    const { service, db } = setup();
    db.policy.findMany.mockResolvedValue([row(), row({ id: 'p2', acknowledgements: [{ version: 1, createdAt: NOW }] })]);
    const out = await service.list(boss, { page: 1, pageSize: 10, q: 'leave' } as never);
    const and = db.policy.findMany.mock.calls[0][0].where.AND;
    expect(and).toContainEqual({ archivedAt: null });
    expect(and).toContainEqual({ createdBy: { agencyId: AGENCY } });
    expect(and.at(-1).OR).toHaveLength(2);
    expect(out.items[0]).toMatchObject({ acknowledgedAt: NOW.toISOString(), pendingCount: 3 });
    expect(out.items[1].acknowledgedAt).toBeNull();
    const r = await service.list(recruiter, { page: 1, pageSize: 10 } as never);
    expect(r.items[0].pendingCount).toBeNull();
    expect(db.user.count).toHaveBeenCalledTimes(2);
  });
});

describe('publish', () => {
  it('writes version 1 with its first log row and tells the people who report up to the author', async () => {
    const { service, tx } = setup();
    await service.publish(boss, { title: 'Leave', body: 'Text' } as never);
    expect(tx.policy.create.mock.calls[0][0].data).toEqual({ title: 'Leave', body: 'Text', createdById: 'boss' });
    expect(tx.policyChange.create.mock.calls[0][0].data).toMatchObject({ fromVersion: null, toVersion: 1, changedById: 'boss' });
    const rows = created.mock.calls[0][1];
    expect(rows.map((r: { userId: string }) => r.userId)).toEqual(['u1', 'u2']);
    expect(rows[0]).toMatchObject({ kind: 'POLICY_PUBLISHED', message: 'Owner published a policy: Leave. Please read it and confirm.' });
  });
});

describe('revise', () => {
  const dto = { title: 'Leave', body: 'New text', version: 2 } as never;

  it('is 404 for a policy that is gone, archived or of another agency, with the lock bound to the agency', async () => {
    const { service, tx } = setup();
    tx.$queryRaw.mockResolvedValue([]);
    await expect(service.revise(boss, 'p9', dto)).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.$queryRaw.mock.calls[0].includes(AGENCY)).toBe(true);
  });

  it('is 409 when edited from an older version and 400 when nothing changed', async () => {
    const a = setup();
    await expect(a.service.revise(boss, 'p1', { title: 'Leave', body: 'x', version: 1 } as never)).rejects.toThrow('was revised');
    await expect(a.service.revise(boss, 'p1', { title: 'Leave', body: 'x', version: 1 } as never)).rejects.toBeInstanceOf(ConflictException);
    const b = setup();
    await expect(b.service.revise(boss, 'p1', { title: 'Leave', body: 'Text', version: 2 } as never)).rejects.toBeInstanceOf(BadRequestException);
    expect(b.tx.policy.update).not.toHaveBeenCalled();
  });

  it('publishes the next version, logs from and to, and asks everyone to confirm again', async () => {
    const { service, tx } = setup();
    await service.revise(boss, 'p1', dto);
    expect(tx.policy.update.mock.calls[0][0].data).toEqual({ title: 'Leave', body: 'New text', version: 3 });
    expect(tx.policyChange.create.mock.calls[0][0].data).toMatchObject({ fromVersion: 2, toVersion: 3 });
    expect(created.mock.calls[0][1][0].message).toBe('Owner published version 3 of Leave. Please read it and confirm again.');
    await service.revise(boss, 'p1', { title: 'New title', body: 'Text', version: 2 } as never);
    expect(tx.policy.update).toHaveBeenCalledTimes(2);
  });
});

describe('acknowledge, archive, pending, changes', () => {
  it('acknowledges only the version on screen, once, and is 404 or 409 otherwise', async () => {
    const { service, db } = setup();
    db.policy.findFirst.mockResolvedValueOnce({ version: 2 }).mockResolvedValue(row());
    await service.acknowledge(recruiter, 'p1', { version: 2 } as never);
    expect(db.policyAcknowledgement.createMany).toHaveBeenCalledWith({ data: [{ policyId: 'p1', userId: 'rec', version: 2 }], skipDuplicates: true });
    db.policy.findFirst.mockResolvedValueOnce({ version: 3 });
    await expect(service.acknowledge(recruiter, 'p1', { version: 2 } as never)).rejects.toBeInstanceOf(ConflictException);
    db.policy.findFirst.mockResolvedValueOnce(null);
    await expect(service.acknowledge(recruiter, 'p1', { version: 2 } as never)).rejects.toThrow('This policy was not found.');
    expect(db.policyAcknowledgement.createMany).toHaveBeenCalledTimes(1);
  });

  it('archives by stamping the time within the caller agency, 404 when nothing matched, and re-reads the archived policy', async () => {
    const { service, db } = setup();
    db.policy.findFirst.mockResolvedValue(row({ archivedAt: NOW }));
    const out = await service.archive(boss, 'p1');
    expect(db.policy.updateMany.mock.calls[0][0]).toEqual({ where: { id: 'p1', archivedAt: null, createdBy: { agencyId: AGENCY } }, data: { archivedAt: expect.any(Date) } });
    expect(out.archivedAt).toBe(NOW.toISOString());
    db.policy.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.archive(boss, 'p9')).rejects.toBeInstanceOf(NotFoundException);
    db.policy.updateMany.mockResolvedValue({ count: 1 });
    db.policy.findFirst.mockResolvedValue(null);
    await expect(service.archive(boss, 'p1')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('lists who still owes the current version, active people in the caller audience only', async () => {
    const { service, db } = setup();
    const out = await service.pending(boss, 'p1', { page: 1, pageSize: 10 } as never);
    const and = db.user.findMany.mock.calls[0][0].where.AND;
    expect(and[1]).toEqual({ archivedAt: null });
    expect(and[2]).toEqual({ policyAcknowledgements: { none: { policyId: 'p1', version: 2 } } });
    expect(out.items).toEqual([{ id: 'u1', name: 'Asha' }]);
    db.policy.findFirst.mockResolvedValue(null);
    await expect(service.pending(boss, 'p9', { page: 1, pageSize: 10 } as never)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('reads the version log newest first, also of an archived policy, and 404 outside the agency', async () => {
    const { service, db } = setup();
    db.policyChange.findMany.mockResolvedValue([{ id: 'c1', fromVersion: 1, toVersion: 2, title: 'Leave', body: 'x', changedBy: { id: 'boss', name: 'Owner' }, createdAt: NOW }]);
    const out = await service.changes(boss, 'p1', { page: 1, pageSize: 10 } as never);
    expect(db.policy.findFirst.mock.calls[0][0].where).toEqual({ id: 'p1', createdBy: { agencyId: AGENCY } });
    expect(out.items[0].createdAt).toBe(NOW.toISOString());
    db.policy.findFirst.mockResolvedValue(null);
    await expect(service.changes(boss, 'p9', { page: 1, pageSize: 10 } as never)).rejects.toBeInstanceOf(NotFoundException);
  });
});
