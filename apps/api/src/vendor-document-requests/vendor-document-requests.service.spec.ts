import { Readable } from 'node:stream';
import {
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  VENDOR_DOC_REQUEST_KIND_LABEL,
  VENDOR_DOC_REQUEST_MAX_COMMENTS,
  VENDOR_DOC_REQUEST_MAX_OPEN,
  VENDOR_DOC_REQUEST_REJECTED_MESSAGE,
} from '@fa/shared';
import type { FileStorageService } from '../common/file-storage.service.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { VendorDocumentsService } from '../vendors/vendor-documents.service.js';
import { VendorDocumentRequestsService } from './vendor-document-requests.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const boss = { id: 'boss', role: 'BOSS' as const, agencyId: AGENCY };
const manager = { id: 'mgr', role: 'MANAGER' as const, agencyId: AGENCY };
const tl = { id: 'tl', role: 'TL' as const, agencyId: AGENCY };
const V = 'v1';
const R = 'r1';
const NOW = new Date('2026-11-13T06:00:00Z');

const reqRow = (over: Record<string, unknown> = {}) => ({
  id: R, kind: 'OTHER', label: 'Cheque', status: 'SUBMITTED', createdAt: NOW,
  createdBy: { id: 'boss', name: 'Deepa' }, files: [], events: [], ...over,
});

function setup(lock: { status: string; fileCount?: number; label?: string; vendorId?: string } = { status: 'SUBMITTED' }) {
  const tx = {
    $queryRaw: vi.fn(async (strings: TemplateStringsArray) =>
      String(strings[0]).includes('"vendors"')
        ? [{ verificationStatus: 'APPROVED', name: 'V', code: 1, ownerId: 'mgr', agencyId: AGENCY }]
        : [{ fileCount: 1, label: 'Cheque', vendorId: V, ...lock }],
    ),
    vendorDocumentRequest: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue({ id: R }),
      update: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: vi.fn().mockResolvedValue({ kind: 'OTHER' }),
    },
    vendorDocumentRequestEvent: { findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0), create: vi.fn() },
  };
  const db = {
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    vendor: { findFirst: vi.fn().mockResolvedValue({ id: V, verificationStatus: 'APPROVED' }) },
    vendorDocumentRequest: { findFirst: vi.fn().mockResolvedValue(reqRow()), },
    vendorDocumentRequestFile: { findFirst: vi.fn() },
  };
  const storage = { read: vi.fn() };
  const documents = { verifyForAcceptedRequest: vi.fn() };
  const service = new VendorDocumentRequestsService(
    db as unknown as PrismaService,
    storage as unknown as FileStorageService,
    documents as unknown as VendorDocumentsService,
  );
  return { service, db, tx, storage, documents };
}

describe('list', () => {
  it('is 404 for a vendor outside the caller scope and never reads requests', async () => {
    const { service, db, tx } = setup();
    db.vendor.findFirst.mockResolvedValue(null);
    await expect(service.list(tl, V, { page: 1, pageSize: 10 } as never)).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.vendorDocumentRequest.findMany).not.toHaveBeenCalled();
  });

  it('reads archived vendors too (a read), binds the vendor and the caller scope, and lets only Owner and Manager act', async () => {
    const { service, db, tx } = setup();
    tx.vendorDocumentRequest.findMany.mockResolvedValue([reqRow()]);
    tx.vendorDocumentRequest.count.mockResolvedValue(1);
    const asTl = await service.list(tl, V, { page: 1, pageSize: 10, status: 'SUBMITTED' } as never);
    expect(db.vendor.findFirst.mock.calls[0][0].where.AND[2]).toEqual({});
    const where = tx.vendorDocumentRequest.findMany.mock.calls[0][0].where.AND;
    expect(where).toContainEqual({ vendorId: V });
    expect(where).toContainEqual({ status: 'SUBMITTED' });
    expect(asTl.items[0].canAct).toBe(false);
    const asBoss = await service.list(boss, V, { page: 1, pageSize: 10 } as never);
    expect(asBoss.items[0].canAct).toBe(true);
  });
});

describe('history', () => {
  it('lists the vendor events newest first, optionally of one request', async () => {
    const { service, tx } = setup();
    tx.vendorDocumentRequestEvent.findMany.mockResolvedValue([
      { id: 'e1', requestId: R, kind: 'COMMENTED', comment: 'hi', fileVersion: null, createdAt: NOW, actor: { id: 'boss', name: 'Deepa' }, request: { label: 'Cheque' } },
    ]);
    tx.vendorDocumentRequestEvent.count.mockResolvedValue(1);
    const out = await service.history(boss, V, { page: 1, pageSize: 10, requestId: R } as never);
    expect(tx.vendorDocumentRequestEvent.findMany.mock.calls[0][0].where).toEqual({ vendorId: V, requestId: R });
    expect(out.items[0]).toMatchObject({ requestLabel: 'Cheque', by: { name: 'Deepa' }, at: NOW.toISOString() });
    await service.history(boss, V, { page: 1, pageSize: 10 } as never);
    expect(tx.vendorDocumentRequestEvent.findMany.mock.calls[1][0].where).toEqual({ vendorId: V });
  });
});

