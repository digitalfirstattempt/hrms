import { Readable } from 'node:stream';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { FileStorageService } from '../common/file-storage.service.js';
import { Prisma } from '../generated/prisma/client.js';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { VendorPortalTicketsService } from './vendor-portal-tickets.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const vendor = { id: 'v1', agencyId: AGENCY, name: 'Vend One', ownerId: 'mgr' };
const NOW = new Date('2026-11-13T06:00:00Z');

const row = (over: Record<string, unknown> = {}) => ({
  id: 't1', code: 7, kind: 'SUBMISSION', status: 'OPEN', subject: 'Where is my candidate', description: 'd', createdAt: NOW,
  resolutionNote: null, resolvedAt: null, vendor: { id: 'v1', code: 1, name: 'Vend One' },
  candidate: { id: 'c1', code: 5, name: 'Deepa' }, payout: null, resolvedBy: null, evidence: [], changes: [], ...over,
});

function setup() {
  const tx = {
    vendorTicket: { findMany: vi.fn().mockResolvedValue([row()]), count: vi.fn().mockResolvedValue(1), create: vi.fn().mockResolvedValue({ id: 't1', code: 7 }) },
    user: { findMany: vi.fn().mockResolvedValue([{ id: 'boss' }, { id: 'mgr' }]) },
    notification: { createMany: vi.fn().mockResolvedValue({ count: 2 }) },
  };
  const db = {
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    vendorTicket: { findFirst: vi.fn().mockResolvedValue(row()) },
    vendorTicketEvidence: { findFirst: vi.fn() },
    candidate: { findFirst: vi.fn().mockResolvedValue({ id: 'c1', name: 'Deepa' }) },
    vendorPayout: { findFirst: vi.fn().mockResolvedValue({ id: 'p1', joining: { submission: { candidate: { name: 'Deepa' } } } }) },
  };
  const storage = { read: vi.fn() };
  const service = new VendorPortalTicketsService(db as unknown as PrismaService, storage as unknown as FileStorageService, {} as unknown as LimitsService);
  return { service, db, tx, storage };
}

describe('list', () => {
  it('reads only the signed-in vendor tickets, with optional status and subject search', async () => {
    const { service, tx } = setup();
    const out = await service.list(vendor, { page: 1, pageSize: 10, status: 'OPEN', q: 'where' } as never);
    const and = tx.vendorTicket.findMany.mock.calls[0][0].where.AND;
    expect(and[0]).toEqual({ vendorId: 'v1' });
    expect(and).toContainEqual({ status: 'OPEN' });
    expect(and).toContainEqual({ subject: { contains: 'where', mode: 'insensitive' } });
    expect(out.items[0]).not.toHaveProperty('vendor');
    await service.list(vendor, { page: 1, pageSize: 10 } as never);
    expect(tx.vendorTicket.findMany.mock.calls[1][0].where.AND).toEqual([{ vendorId: 'v1' }]);
  });
});

describe('get', () => {
  it("is 404 for another vendor's ticket", async () => {
    const { service, db } = setup();
    db.vendorTicket.findFirst.mockResolvedValue(null);
    await expect(service.get(vendor, 't9')).rejects.toThrow('This ticket was not found.');
    expect(db.vendorTicket.findFirst.mock.calls[0][0].where.AND).toEqual([{ id: 't9' }, { vendorId: 'v1' }]);
  });
});

