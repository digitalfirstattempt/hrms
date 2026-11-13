import type { ReadStream } from 'node:fs';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { FileStorageService } from '../common/file-storage.service.js';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { VendorAgreementFileService } from './vendor-agreement-file.service.js';

const VENDOR = '00000000-0000-4000-8000-0000000000a1';
const AGREEMENT = '00000000-0000-4000-8000-0000000000b1';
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
    $queryRaw: vi
      .fn()
      .mockResolvedValue([
        { pdfKey: null, pdfSizeBytes: null, voidedAt: null },
      ]),
    vendorCommercialAgreement: {
      update: vi.fn().mockResolvedValue({}),
    },
  };
  const prisma = {
    vendor: { findFirst: vi.fn().mockResolvedValue({ id: VENDOR }) },
    vendorCommercialAgreement: {
      findFirst: vi.fn().mockResolvedValue({ voidedAt: null }),
    },
    $transaction: vi.fn((fn: (c: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  const storage = {
    newKey: vi.fn().mockReturnValue('new-key.pdf'),
    write: vi.fn().mockResolvedValue(undefined),
    read: vi.fn(),
    remove: vi.fn().mockResolvedValue(undefined),
  };
  const limits = { assertWithin: vi.fn().mockResolvedValue(undefined) };
  return {
    tx,
    prisma,
    storage,
    limits,
    service: new VendorAgreementFileService(
      prisma as unknown as PrismaService,
      storage as unknown as FileStorageService,
      limits as unknown as LimitsService,
    ),
  };
}

describe('VendorAgreementFileService', () => {
  describe('upload', () => {
    it('is a 404 outside the vendor scope', async () => {
      const { service, prisma } = setup();
      prisma.vendor.findFirst.mockResolvedValue(null);
      await expect(
        service.upload(owner, VENDOR, AGREEMENT, pdf()),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('is a 404 for an unknown version', async () => {
      const { service, prisma } = setup();
      prisma.vendorCommercialAgreement.findFirst.mockResolvedValue(null);
      await expect(
        service.upload(owner, VENDOR, AGREEMENT, pdf()),
      ).rejects.toThrow(/version was not found/);
    });

    it('refuses a voided version', async () => {
      const { service, prisma } = setup();
      prisma.vendorCommercialAgreement.findFirst.mockResolvedValue({
        voidedAt: new Date(),
      });
      await expect(
        service.upload(owner, VENDOR, AGREEMENT, pdf()),
      ).rejects.toThrow(/voided version/);
    });

    it.each([
      ['no file', undefined, /Choose the signed/],
      ['an empty file', pdf({ size: 0 }), /is empty/],
      ['a file over 2 MB', pdf({ size: 2 * 1024 * 1024 + 1 }), /2 MB|large/i],
      ['a Word file', pdf({ originalname: 'a.docx' }), /must be a PDF/],
    ])('refuses %s', async (_label, file, message) => {
      const { service, storage } = setup();
      await expect(
        service.upload(owner, VENDOR, AGREEMENT, file),
      ).rejects.toThrow(message);
      expect(storage.write).not.toHaveBeenCalled();
    });

    it('stores the file and returns its details', async () => {
      const { service, storage, tx, limits } = setup();
      const out = await service.upload(owner, VENDOR, AGREEMENT, pdf());
      expect(storage.write).toHaveBeenCalledWith(
        'new-key.pdf',
        expect.any(Buffer),
      );
      expect(out.fileName).toBe('Signed Agreement.pdf');
      expect(limits.assertWithin).toHaveBeenCalledWith(
        tx,
        owner.agencyId,
        'STORAGE_BYTES',
        14,
      );
      expect(storage.remove).not.toHaveBeenCalled();
    });

    it('counts only the growth against the storage limit and removes the replaced file', async () => {
      const { service, storage, tx, limits } = setup();
      tx.$queryRaw.mockResolvedValue([
        { pdfKey: 'old.pdf', pdfSizeBytes: 10, voidedAt: null },
      ]);
      await service.upload(owner, VENDOR, AGREEMENT, pdf());
      expect(limits.assertWithin.mock.calls[0]?.[3]).toBe(4);
      expect(storage.remove).toHaveBeenCalledWith('old.pdf');
    });

    it('survives a failure to delete the replaced file', async () => {
      const { service, storage, tx } = setup();
      tx.$queryRaw.mockResolvedValue([
        { pdfKey: 'old.pdf', pdfSizeBytes: 10, voidedAt: null },
      ]);
      storage.remove.mockRejectedValue(new Error('disk'));
      await expect(
        service.upload(owner, VENDOR, AGREEMENT, pdf()),
      ).resolves.toBeDefined();
    });

    it('removes the new file when the row is gone or voided under the lock', async () => {
      const a = setup();
      a.tx.$queryRaw.mockResolvedValue([]);
      await expect(
        a.service.upload(owner, VENDOR, AGREEMENT, pdf()),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(a.storage.remove).toHaveBeenCalledWith('new-key.pdf');

      const b = setup();
      b.tx.$queryRaw.mockResolvedValue([
        { pdfKey: null, pdfSizeBytes: null, voidedAt: new Date() },
      ]);
      await expect(
        b.service.upload(owner, VENDOR, AGREEMENT, pdf()),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(b.storage.remove).toHaveBeenCalledWith('new-key.pdf');
    });

    it('removes the new file when the storage limit is over', async () => {
      const { service, storage, limits } = setup();
      limits.assertWithin.mockRejectedValue(new Error('limit'));
      await expect(
        service.upload(owner, VENDOR, AGREEMENT, pdf()),
      ).rejects.toThrow('limit');
      expect(storage.remove).toHaveBeenCalledWith('new-key.pdf');
    });
  });

  describe('download', () => {
    it('is a 404 outside scope or for an unknown version', async () => {
      const { service, prisma } = setup();
      prisma.vendor.findFirst.mockResolvedValue(null);
      await expect(
        service.download(owner, VENDOR, AGREEMENT),
      ).rejects.toBeInstanceOf(NotFoundException);
      prisma.vendor.findFirst.mockResolvedValue({ id: VENDOR });
      prisma.vendorCommercialAgreement.findFirst.mockResolvedValue(null);
      await expect(service.download(owner, VENDOR, AGREEMENT)).rejects.toThrow(
        /version was not found/,
      );
    });

    it('streams the stored file', async () => {
      const { service, prisma, storage } = setup();
      const stream = {} as ReadStream;
      prisma.vendorCommercialAgreement.findFirst.mockResolvedValue({
        pdfKey: 'k.pdf',
        pdfFileName: 'a.pdf',
        pdfMimeType: 'application/pdf',
      });
      storage.read.mockResolvedValue({ stream, size: 9 });
      expect(await service.download(owner, VENDOR, AGREEMENT)).toEqual({
        stream,
        fileName: 'a.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 9,
      });
    });
  });

  describe('open', () => {
    it('is a 404 for a version with no PDF', async () => {
      const { service } = setup();
      await expect(
        service.open({ pdfKey: null, pdfFileName: null, pdfMimeType: null }),
      ).rejects.toThrow(/no signed PDF/);
    });

    it('refuses an unknown stored type', async () => {
      const { service } = setup();
      await expect(
        service.open({
          pdfKey: 'k',
          pdfFileName: 'a',
          pdfMimeType: 'text/plain',
        }),
      ).rejects.toThrow(/unknown file type/);
    });

    it('is a 404 when the file is missing from storage', async () => {
      const { service, storage } = setup();
      storage.read.mockResolvedValue(null);
      await expect(
        service.open({
          pdfKey: 'k',
          pdfFileName: 'a',
          pdfMimeType: 'application/pdf',
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
