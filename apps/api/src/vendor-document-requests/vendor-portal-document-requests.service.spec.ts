import { Readable } from 'node:stream';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { VENDOR_DOC_REQUEST_REJECTED_MESSAGE } from '@fa/shared';
import type { FileStorageService } from '../common/file-storage.service.js';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { VendorPortalDocumentRequestsService } from './vendor-portal-document-requests.service.js';

const added = vi.hoisted(() => vi.fn());
vi.mock('./request-data.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./request-data.js')>()),
  addVersion: added,
}));

const vendor = { id: 'v1', verificationStatus: 'APPROVED' as const };
const NOW = new Date('2026-11-13T06:00:00Z');
const row = (over: Record<string, unknown> = {}) => ({
  id: 'r1',
  kind: 'PAN_CARD',
  label: 'PAN card',
  status: 'REQUESTED',
  createdAt: NOW,
  files: [],
  events: [],
  ...over,
});

function setup() {
  const tx = {
    vendorDocumentRequest: {
      findMany: vi.fn().mockResolvedValue([row()]),
      count: vi.fn().mockResolvedValue(1),
    },
  };
  const db = {
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    vendorDocumentRequest: { findFirst: vi.fn().mockResolvedValue(row()) },
    vendorDocumentRequestFile: { findFirst: vi.fn() },
  };
  const storage = { read: vi.fn() };
  const service = new VendorPortalDocumentRequestsService(
    db as unknown as PrismaService,
    storage as unknown as FileStorageService,
    {} as unknown as LimitsService,
  );
  return { service, db, tx, storage };
}

beforeEach(() => vi.clearAllMocks());

describe('list', () => {
  it('reads only the signed-in vendor requests and lets it upload while open', async () => {
    const { service, tx } = setup();
    const out = await service.list(vendor, { page: 1, pageSize: 10, status: 'REQUESTED' } as never);
    expect(tx.vendorDocumentRequest.findMany.mock.calls[0][0].where.AND).toEqual([
      { vendorId: 'v1' },
      { status: 'REQUESTED' },
    ]);
    expect(out.items[0].canUpload).toBe(true);
    expect(out.total).toBe(1);
  });

  it('applies no status filter by default and blocks upload when the review is rejected', async () => {
    const { service, tx } = setup();
    const out = await service.list(
      { ...vendor, verificationStatus: 'REJECTED' },
      { page: 1, pageSize: 10 } as never,
    );
    expect(tx.vendorDocumentRequest.findMany.mock.calls[0][0].where.AND).toEqual([{ vendorId: 'v1' }, {}]);
    expect(out.items[0].canUpload).toBe(false);
  });
});

describe('get', () => {
  it('is 404 for a request of another vendor (the scope is the session vendor id)', async () => {
    const { service, db } = setup();
    db.vendorDocumentRequest.findFirst.mockResolvedValue(null);
    await expect(service.get(vendor, 'r9')).rejects.toBeInstanceOf(NotFoundException);
    expect(db.vendorDocumentRequest.findFirst.mock.calls[0][0].where.AND).toEqual([
      { id: 'r9' },
      { vendorId: 'v1' },
    ]);
  });

  it('returns the request with its history', async () => {
    const { service } = setup();
    expect((await service.get(vendor, 'r1')).id).toBe('r1');
  });
});

describe('upload', () => {
  it('is refused with 409 when the review is rejected, before any lookup', async () => {
    const { service, db } = setup();
    await expect(
      service.upload({ ...vendor, verificationStatus: 'REJECTED' }, 'r1', undefined),
    ).rejects.toThrow(VENDOR_DOC_REQUEST_REJECTED_MESSAGE);
    expect(db.vendorDocumentRequest.findFirst).not.toHaveBeenCalled();
  });

  it('is 404 for a request that is not the vendor own, and stores nothing', async () => {
    const { service, db } = setup();
    db.vendorDocumentRequest.findFirst.mockResolvedValue(null);
    await expect(service.upload(vendor, 'r9', undefined)).rejects.toBeInstanceOf(NotFoundException);
    expect(added).not.toHaveBeenCalled();
  });

  it('adds the next version for the session vendor and returns the request', async () => {
    const { service } = setup();
    const file = { buffer: Buffer.alloc(1), size: 1, originalname: 'a.pdf' };
    const out = await service.upload(vendor, 'r1', file);
    expect(added.mock.calls[0][3]).toEqual({ id: 'r1', vendorId: 'v1' });
    expect(added.mock.calls[0][4]).toBe(file);
    expect(out.id).toBe('r1');
  });

  it('passes a conflict from the version rules to the vendor', async () => {
    const { service } = setup();
    added.mockRejectedValueOnce(new ConflictException('Your file is already with staff for review.'));
    await expect(service.upload(vendor, 'r1', undefined)).rejects.toThrow('already with staff');
  });
});

describe('file', () => {
  it('opens a file only of the vendor own request', async () => {
    const { service, db, storage } = setup();
    db.vendorDocumentRequest.findFirst.mockResolvedValue(null);
    await expect(service.file(vendor, 'r9', 'f1')).rejects.toBeInstanceOf(NotFoundException);
    db.vendorDocumentRequest.findFirst.mockResolvedValue({ id: 'r1' });
    db.vendorDocumentRequestFile.findFirst.mockResolvedValue({
      id: 'f1',
      key: 'k',
      fileName: 'a.pdf',
      mimeType: 'application/pdf',
    });
    storage.read.mockResolvedValue({ stream: Readable.from(['x']), size: 3 });
    expect(await service.file(vendor, 'r1', 'f1')).toMatchObject({ fileName: 'a.pdf', sizeBytes: 3 });
  });
});
