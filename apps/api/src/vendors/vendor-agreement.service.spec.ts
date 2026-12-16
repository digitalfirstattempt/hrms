import type { ReadStream } from 'node:fs';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { FileStorageService } from '../common/file-storage.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { VendorDocumentsService } from './vendor-documents.service.js';
import { VendorAgreementService } from './vendor-agreement.service.js';

const VENDOR = '00000000-0000-4000-8000-0000000000a1';
const owner = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: '00000000-0000-4000-8000-000000000001',
  role: 'BOSS' as const,
};

const pdf = (over: Partial<{ originalname: string; size: number }> = {}) => {
  const buffer = Buffer.from('%PDF-1.7\n%%EOF');
  return {
    originalname: 'Signed Agreement.pdf',
    size: buffer.length,
    buffer,
    ...over,
  };
};

function setup() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ agreementKey: null }]),
    vendor: { update: vi.fn().mockResolvedValue({}) },
  };
  const prisma = {
    vendor: { findFirst: vi.fn().mockResolvedValue({ id: VENDOR }) },
    sensitiveRead: { create: vi.fn().mockResolvedValue({}) },
    $transaction: vi.fn((fn: (c: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  const storage = {
    newKey: vi.fn().mockReturnValue('new-key.pdf'),
    write: vi.fn().mockResolvedValue(undefined),
    read: vi.fn(),
    remove: vi.fn().mockResolvedValue(undefined),
  };
  const documents = { flagChanged: vi.fn().mockResolvedValue(undefined) };
  return {
    tx,
    prisma,
    storage,
    documents,
    service: new VendorAgreementService(
      prisma as unknown as PrismaService,
      storage as unknown as FileStorageService,
      documents as unknown as VendorDocumentsService,
      { assertWithin: vi.fn().mockResolvedValue(undefined) } as never,
    ),
  };
}

describe('VendorAgreementService.upload', () => {
  it('makes the agreement document due for review in the same transaction (D-250)', async () => {
    const { tx, documents, service } = setup();
    await service.upload(owner, VENDOR, pdf());
    expect(documents.flagChanged).toHaveBeenCalledWith(
      tx,
      VENDOR,
      'AGREEMENT',
      owner.id,
      expect.stringContaining('Signed Agreement.pdf'),
    );
  });

  it('writes the file, switches the row and returns the metadata', async () => {
    const { tx, storage, service } = setup();
    const res = await service.upload(owner, VENDOR, pdf());
    expect(res).toMatchObject({
      fileName: 'Signed Agreement.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 14,
    });
    expect(Number.isNaN(Date.parse(res.uploadedAt))).toBe(false);
    expect(storage.write).toHaveBeenCalledWith(
      'new-key.pdf',
      expect.any(Buffer),
    );
    expect(tx.vendor.update).toHaveBeenCalledWith({
      where: { id: VENDOR },
      data: expect.objectContaining({
        agreementKey: 'new-key.pdf',
        agreementMimeType: 'application/pdf',
      }) as unknown,
    });
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('deletes the file it replaced once the row points at the new one', async () => {
    const { tx, storage, service } = setup();
    tx.$queryRaw.mockResolvedValue([{ agreementKey: 'old-key.pdf' }]);
    await service.upload(owner, VENDOR, pdf());
    expect(storage.remove).toHaveBeenCalledWith('old-key.pdf');
  });

  it('still succeeds when the old file cannot be deleted', async () => {
    const { tx, storage, service } = setup();
    tx.$queryRaw.mockResolvedValue([{ agreementKey: 'old-key.pdf' }]);
    storage.remove.mockRejectedValue(new Error('disk busy'));
    await expect(service.upload(owner, VENDOR, pdf())).resolves.toBeDefined();
  });

  it('is a 404 for a missing, archived or out-of-scope vendor, before the file is looked at', async () => {
    const { prisma, storage, service } = setup();
    prisma.vendor.findFirst.mockResolvedValue(null);
    await expect(
      service.upload(owner, VENDOR, undefined),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(storage.write).not.toHaveBeenCalled();
    const where = prisma.vendor.findFirst.mock.calls[0]?.[0] as {
      where: { AND: unknown[] };
    };
    expect(where.where.AND).toContainEqual({ archivedAt: null });
  });

  it.each([
    ['no file', undefined, 'Choose the signed agreement'],
    ['an empty file', pdf({ size: 0 }), 'is empty'],
    ['a file over 2 MB', pdf({ size: 2 * 1024 * 1024 + 1 }), '2 MB or smaller'],
    [
      'a Word file',
      pdf({ originalname: 'agreement.docx' }),
      'must be a PDF file',
    ],
    [
      'a PDF name with other bytes',
      {
        originalname: 'agreement.pdf',
        size: 5,
        buffer: Buffer.from('hello'),
      },
      'must be a PDF file',
    ],
  ])('refuses %s (400) and writes nothing', async (_name, file, message) => {
    const { storage, service } = setup();
    const result = service.upload(owner, VENDOR, file);
    await expect(result).rejects.toBeInstanceOf(BadRequestException);
    await expect(result).rejects.toThrow(message);
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('removes the new file when the row is gone under the lock', async () => {
    const { tx, storage, service } = setup();
    tx.$queryRaw.mockResolvedValue([]);
    await expect(service.upload(owner, VENDOR, pdf())).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(storage.remove).toHaveBeenCalledWith('new-key.pdf');
    expect(tx.vendor.update).not.toHaveBeenCalled();
  });

  it('removes the new file and rethrows when the update fails', async () => {
    const { tx, storage, service } = setup();
    const boom = new Error('db down');
    tx.vendor.update.mockRejectedValue(boom);
    await expect(service.upload(owner, VENDOR, pdf())).rejects.toBe(boom);
    expect(storage.remove).toHaveBeenCalledWith('new-key.pdf');
  });

  it('rethrows the original error when removing the new file also fails', async () => {
    const { tx, storage, service } = setup();
    const boom = new Error('db down');
    tx.vendor.update.mockRejectedValue(boom);
    storage.remove.mockRejectedValue(new Error('disk busy'));
    await expect(service.upload(owner, VENDOR, pdf())).rejects.toBe(boom);
  });
});

describe('VendorAgreementService.download', () => {
  const row = {
    agreementKey: 'k.pdf',
    agreementFileName: 'Signed Agreement.pdf',
    agreementMimeType: 'application/pdf',
  };

  it('streams the stored agreement, archived vendors included', async () => {
    const { prisma, storage, service } = setup();
    const stream = {} as ReadStream;
    prisma.vendor.findFirst.mockResolvedValue(row);
    storage.read.mockResolvedValue({ stream, size: 99 });
    await expect(service.download(owner, VENDOR)).resolves.toEqual({
      stream,
      fileName: 'Signed Agreement.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 99,
    });
    const where = prisma.vendor.findFirst.mock.calls[0]?.[0] as {
      where: { AND: unknown[] };
    };
    expect(where.where.AND).not.toContainEqual({ archivedAt: null });
  });

  it('destroys the opened stream and rethrows when the read cannot be recorded', async () => {
    const { prisma, storage, service } = setup();
    const destroy = vi.fn();
    const boom = new Error('audit down');
    prisma.vendor.findFirst.mockResolvedValue(row);
    storage.read.mockResolvedValue({
      stream: { destroy } as unknown as ReadStream,
      size: 99,
    });
    prisma.sensitiveRead.create.mockRejectedValue(boom);
    await expect(service.download(owner, VENDOR)).rejects.toBe(boom);
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('records one VENDOR_AGREEMENT read naming the vendor (T-2211f, D-22211f)', async () => {
    const { prisma, storage, service } = setup();
    prisma.vendor.findFirst.mockResolvedValue(row);
    storage.read.mockResolvedValue({ stream: {} as ReadStream, size: 99 });
    await service.download(owner, VENDOR);
    expect(prisma.sensitiveRead.create).toHaveBeenCalledTimes(1);
    expect(prisma.sensitiveRead.create).toHaveBeenCalledWith({
      data: {
        kind: 'VENDOR_AGREEMENT',
        actorId: owner.id,
        recordId: null,
        vendorId: VENDOR,
      },
    });
  });

  it('is a 404 for a vendor outside the scope', async () => {
    const { prisma, service } = setup();
    prisma.vendor.findFirst.mockResolvedValue(null);
    await expect(service.download(owner, VENDOR)).rejects.toThrow(
      'This vendor was not found.',
    );
    expect(prisma.sensitiveRead.create).not.toHaveBeenCalled();
  });

  it.each([
    { ...row, agreementKey: null },
    { ...row, agreementFileName: null },
    { ...row, agreementMimeType: null },
  ])('is a 404 when the vendor has no agreement yet', async (vendor) => {
    const { prisma, service } = setup();
    prisma.vendor.findFirst.mockResolvedValue(vendor);
    await expect(service.download(owner, VENDOR)).rejects.toThrow(
      'This vendor has no agreement yet.',
    );
  });

  it('fails loudly on a stored type the service does not know', async () => {
    const { prisma, service } = setup();
    prisma.vendor.findFirst.mockResolvedValue({
      ...row,
      agreementMimeType: 'application/zip',
    });
    await expect(service.download(owner, VENDOR)).rejects.toThrow(
      'unknown agreement type',
    );
  });

  it('is a 404 when the row points at a file that is gone', async () => {
    const { prisma, storage, service } = setup();
    prisma.vendor.findFirst.mockResolvedValue(row);
    storage.read.mockResolvedValue(null);
    await expect(service.download(owner, VENDOR)).rejects.toThrow(
      'This vendor has no agreement yet.',
    );
    expect(prisma.sensitiveRead.create).not.toHaveBeenCalled();
  });
});
