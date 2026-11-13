import { Readable } from 'node:stream';
import { BadRequestException, ConflictException, Logger, NotFoundException } from '@nestjs/common';
import { EMPLOYEE_DOCUMENT_MAX_BYTES, SUPPORT_REQUEST_EVIDENCE_MAX } from '@fa/shared';
import type { FileStorageService } from '../common/file-storage.service.js';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  SUPPORT_EVIDENCE_NOT_FOUND,
  addSupportEvidence,
  openSupportEvidence,
} from './support-evidence.js';

const pdf = (size = 10) => ({
  buffer: Buffer.concat([Buffer.from('%PDF'), Buffer.alloc(Math.max(size - 4, 0), 1)]),
  size,
  originalname: 'Screenshot.pdf',
});

function setup(status = 'OPEN', held = 0) {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ status, assignedToId: null }]),
    supportRequestEvidence: { count: vi.fn().mockResolvedValue(held), create: vi.fn() },
    supportRequest: { findUniqueOrThrow: vi.fn().mockResolvedValue({ agencyId: 'ag-1' }) },
  };
  const prisma = { $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) };
  const storage = { newKey: vi.fn().mockReturnValue('k1'), write: vi.fn(), remove: vi.fn() };
  const limits = { assertWithin: vi.fn() };
  const run = (file: unknown, byAgency = true) =>
    addSupportEvidence(prisma as unknown as PrismaService, storage as unknown as FileStorageService, limits as unknown as LimitsService, 's1', file as never, { id: 'u1', byAgency });
  return { tx, storage, limits, run };
}

describe('addSupportEvidence', () => {
  it('refuses a missing, empty, oversize or wrong-type file before storing it', async () => {
    const { run, storage } = setup();
    await expect(run(undefined)).rejects.toBeInstanceOf(BadRequestException);
    await expect(run({ ...pdf(), size: 0 })).rejects.toThrow('The file is empty.');
    await expect(run({ ...pdf(), size: EMPLOYEE_DOCUMENT_MAX_BYTES + 1 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(run({ buffer: Buffer.from('MZ....'), size: 6, originalname: 'a.pdf' })).rejects.toThrow('PDF, JPG or PNG');
    expect(storage.write).not.toHaveBeenCalled();
  });

  it("charges the agency's own file to its storage quota", async () => {
    const { run, tx, limits } = setup();
    await run(pdf(10), true);
    expect(limits.assertWithin).toHaveBeenCalledWith(tx, 'ag-1', 'STORAGE_BYTES', 10);
    expect(tx.supportRequestEvidence.create.mock.calls[0][0].data).toMatchObject({ requestId: 's1', key: 'k1', uploadedById: 'u1', byAgency: true, sizeBytes: 10 });
  });

  it("does not charge the platform's own file to the agency quota", async () => {
    const { run, tx, limits } = setup();
    await run(pdf(10), false);
    expect(limits.assertWithin).not.toHaveBeenCalled();
    expect(tx.supportRequest.findUniqueOrThrow).not.toHaveBeenCalled();
    expect(tx.supportRequestEvidence.create.mock.calls[0][0].data.byAgency).toBe(false);
  });

  it.each([
    ['a closed request', 'CLOSED', 0, /closed/],
    ['a request at the file cap', 'OPEN', SUPPORT_REQUEST_EVIDENCE_MAX, /at most/],
  ])('refuses a file on %s and removes the stored file', async (_n, status, held, message) => {
    const { run, storage, tx } = setup(status, held);
    await expect(run(pdf())).rejects.toThrow(message);
    await expect(run(pdf())).rejects.toBeInstanceOf(ConflictException);
    expect(storage.remove).toHaveBeenCalledWith('k1');
    expect(tx.supportRequestEvidence.create).not.toHaveBeenCalled();
  });

  it('removes the stored file when the agency storage is full', async () => {
    const { run, storage, limits } = setup();
    limits.assertWithin.mockRejectedValue(new Error('Storage is full.'));
    await expect(run(pdf())).rejects.toThrow('Storage is full.');
    expect(storage.remove).toHaveBeenCalledWith('k1');
  });
});

describe('openSupportEvidence', () => {
  const mk = (row: unknown, opened: unknown) => ({
    prisma: { supportRequestEvidence: { findFirst: vi.fn().mockResolvedValue(row) } } as unknown as PrismaService,
    storage: { read: vi.fn().mockResolvedValue(opened) } as unknown as FileStorageService,
  });

  it('is 404 for a file of another request and for a stored file that is gone (logged without the key)', async () => {
    const err = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const a = mk(null, null);
    await expect(openSupportEvidence(a.prisma, a.storage, 's1', 'e1')).rejects.toThrow(SUPPORT_EVIDENCE_NOT_FOUND);
    expect(vi.mocked(a.prisma.supportRequestEvidence.findFirst).mock.calls[0][0]).toMatchObject({ where: { id: 'e1', requestId: 's1' } });
    const b = mk({ id: 'e1', key: 'secret-key', fileName: 'a.pdf', mimeType: 'application/pdf' }, null);
    await expect(openSupportEvidence(b.prisma, b.storage, 's1', 'e1')).rejects.toBeInstanceOf(NotFoundException);
    expect(String(err.mock.calls[0][0])).not.toContain('secret-key');
    err.mockRestore();
  });

  it('streams the stored file', async () => {
    const stream = Readable.from(['x']);
    const a = mk({ id: 'e1', key: 'k', fileName: 'a.pdf', mimeType: 'application/pdf' }, { stream, size: 4 });
    expect(await openSupportEvidence(a.prisma, a.storage, 's1', 'e1')).toEqual({ stream, fileName: 'a.pdf', mimeType: 'application/pdf', sizeBytes: 4 });
  });
});