describe('create', () => {
  it('asks for the document by its standard name and records a REQUESTED event by the caller', async () => {
    const { service, tx } = setup();
    await service.create(manager, V, { kind: 'PAN_CARD', comment: 'clear scan' } as never);
    const data = tx.vendorDocumentRequest.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ vendorId: V, kind: 'PAN_CARD', label: VENDOR_DOC_REQUEST_KIND_LABEL.PAN_CARD, createdById: 'mgr' });
    expect(data.events.create).toEqual({ vendorId: V, kind: 'REQUESTED', comment: 'clear scan', actorId: 'mgr' });
  });

  it('needs a name for the OTHER kind', async () => {
    const { service, db } = setup();
    await expect(service.create(boss, V, { kind: 'OTHER' } as never)).rejects.toThrow('Name the document you need.');
    expect(db.vendor.findFirst).not.toHaveBeenCalled();
    const ok = setup();
    await ok.service.create(boss, V, { kind: 'OTHER', label: 'Cheque' } as never);
    expect(ok.tx.vendorDocumentRequest.create.mock.calls[0][0].data.events.create.comment).toBeNull();
  });

  it('is 404 for a vendor outside scope or archived, 409 when the review is rejected', async () => {
    const a = setup();
    a.db.vendor.findFirst.mockResolvedValue(null);
    await expect(a.service.create(boss, V, { kind: 'PAN_CARD' } as never)).rejects.toBeInstanceOf(NotFoundException);
    expect(a.db.vendor.findFirst.mock.calls[0][0].where.AND[2]).toEqual({ archivedAt: null });
    const b = setup();
    b.db.vendor.findFirst.mockResolvedValue({ id: V, verificationStatus: 'REJECTED' });
    await expect(b.service.create(boss, V, { kind: 'PAN_CARD' } as never)).rejects.toThrow(VENDOR_DOC_REQUEST_REJECTED_MESSAGE);
  });

  it('is 409 past the open-request cap and for a second open request of the same kind', async () => {
    const a = setup();
    a.tx.vendorDocumentRequest.findMany.mockResolvedValue(Array.from({ length: VENDOR_DOC_REQUEST_MAX_OPEN }, () => ({ kind: 'OTHER' })));
    await expect(a.service.create(boss, V, { kind: 'OTHER', label: 'x' } as never)).rejects.toThrow(/at most/);
    const b = setup();
    b.tx.vendorDocumentRequest.findMany.mockResolvedValue([{ kind: 'PAN_CARD' }]);
    await expect(b.service.create(boss, V, { kind: 'PAN_CARD' } as never)).rejects.toThrow(/already open/);
    // two OTHER requests are allowed
    const c = setup();
    c.tx.vendorDocumentRequest.findMany.mockResolvedValue([{ kind: 'OTHER' }]);
    await expect(c.service.create(boss, V, { kind: 'OTHER', label: 'second' } as never)).resolves.toBeDefined();
  });

  it('turns a lost race on the one-open-per-kind index into the same 409 and rethrows other errors', async () => {
    const a = setup();
    a.tx.vendorDocumentRequest.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 't' }));
    await expect(a.service.create(boss, V, { kind: 'PAN_CARD' } as never)).rejects.toBeInstanceOf(ConflictException);
    const b = setup();
    b.tx.vendorDocumentRequest.create.mockRejectedValue(new Error('db'));
    await expect(b.service.create(boss, V, { kind: 'PAN_CARD' } as never)).rejects.toThrow('db');
  });
});

