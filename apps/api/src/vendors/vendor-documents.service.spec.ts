import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { VENDOR_DOCUMENT_KINDS } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { VendorDocumentsService } from './vendor-documents.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const boss = { id: 'boss', role: 'BOSS' as const, agencyId: AGENCY };
const manager = { id: 'mgr', role: 'MANAGER' as const, agencyId: AGENCY };
// 13 Nov 2026, 11:30 in India.
const NOW = new Date('2026-11-13T06:00:00Z');
const day = (d: string) => new Date(`${d}T00:00:00Z`);

const doc = (over: Record<string, unknown> = {}) => ({
  id: 'd1', kind: 'GST', reviewIntervalDays: 90, expiresOn: null, changeReportedOn: null, dueOn: day('2027-01-01'),
  lastVerifiedAt: null, verifiedBy: null, vendor: { createdAt: new Date('2026-10-01T00:00:00Z') }, ...over,
});

function setup() {
  const db = {
    $transaction: vi.fn(async (arg: unknown) =>
      typeof arg === 'function' ? (arg as (t: unknown) => unknown)(db) : Promise.all(arg as Promise<unknown>[]),
    ),
    $queryRaw: vi.fn(),
    vendor: { findFirst: vi.fn().mockResolvedValue({ id: 'v1' }), findUniqueOrThrow: vi.fn().mockResolvedValue({ createdAt: new Date('2026-10-01T00:00:00Z') }) },
    vendorDocument: {
      createMany: vi.fn(), findMany: vi.fn().mockResolvedValue([]), findUniqueOrThrow: vi.fn().mockResolvedValue(doc()), update: vi.fn(),
    },
    vendorDocumentEvent: { findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0), create: vi.fn() },
  };
  return { service: new VendorDocumentsService(db as unknown as PrismaService), db };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe('ensure', () => {
  it('writes the four document rows a vendor should have, each due one default interval after the vendor was added, skipping any that exist', async () => {
    const { service, db } = setup();
    await service.ensure(db as never, 'v1');
    const arg = db.vendorDocument.createMany.mock.calls[0][0];
    expect(arg.skipDuplicates).toBe(true);
    expect(arg.data.map((d: { kind: string }) => d.kind)).toEqual([...VENDOR_DOCUMENT_KINDS]);
    expect(arg.data.every((d: { vendorId: string; dueOn: Date }) => d.vendorId === 'v1' && d.dueOn > day('2026-10-01'))).toBe(true);
  });
});

describe('list', () => {
  it('is 404 for a vendor outside the caller scope', async () => {
    const { service, db } = setup();
    db.vendor.findFirst.mockResolvedValue(null);
    await expect(service.list(manager, 'v1')).rejects.toThrow('This vendor was not found.');
    expect(db.vendorDocument.createMany).not.toHaveBeenCalled();
  });

  it('reads archived vendors too (a read), returns documents in the fixed order and none for a missing row', async () => {
    const { service, db } = setup();
    db.vendorDocument.findMany.mockResolvedValue([doc({ id: 'd2', kind: 'PAN' }), doc({ id: 'd1', kind: 'BANK' })]);
    const out = await service.list(boss, 'v1');
    expect(db.vendor.findFirst.mock.calls[0][0].where.AND).toHaveLength(2);
    expect(out.map((o) => o.kind)).toEqual(VENDOR_DOCUMENT_KINDS.filter((k) => k === 'BANK' || k === 'PAN'));
    expect(out[0]).toMatchObject({ dueOn: '2027-01-01', expiresOn: null, lastVerifiedAt: null, verifiedBy: null });
  });

  it('marks a document whose expiry passed as expired and renders a verification time', async () => {
    const { service, db } = setup();
    db.vendorDocument.findMany.mockResolvedValue([doc({ kind: 'BANK', expiresOn: day('2026-11-01'), lastVerifiedAt: NOW, verifiedBy: { id: 'u', name: 'Deepa' } })]);
    const out = await service.list(boss, 'v1');
    expect(out[0].state).toBe('EXPIRED');
    expect(out[0].lastVerifiedAt).toBe(NOW.toISOString());
    expect(out[0].verifiedBy).toEqual({ id: 'u', name: 'Deepa' });
  });
});