describe('raise', () => {
  const submission = { kind: 'SUBMISSION', candidateId: 'c1', subject: 'Status?', description: 'Please tell me' } as never;
  const payout = { kind: 'PAYOUT', payoutId: 'p1', subject: 'Late payout', description: 'x' } as never;

  it('needs the candidate for a submission ticket, and never a payout with it', async () => {
    const { service } = setup();
    await expect(service.raise(vendor, { ...(submission as object), candidateId: undefined } as never)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.raise(vendor, { ...(submission as object), payoutId: 'p1' } as never)).rejects.toThrow('Choose the candidate');
  });

  it('needs the payout for a payout ticket, and never a candidate with it', async () => {
    const { service } = setup();
    await expect(service.raise(vendor, { ...(payout as object), payoutId: undefined } as never)).rejects.toThrow('Choose the payout');
    await expect(service.raise(vendor, { ...(payout as object), candidateId: 'c1' } as never)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('is 404 for a candidate or a payout that is not the vendor own, found through the vendor-wide scope', async () => {
    const a = setup();
    a.db.candidate.findFirst.mockResolvedValue(null);
    await expect(a.service.raise(vendor, submission)).rejects.toThrow('This candidate was not found.');
    expect(a.db.candidate.findFirst.mock.calls[0][0].where.AND[2]).toEqual({ archivedAt: null });
    const b = setup();
    b.db.vendorPayout.findFirst.mockResolvedValue(null);
    await expect(b.service.raise(vendor, payout)).rejects.toThrow('This payout was not found.');
  });

  it('opens a submission ticket with a first OPEN step, tells the Owner and the vendor manager, and never Accounts', async () => {
    const { service, tx } = setup();
    await service.raise(vendor, submission);
    expect(tx.vendorTicket.create.mock.calls[0][0].data).toEqual({
      vendorId: 'v1', kind: 'SUBMISSION', candidateId: 'c1', subject: 'Status?', description: 'Please tell me',
      changes: { create: { fromStatus: null, toStatus: 'OPEN' } },
    });
    const or = tx.user.findMany.mock.calls[0][0].where.OR;
    expect(or).toEqual([{ role: 'BOSS' }, { id: 'mgr' }]);
    expect(tx.user.findMany.mock.calls[0][0].where).toMatchObject({ agencyId: AGENCY, archivedAt: null });
    const notices = tx.notification.createMany.mock.calls[0][0].data;
    expect(notices[0].message).toBe('Vend One raised a submission ticket (VTK-0007) about Deepa: Status?');
  });

  it('opens a payout ticket and also tells Accounts', async () => {
    const { service, tx } = setup();
    await service.raise(vendor, payout);
    expect(tx.vendorTicket.create.mock.calls[0][0].data).toMatchObject({ kind: 'PAYOUT', payoutId: 'p1' });
    expect(tx.user.findMany.mock.calls[0][0].where.OR).toContainEqual({ role: 'ACCOUNTS' });
  });

  it('answers a second open ticket on the same subject with a plain 409 and rethrows other errors', async () => {
    const a = setup();
    a.tx.vendorTicket.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 't' }));
    await expect(a.service.raise(vendor, submission)).rejects.toThrow('already an open ticket about this candidate');
    const b = setup();
    b.tx.vendorTicket.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 't' }));
    await expect(b.service.raise(vendor, payout)).rejects.toThrow('about this payout');
    await expect(b.service.raise(vendor, payout)).rejects.toBeInstanceOf(ConflictException);
    const c = setup();
    c.tx.vendorTicket.create.mockRejectedValue(new Error('db'));
    await expect(c.service.raise(vendor, submission)).rejects.toThrow('db');
  });
});

describe('evidence', () => {
  it("is 404 for another vendor's ticket and stores nothing", async () => {
    const { service, db } = setup();
    db.vendorTicket.findFirst.mockResolvedValue(null);
    await expect(service.addEvidence(vendor, 't9', undefined)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.evidence(vendor, 't9', 'e1')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses a missing file for its own ticket and streams its own evidence', async () => {
    const { service, db, storage } = setup();
    await expect(service.addEvidence(vendor, 't1', undefined)).rejects.toThrow('Choose a file to upload.');
    db.vendorTicketEvidence.findFirst.mockResolvedValue({ id: 'e1', key: 'k', fileName: 'a.pdf', mimeType: 'application/pdf' });
    storage.read.mockResolvedValue({ stream: Readable.from(['x']), size: 2 });
    expect(await service.evidence(vendor, 't1', 'e1')).toMatchObject({ fileName: 'a.pdf' });
  });
});