describe('steps', () => {
  it('is 404 when the request is not the vendor one in the caller scope', async () => {
    const { service, db, tx } = setup();
    db.vendorDocumentRequest.findFirst.mockResolvedValue(null);
    await expect(service.cancel(boss, V, R, null)).rejects.toThrow('This document request was not found.');
    expect(tx.vendorDocumentRequest.updateMany).not.toHaveBeenCalled();
  });

  it('is 404 when the locked request belongs to another vendor', async () => {
    const { service } = setup({ status: 'SUBMITTED', vendorId: 'other' });
    await expect(service.accept(boss, V, R, null)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('adds a comment to an open request and touches it, keeping the status', async () => {
    const { service, tx } = setup({ status: 'REQUESTED' });
    await service.comment(boss, V, R, 'Use the original');
    expect(tx.vendorDocumentRequestEvent.create.mock.calls[0][0].data).toEqual({ requestId: R, vendorId: V, kind: 'COMMENTED', comment: 'Use the original', actorId: 'boss' });
    expect(tx.vendorDocumentRequest.update).toHaveBeenCalled();
    expect(tx.vendorDocumentRequest.updateMany).not.toHaveBeenCalled();
  });

  it('refuses a comment on a closed request and past the comment cap', async () => {
    const closed = setup({ status: 'ACCEPTED' });
    await expect(closed.service.comment(boss, V, R, 'x')).rejects.toThrow('already closed');
    const capped = setup({ status: 'REQUESTED' });
    capped.tx.vendorDocumentRequestEvent.count.mockResolvedValue(VENDOR_DOC_REQUEST_MAX_COMMENTS);
    await expect(capped.service.comment(boss, V, R, 'x')).rejects.toThrow(/at most/);
    expect(capped.tx.vendorDocumentRequestEvent.create).not.toHaveBeenCalled();
  });

  it('sends a submitted file back for correction with the comment and the file version', async () => {
    const { service, tx } = setup({ status: 'SUBMITTED', fileCount: 2 });
    await service.requestCorrection(manager, V, R, 'blurry');
    expect(tx.vendorDocumentRequest.updateMany.mock.calls[0][0]).toEqual({ where: { id: R, status: 'SUBMITTED' }, data: { status: 'CORRECTION_NEEDED' } });
    expect(tx.vendorDocumentRequestEvent.create.mock.calls[0][0].data).toMatchObject({ kind: 'CORRECTION_REQUESTED', comment: 'blurry', fileVersion: 2, actorId: 'mgr' });
  });

  it('refuses a correction or acceptance when nothing is submitted', async () => {
    const a = setup({ status: 'REQUESTED' });
    await expect(a.service.requestCorrection(boss, V, R, 'x')).rejects.toThrow('There is no submitted file to decide on.');
    await expect(a.service.accept(boss, V, R, null)).rejects.toBeInstanceOf(ConflictException);
  });

  it('accepting a request of a kind that has no vendor document row verifies nothing', async () => {
    const { service, documents } = setup({ status: 'SUBMITTED' });
    await service.accept(boss, V, R, 'ok');
    expect(documents.verifyForAcceptedRequest).not.toHaveBeenCalled();
  });

  it.each([
    ['BANK_PROOF', 'BANK'],
    ['GST_CERTIFICATE', 'GST'],
    ['PAN_CARD', 'PAN'],
    ['AGREEMENT', 'AGREEMENT'],
  ])('accepting a %s request verifies the matching vendor document (%s) in the same transaction', async (kind, doc) => {
    const { service, documents, tx } = setup({ status: 'SUBMITTED', label: 'Label' });
    tx.vendorDocumentRequest.findUniqueOrThrow.mockResolvedValue({ kind });
    await service.accept(boss, V, R, null);
    expect(documents.verifyForAcceptedRequest).toHaveBeenCalledWith(tx, V, doc, 'boss', 'Request accepted: Label.');
  });

  it('cancels an open request, and refuses a closed one', async () => {
    const a = setup({ status: 'CORRECTION_NEEDED' });
    await a.service.cancel(boss, V, R, 'asked by mistake');
    expect(a.tx.vendorDocumentRequestEvent.create.mock.calls[0][0].data).toMatchObject({ kind: 'CANCELLED', comment: 'asked by mistake', fileVersion: null });
    const b = setup({ status: 'CANCELLED' });
    await expect(b.service.cancel(boss, V, R, null)).rejects.toThrow('already closed');
  });

  it('refuses every write on a vendor whose review is rejected', async () => {
    const { service, db } = setup();
    db.vendor.findFirst.mockResolvedValue({ id: V, verificationStatus: 'REJECTED' });
    await expect(service.cancel(boss, V, R, null)).rejects.toThrow(VENDOR_DOC_REQUEST_REJECTED_MESSAGE);
  });

  it('answers 404 when the request cannot be read back in scope', async () => {
    const { service, db } = setup({ status: 'REQUESTED' });
    db.vendorDocumentRequest.findFirst
      .mockResolvedValueOnce({ id: R })
      .mockResolvedValueOnce(null);
    await expect(service.comment(boss, V, R, 'x')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('file', () => {
  it('streams a file of a request the caller may see, and is 404 for a request outside scope', async () => {
    const { service, db, storage } = setup();
    db.vendorDocumentRequestFile.findFirst.mockResolvedValue({ id: 'f1', key: 'k', fileName: 'a.pdf', mimeType: 'application/pdf' });
    const stream = Readable.from(['x']);
    storage.read.mockResolvedValue({ stream, size: 5 });
    expect(await service.file(boss, V, R, 'f1')).toMatchObject({ fileName: 'a.pdf', sizeBytes: 5 });
    db.vendorDocumentRequest.findFirst.mockResolvedValue(null);
    await expect(service.file(boss, V, R, 'f1')).rejects.toBeInstanceOf(NotFoundException);
  });
});
