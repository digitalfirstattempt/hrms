import { Readable } from 'node:stream';
import {
  BadRequestException,
  ConflictException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  EMPLOYEE_DOCUMENT_MAX_BYTES,
  VENDOR_DOC_REQUEST_MAX_FILES,
  VENDOR_DOC_REQUEST_REJECTED_MESSAGE,
} from '@fa/shared';
import type { FileStorageService } from '../common/file-storage.service.js';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  FILE_NOT_FOUND,
  REQUEST_NOT_FOUND,
  addVersion,
  lockRequest,
  lockVendorOpen,
  openVersion,
  portalRequestResponse,
  recordStep,
  staffRequestResponse,
} from './request-data.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const NOW = new Date('2026-11-13T06:00:00Z');
const pdf = (size = 10) => ({
  buffer: Buffer.concat([Buffer.from('%PDF'), Buffer.alloc(Math.max(size - 4, 0), 1)]),
  size,
  originalname: 'Bank Proof.pdf',
});

const fileRow = { id: 'f1', version: 1, fileName: 'a.pdf', mimeType: 'application/pdf', sizeBytes: 10, createdAt: NOW };

describe('response builders', () => {
  it('shows staff the latest comment and lets them act only on an open request', () => {
    const row = {
      id: 'r1', kind: 'PAN_CARD', label: 'PAN card', status: 'SUBMITTED', createdAt: NOW,
      createdBy: { id: 'u', name: 'Deepa' }, files: [fileRow], events: [{ comment: 'please resend' }],
    };
    const out = staffRequestResponse(row as never, true);
    expect(out).toMatchObject({ latestComment: 'please resend', canAct: true, requestedBy: { name: 'Deepa' } });
    expect(out.files[0]).toEqual({ id: 'f1', version: 1, fileName: 'a.pdf', mimeType: 'application/pdf', sizeBytes: 10, uploadedAt: NOW.toISOString() });
    expect(staffRequestResponse({ ...row, status: 'ACCEPTED', events: [] } as never, true)).toMatchObject({ canAct: false, latestComment: null });
    expect(staffRequestResponse(row as never, false).canAct).toBe(false);
  });

  it('shows the vendor its history, marks its own events, and blocks upload for a rejected review or a closed request', () => {
    const row = {
      id: 'r1', kind: 'PAN_CARD', label: 'PAN card', status: 'CORRECTION_NEEDED', createdAt: NOW, files: [fileRow],
      events: [
        { id: 'e1', kind: 'REQUESTED', comment: null, fileVersion: null, actorId: 'staff', createdAt: NOW },
        { id: 'e2', kind: 'SUBMITTED', comment: null, fileVersion: 1, actorId: null, createdAt: NOW },
      ],
    };
    const out = portalRequestResponse(row as never, false);
    expect(out.history.map((h) => h.byVendor)).toEqual([false, true]);
    expect(out.canUpload).toBe(true);
    expect(portalRequestResponse(row as never, true).canUpload).toBe(false);
    expect(portalRequestResponse({ ...row, status: 'ACCEPTED' } as never, false).canUpload).toBe(false);
  });
});

describe('lockVendorOpen', () => {
  const tx = (rows: unknown[]) => ({ $queryRaw: vi.fn().mockResolvedValue(rows) });

  it('returns what a notice needs for a live vendor', async () => {
    const out = await lockVendorOpen(tx([{ verificationStatus: 'APPROVED', name: 'V', code: 3, ownerId: 'o', agencyId: AGENCY }]) as never, 'v1');
    expect(out).toEqual({ name: 'V', code: 3, ownerId: 'o', agencyId: AGENCY });
  });

  it('is 404 for a missing or archived vendor and 409 for a rejected review', async () => {
    await expect(lockVendorOpen(tx([]) as never, 'v1')).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      lockVendorOpen(tx([{ verificationStatus: 'REJECTED', name: 'V', code: 3, ownerId: 'o', agencyId: AGENCY }]) as never, 'v1'),
    ).rejects.toThrow(VENDOR_DOC_REQUEST_REJECTED_MESSAGE);
  });
});

describe('lockRequest', () => {
  it('is 404 for a missing request and for another vendor request', async () => {
    const mk = (rows: unknown[]) => ({ $queryRaw: vi.fn().mockResolvedValue(rows) }) as never;
    await expect(lockRequest(mk([]), 'r1', 'v1')).rejects.toThrow(REQUEST_NOT_FOUND);
    await expect(lockRequest(mk([{ status: 'REQUESTED', fileCount: 0, label: 'x', vendorId: 'other' }]), 'r1', 'v1')).rejects.toBeInstanceOf(NotFoundException);
    expect(await lockRequest(mk([{ status: 'REQUESTED', fileCount: 2, label: 'x', vendorId: 'v1' }]), 'r1', 'v1')).toEqual({ status: 'REQUESTED', fileCount: 2, label: 'x' });
  });
});