describe('events', () => {
  it('lists the vendor document history newest first behind the scope check', async () => {
    const { service, db } = setup();
    db.vendorDocumentEvent.findMany.mockResolvedValue([
      { id: 'e1', kind: 'VERIFIED', dueOn: day('2027-02-01'), note: 'ok', createdAt: NOW, document: { kind: 'GST' }, changedBy: { id: 'u', name: 'Deepa' } },
    ]);
    db.vendorDocumentEvent.count.mockResolvedValue(1);
    const out = await service.events(boss, 'v1', { page: 1, pageSize: 10 } as never);
    expect(db.vendorDocumentEvent.findMany.mock.calls[0][0].where).toEqual({ document: { vendorId: 'v1' } });
    expect(out.items[0]).toMatchObject({ documentKind: 'GST', dueOn: '2027-02-01', createdAt: NOW.toISOString() });
    db.vendor.findFirst.mockResolvedValue(null);
    await expect(service.events(boss, 'v1', { page: 1, pageSize: 10 } as never)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('verify', () => {
  it('is 404 for an archived or out-of-scope vendor and writes nothing', async () => {
    const { service, db } = setup();
    db.vendor.findFirst.mockResolvedValue(null);
    await expect(service.verify(manager, 'v1', 'GST', {} as never)).rejects.toBeInstanceOf(NotFoundException);
    expect(db.vendor.findFirst.mock.calls[0][0].where.AND[1]).toEqual({ archivedAt: null });
    expect(db.vendorDocument.update).not.toHaveBeenCalled();
  });

  it('restarts the clock today, clears a reported change, records who and logs it', async () => {
    const { service, db } = setup();
    db.vendorDocument.findUniqueOrThrow.mockResolvedValue(doc({ changeReportedOn: day('2026-11-10') }));
    await service.verify(boss, 'v1', 'GST', { note: 'checked certificate' } as never);
    const data = db.vendorDocument.update.mock.calls[0][0].data;
    expect(data).toMatchObject({ verifiedById: 'boss', changeReportedOn: null });
    expect(data.lastVerifiedAt).toEqual(NOW);
    expect(data.dueOn).toEqual(day('2027-02-11'));
    expect(db.vendorDocumentEvent.create.mock.calls[0][0].data).toMatchObject({ documentId: 'd1', kind: 'VERIFIED', note: 'checked certificate', changedById: 'boss' });
  });

  it('refuses to verify a document that has expired and tells the user to set a new expiry date', async () => {
    const { service, db } = setup();
    db.vendorDocument.findUniqueOrThrow.mockResolvedValue(doc({ expiresOn: day('2026-11-12') }));
    await expect(service.verify(boss, 'v1', 'GST', {} as never)).rejects.toThrow('Set a new expiry date');
    await expect(service.verify(boss, 'v1', 'GST', {} as never)).rejects.toBeInstanceOf(ConflictException);
    expect(db.vendorDocument.update).not.toHaveBeenCalled();
  });

  it('verifies a document that expires today, because it has not yet expired', async () => {
    const { service, db } = setup();
    db.vendorDocument.findUniqueOrThrow.mockResolvedValue(doc({ expiresOn: day('2026-11-13') }));
    await service.verify(boss, 'v1', 'GST', {} as never);
    expect(db.vendorDocument.update).toHaveBeenCalledOnce();
  });
});

describe('verifyForAcceptedRequest', () => {
  it('locks the document row, restarts the clock and logs the note of the accepted request', async () => {
    const { service, db } = setup();
    await service.verifyForAcceptedRequest(db as never, 'v1', 'PAN', 'u1', 'Request accepted: PAN card.');
    expect(db.$queryRaw).toHaveBeenCalledOnce();
    expect(db.vendorDocument.update.mock.calls[0][0].data.verifiedById).toBe('u1');
    expect(db.vendorDocumentEvent.create.mock.calls[0][0].data).toMatchObject({ kind: 'VERIFIED', note: 'Request accepted: PAN card.' });
  });

  it('leaves an expired document as it is', async () => {
    const { service, db } = setup();
    db.vendorDocument.findUniqueOrThrow.mockResolvedValue(doc({ expiresOn: day('2026-01-01') }));
    await service.verifyForAcceptedRequest(db as never, 'v1', 'PAN', 'u1', 'x');
    expect(db.vendorDocument.update).not.toHaveBeenCalled();
  });
});

describe('reportChange and flagChanged', () => {
  it('makes the document due today and logs a CHANGED event', async () => {
    const { service, db } = setup();
    await service.reportChange(manager, 'v1', 'BANK', { note: 'new account' } as never);
    expect(db.vendorDocument.update.mock.calls[0][0].data).toEqual({ changeReportedOn: day('2026-11-13'), dueOn: day('2026-11-13') });
    expect(db.vendorDocumentEvent.create.mock.calls[0][0].data).toMatchObject({ kind: 'CHANGED', note: 'new account', changedById: 'mgr' });
  });

  it('flags a change in the caller transaction without a scope lookup', async () => {
    const { service, db } = setup();
    await service.flagChanged(db as never, 'v1', 'GST', 'u9', 'GSTIN changed');
    expect(db.vendor.findFirst).not.toHaveBeenCalled();
    expect(db.vendorDocumentEvent.create.mock.calls[0][0].data).toMatchObject({ kind: 'CHANGED', note: 'GSTIN changed', changedById: 'u9' });
  });
});

describe('setSchedule', () => {
  it('needs an interval, an expiry or both', async () => {
    const { service, db } = setup();
    await expect(service.setSchedule(boss, 'v1', 'GST', {} as never)).rejects.toBeInstanceOf(BadRequestException);
    expect(db.vendor.findFirst).not.toHaveBeenCalled();
  });

  it('changes the interval only, keeping the expiry, and logs the new schedule in words', async () => {
    const { service, db } = setup();
    db.vendorDocument.findUniqueOrThrow.mockResolvedValue(doc({ expiresOn: day('2027-06-30') }));
    await service.setSchedule(boss, 'v1', 'GST', { reviewIntervalDays: 30 } as never);
    expect(db.vendorDocument.update.mock.calls[0][0].data).toMatchObject({ reviewIntervalDays: 30, expiresOn: day('2027-06-30') });
    expect(db.vendorDocumentEvent.create.mock.calls[0][0].data).toMatchObject({ kind: 'SCHEDULED', note: 'Every 30 days, expires 2027-06-30.' });
  });

  it('sets or clears the expiry date and keeps the interval', async () => {
    const { service, db } = setup();
    await service.setSchedule(boss, 'v1', 'GST', { expiresOn: '2027-03-01' } as never);
    expect(db.vendorDocument.update.mock.calls[0][0].data).toMatchObject({ reviewIntervalDays: 90, expiresOn: day('2027-03-01') });
    await service.setSchedule(boss, 'v1', 'GST', { expiresOn: null } as never);
    expect(db.vendorDocument.update.mock.calls[1][0].data.expiresOn).toBeNull();
    expect(db.vendorDocumentEvent.create.mock.calls[1][0].data.note).toBe('Every 90 days, no expiry.');
  });
});
