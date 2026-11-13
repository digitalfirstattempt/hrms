import { Readable } from 'node:stream';
import { ConflictException, NotFoundException } from '@nestjs/common';
import type { FileStorageService } from '../common/file-storage.service.js';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { VendorTicketsService } from './vendor-tickets.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const boss = { id: 'boss', role: 'BOSS' as const, agencyId: AGENCY };
const accounts = { id: 'acc', role: 'ACCOUNTS' as const, agencyId: AGENCY };
const NOW = new Date('2026-11-13T06:00:00Z');

const row = (over: Record<string, unknown> = {}) => ({
  id: 't1', code: 1, kind: 'PAYOUT', status: 'OPEN', subject: 's', description: 'd', createdAt: NOW, resolutionNote: null, resolvedAt: null,
  vendor: { id: 'v1', code: 1, name: 'V' }, candidate: null, payout: null, resolvedBy: null, evidence: [], changes: [], ...over,
});

function setup(lockStatus = 'OPEN') {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ status: lockStatus }]),
    vendorTicket: {
      findMany: vi.fn().mockResolvedValue([row()]),
      count: vi.fn().mockResolvedValue(1),
      findFirst: vi.fn().mockResolvedValue({ id: 't1' }),
      update: vi.fn(),
    },
    vendorTicketChange: { create: vi.fn() },
  };
  const db = {
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    vendorTicket: { findFirst: vi.fn().mockResolvedValue(row()) },
    vendorTicketEvidence: { findFirst: vi.fn() },
  };
  const storage = { read: vi.fn() };
  const service = new VendorTicketsService(db as unknown as PrismaService, storage as unknown as FileStorageService, {} as unknown as LimitsService);
  return { service, db, tx, storage };
}

describe('list', () => {
  it('searches subject, vendor and candidate, applies every filter and lets Accounts act', async () => {
    const { service, tx } = setup();
    const out = await service.list(accounts, { page: 1, pageSize: 10, status: 'OPEN', kind: 'PAYOUT', vendorId: 'v1', q: 'late' } as never);
    const and = tx.vendorTicket.findMany.mock.calls[0][0].where.AND;
    expect(and).toContainEqual({ status: 'OPEN' });
    expect(and).toContainEqual({ kind: 'PAYOUT' });
    expect(and).toContainEqual({ vendorId: 'v1' });
    expect(and.at(-1).OR).toHaveLength(3);
    expect(out.items[0].canAct).toBe(true);
    expect(out.total).toBe(1);
  });

  it('applies only the role scope when no filter is given', async () => {
    const { service, tx } = setup();
    await service.list(boss, { page: 1, pageSize: 10 } as never);
    expect(tx.vendorTicket.findMany.mock.calls[0][0].where.AND).toHaveLength(1);
  });
});

describe('get', () => {
  it('is 404 for a ticket outside the caller scope', async () => {
    const { service, db } = setup();
    db.vendorTicket.findFirst.mockResolvedValue(null);
    await expect(service.get(boss, 't1')).rejects.toThrow('This ticket was not found.');
    expect(await setup().service.get(boss, 't1')).toMatchObject({ id: 't1' });
  });
});

describe('review', () => {
  it('takes an open ticket into review and logs the step with the note and the person', async () => {
    const { service, tx } = setup('OPEN');
    await service.review(boss, 't1', { note: 'looking' } as never);
    expect(tx.vendorTicket.update).toHaveBeenCalledWith({ where: { id: 't1' }, data: { status: 'IN_REVIEW' } });
    expect(tx.vendorTicketChange.create.mock.calls[0][0].data).toEqual({ ticketId: 't1', fromStatus: 'OPEN', toStatus: 'IN_REVIEW', note: 'looking', changedById: 'boss' });
    await service.review(boss, 't1', {} as never);
    expect(tx.vendorTicketChange.create.mock.calls[1][0].data.note).toBeNull();
  });

  it('refuses a ticket that is not open (409) and one that left the caller scope after the lock (404)', async () => {
    const a = setup('IN_REVIEW');
    await expect(a.service.review(boss, 't1', {} as never)).rejects.toThrow('Only an open ticket');
    expect(a.tx.vendorTicket.update).not.toHaveBeenCalled();
    const b = setup('OPEN');
    b.tx.vendorTicket.findFirst.mockResolvedValue(null);
    await expect(b.service.review(boss, 't1', {} as never)).rejects.toBeInstanceOf(NotFoundException);
    expect(b.tx.vendorTicket.update).not.toHaveBeenCalled();
  });

  it('is 404 before any lock for a ticket outside scope', async () => {
    const { service, db, tx } = setup();
    db.vendorTicket.findFirst.mockResolvedValue(null);
    await expect(service.review(boss, 't1', {} as never)).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });
});

describe('resolve', () => {
  it.each(['OPEN', 'IN_REVIEW'])('decides a %s ticket with the note and the decider and logs the change', async (from) => {
    const { service, tx } = setup(from);
    await service.resolve(boss, 't1', { outcome: 'REJECTED', note: 'not ours' } as never);
    const data = tx.vendorTicket.update.mock.calls[0][0].data;
    expect(data).toMatchObject({ status: 'REJECTED', resolutionNote: 'not ours', resolvedById: 'boss' });
    expect(data.resolvedAt).toBeInstanceOf(Date);
    expect(tx.vendorTicketChange.create.mock.calls[0][0].data).toMatchObject({ fromStatus: from, toStatus: 'REJECTED', note: 'not ours' });
  });

  it('refuses to decide a ticket twice (a decided ticket is final)', async () => {
    const { service, tx } = setup('RESOLVED');
    await expect(service.resolve(boss, 't1', { outcome: 'RESOLVED', note: 'x' } as never)).rejects.toBeInstanceOf(ConflictException);
    expect(tx.vendorTicket.update).not.toHaveBeenCalled();
  });
});

describe('evidence', () => {
  it('is 404 for a ticket outside scope on upload and download', async () => {
    const { service, db } = setup();
    db.vendorTicket.findFirst.mockResolvedValue(null);
    await expect(service.addEvidence(boss, 't1', undefined)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.evidence(boss, 't1', 'e1')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('streams evidence of a visible ticket', async () => {
    const { service, db, storage } = setup();
    db.vendorTicketEvidence.findFirst.mockResolvedValue({ id: 'e1', key: 'k', fileName: 'a.pdf', mimeType: 'application/pdf' });
    storage.read.mockResolvedValue({ stream: Readable.from(['x']), size: 2 });
    expect(await service.evidence(boss, 't1', 'e1')).toMatchObject({ fileName: 'a.pdf', sizeBytes: 2 });
  });

  it('refuses an upload with no file with a 400 (the shared rule) for a visible ticket', async () => {
    const { service } = setup();
    await expect(service.addEvidence(boss, 't1', undefined)).rejects.toThrow('Choose a file to upload.');
  });
});