describe('recordStep', () => {
  const base = {
    requestId: 'r1', vendorId: 'v1', current: 'SUBMITTED' as const, from: ['SUBMITTED' as const],
    notAllowed: 'nope', to: 'ACCEPTED' as const, kind: 'ACCEPTED' as const, comment: 'ok', fileVersion: 1, actorId: 'u1',
  };
  const mk = (count = 1) => ({
    vendorDocumentRequest: { updateMany: vi.fn().mockResolvedValue({ count }) },
    vendorDocumentRequestEvent: { create: vi.fn() },
  });

  it('refuses a step from a status it does not allow, with the step sentence', async () => {
    const tx = mk();
    await expect(recordStep(tx as never, { ...base, current: 'ACCEPTED' })).rejects.toThrow('nope');
    expect(tx.vendorDocumentRequest.updateMany).not.toHaveBeenCalled();
  });

  it('moves the status with a guard on the status read and writes the history row', async () => {
    const tx = mk();
    await recordStep(tx as never, { ...base, data: { fileCount: 2 } });
    expect(tx.vendorDocumentRequest.updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', status: 'SUBMITTED' },
      data: { status: 'ACCEPTED', fileCount: 2 },
    });
    expect(tx.vendorDocumentRequestEvent.create.mock.calls[0][0].data).toEqual({
      requestId: 'r1', vendorId: 'v1', kind: 'ACCEPTED', comment: 'ok', fileVersion: 1, actorId: 'u1',
    });
  });

  it('is 409 and writes no history when the guarded update moved nothing', async () => {
    const tx = mk(0);
    await expect(recordStep(tx as never, base)).rejects.toBeInstanceOf(ConflictException);
    expect(tx.vendorDocumentRequestEvent.create).not.toHaveBeenCalled();
  });
});

describe('addVersion', () => {
  function setup(locked: { status: string; fileCount: number } = { status: 'REQUESTED', fileCount: 0 }) {
    const tx = {
      $queryRaw: vi
        .fn()
        .mockResolvedValueOnce([{ verificationStatus: 'APPROVED', name: 'Vend', code: 12, ownerId: 'mgr', agencyId: AGENCY }])
        .mockResolvedValueOnce([{ ...locked, label: 'PAN card', vendorId: 'v1' }]),
      vendorDocumentRequest: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      vendorDocumentRequestEvent: { create: vi.fn() },
      vendorDocumentRequestFile: { create: vi.fn() },
      user: { findMany: vi.fn().mockResolvedValue([{ id: 'mgr' }, { id: 'boss' }]) },
      notification: { findMany: vi.fn().mockResolvedValue([]), createMany: vi.fn().mockResolvedValue({ count: 2 }) },
    };
    const prisma = { $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) };
    const storage = { newKey: vi.fn().mockReturnValue('key-1'), write: vi.fn(), remove: vi.fn() };
    const limits = { assertWithin: vi.fn() };
    const run = (file: unknown) =>
      addVersion(prisma as unknown as PrismaService, storage as unknown as FileStorageService, limits as unknown as LimitsService, { id: 'r1', vendorId: 'v1' }, file as never);
    return { tx, storage, limits, run };
  }

  it('refuses a missing, empty, oversize or wrong-type file before anything is stored', async () => {
    const { run, storage } = setup();
    await expect(run(undefined)).rejects.toBeInstanceOf(BadRequestException);
    await expect(run({ ...pdf(), size: 0 })).rejects.toThrow('The file is empty.');
    await expect(run({ ...pdf(), size: EMPLOYEE_DOCUMENT_MAX_BYTES + 1 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(run({ buffer: Buffer.from('MZ....'), size: 6, originalname: 'x.pdf' })).rejects.toThrow('PDF, JPG or PNG');
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('stores the first file as SUBMITTED version 1, charges its size to storage and tells the vendor reviewers', async () => {
    const { run, tx, storage, limits } = setup();
    await run(pdf(10));
    expect(storage.write).toHaveBeenCalledWith('key-1', expect.any(Buffer));
    expect(limits.assertWithin).toHaveBeenCalledWith(tx, AGENCY, 'STORAGE_BYTES', 10);
    expect(tx.vendorDocumentRequest.updateMany.mock.calls[0][0]).toEqual({
      where: { id: 'r1', status: 'REQUESTED' },
      data: { status: 'SUBMITTED', fileCount: 1 },
    });
    expect(tx.vendorDocumentRequestEvent.create.mock.calls[0][0].data).toMatchObject({ kind: 'SUBMITTED', fileVersion: 1, actorId: null });
    expect(tx.vendorDocumentRequestFile.create.mock.calls[0][0].data).toMatchObject({ requestId: 'r1', version: 1, key: 'key-1', mimeType: 'application/pdf', sizeBytes: 10 });
    expect(tx.user.findMany.mock.calls[0][0].where).toMatchObject({ agencyId: AGENCY, archivedAt: null });
    const notices = tx.notification.createMany.mock.calls[0][0].data;
    expect(notices.map((n: { userId: string }) => n.userId)).toEqual(['mgr', 'boss']);
    expect(notices[0].message).toBe('Vend (VEN-0012) sent a file for PAN card.');
  });

  it('records a corrected file as RESUBMITTED and words the notice for a correction', async () => {
    const { run, tx } = setup({ status: 'CORRECTION_NEEDED', fileCount: 1 });
    await run(pdf());
    expect(tx.vendorDocumentRequestEvent.create.mock.calls[0][0].data).toMatchObject({ kind: 'RESUBMITTED', fileVersion: 2 });
    expect(tx.notification.createMany.mock.calls[0][0].data[0].message).toContain('sent a corrected file');
  });

  it('does not tell a person who still has an unread notice about this vendor', async () => {
    const { run, tx } = setup();
    tx.notification.findMany.mockResolvedValue([{ userId: 'boss' }]);
    await run(pdf());
    expect(tx.notification.createMany.mock.calls[0][0].data.map((n: { userId: string }) => n.userId)).toEqual(['mgr']);
  });

  it('removes the stored file when the request refuses it (too many versions, already submitted, closed, storage full)', async () => {
    const full = setup({ status: 'CORRECTION_NEEDED', fileCount: VENDOR_DOC_REQUEST_MAX_FILES });
    await expect(full.run(pdf())).rejects.toBeInstanceOf(ConflictException);
    expect(full.storage.remove).toHaveBeenCalledWith('key-1');

    const submitted = setup({ status: 'SUBMITTED', fileCount: 1 });
    await expect(submitted.run(pdf())).rejects.toThrow('already with staff');

    const closed = setup({ status: 'ACCEPTED', fileCount: 1 });
    await expect(closed.run(pdf())).rejects.toThrow('This request is closed');
    expect(closed.tx.vendorDocumentRequestFile.create).not.toHaveBeenCalled();

    const storage = setup();
    storage.limits.assertWithin.mockRejectedValue(new Error('Storage is full.'));
    await expect(storage.run(pdf())).rejects.toThrow('Storage is full.');
    expect(storage.storage.remove).toHaveBeenCalledWith('key-1');
  });
});

describe('openVersion', () => {
  const mk = (row: unknown, opened: unknown) => ({
    prisma: { vendorDocumentRequestFile: { findFirst: vi.fn().mockResolvedValue(row) } } as unknown as PrismaService,
    storage: { read: vi.fn().mockResolvedValue(opened) } as unknown as FileStorageService,
  });

  it('is 404 for a file of another request and for a stored file that is gone (logged, never the key)', async () => {
    const err = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const a = mk(null, null);
    await expect(openVersion(a.prisma, a.storage, 'r1', 'f1')).rejects.toThrow(FILE_NOT_FOUND);
    expect(vi.mocked(a.prisma.vendorDocumentRequestFile.findFirst).mock.calls[0][0]).toMatchObject({ where: { id: 'f1', requestId: 'r1' } });
    const b = mk({ id: 'f1', key: 'secret-key', fileName: 'a.pdf', mimeType: 'application/pdf' }, null);
    await expect(openVersion(b.prisma, b.storage, 'r1', 'f1')).rejects.toBeInstanceOf(NotFoundException);
    expect(String(err.mock.calls[0][0])).not.toContain('secret-key');
    err.mockRestore();
  });

  it('streams the file with its stored name and type', async () => {
    const stream = Readable.from(['x']);
    const a = mk({ id: 'f1', key: 'k', fileName: 'a.pdf', mimeType: 'application/pdf' }, { stream, size: 9 });
    expect(await openVersion(a.prisma, a.storage, 'r1', 'f1')).toEqual({ stream, fileName: 'a.pdf', mimeType: 'application/pdf', sizeBytes: 9 });
  });
});
