import { Logger, NotFoundException } from '@nestjs/common';
import type { ReadStream } from 'node:fs';
import type { Role } from '@fa/shared';
import type { UploadedResume } from '../candidates/resume-file.js';
import type { FileStorageService } from '../common/file-storage.service.js';
import { recordSensitiveRead } from '../common/sensitive-read.js';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AGREEMENT_MAX_BYTES } from './agreement-file.js';
import { AGREEMENT_TOO_LARGE } from './agreement-upload.interceptor.js';
import { VendorAgreementFileService } from './vendor-agreement-file.service.js';

vi.mock('../common/sensitive-read.js', () => ({
  recordSensitiveRead: vi.fn().mockResolvedValue(undefined),
}));

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const VENDOR = '00000000-0000-4000-8000-0000000000a1';
const AGREEMENT = '00000000-0000-4000-8000-0000000000d1';
const as = (role: Role) => ({ agencyId: AGENCY, id: ME, role });
const NOW = new Date('2026-12-06T05:00:00.000Z');
const NEW_KEY = 'new-key.pdf';

const pdf = (over: Partial<UploadedResume> = {}): UploadedResume => {
  const buffer = Buffer.from('%PDF-1.4 signed agreement');
  return {
    originalname: 'Signed Agreement.pdf',
    size: buffer.length,
    buffer,
    ...over,
  };
};

function build(
  opts: {
    vendorFound?: boolean;
    version?: { voidedAt: Date | null } | null;
    locked?: {
      pdfKey: string | null;
      pdfSizeBytes: number | null;
      voidedAt: Date | null;
    } | null;
  } = {},
) {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue(
      opts.locked === null
        ? []
        : [
            opts.locked ?? {
              pdfKey: null,
              pdfSizeBytes: null,
              voidedAt: null,
            },
          ],
    ),
    vendorCommercialAgreement: { update: vi.fn().mockResolvedValue({}) },
  };
  const prisma = {
    vendor: {
      findFirst: vi
        .fn()
        .mockResolvedValue(opts.vendorFound === false ? null : { id: VENDOR }),
    },
    vendorCommercialAgreement: {
      findFirst: vi
        .fn()
        .mockResolvedValue(
          opts.version === undefined ? { voidedAt: null } : opts.version,
        ),
    },
    $transaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) =>
      fn(tx),
    ),
  };
  const storage = {
    newKey: vi.fn().mockReturnValue(NEW_KEY),
    write: vi.fn().mockResolvedValue(undefined),
    remove: vi.fn().mockResolvedValue(undefined),
    read: vi.fn(),
  };
  const limits = { assertWithin: vi.fn().mockResolvedValue(undefined) };
  const service = new VendorAgreementFileService(
    prisma as unknown as PrismaService,
    storage as unknown as FileStorageService,
    limits as unknown as LimitsService,
  );
  return { service, prisma, tx, storage, limits };
}

beforeEach(() => {
  vi.mocked(recordSensitiveRead).mockReset().mockResolvedValue(undefined);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe('VendorAgreementFileService.upload', () => {
  it('404s an out-of-scope vendor (live vendors only) before touching storage', async () => {
    const { service, prisma, storage } = build({ vendorFound: false });
    await expect(
      service.upload(as('MANAGER'), VENDOR, AGREEMENT, pdf()),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.vendor.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [{ id: VENDOR }, { ownerId: ME }, { archivedAt: null }],
      },
      select: { id: true },
    });
    expect(storage.newKey).not.toHaveBeenCalled();
    expect(storage.write).not.toHaveBeenCalled();
    expect(prisma.vendorCommercialAgreement.findFirst).not.toHaveBeenCalled();
  });

  it('404s a version of another vendor (looked up by id and vendor)', async () => {
    const { service, prisma, storage } = build({ version: null });
    await expect(
      service.upload(as('BOSS'), VENDOR, AGREEMENT, pdf()),
    ).rejects.toThrow('This agreement version was not found.');
    expect(prisma.vendorCommercialAgreement.findFirst).toHaveBeenCalledWith({
      where: { id: AGREEMENT, vendorId: VENDOR },
      select: { voidedAt: true },
    });
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('400s a voided version before it checks the file', async () => {
    const { service, storage } = build({ version: { voidedAt: NOW } });
    await expect(
      service.upload(as('BOSS'), VENDOR, AGREEMENT, undefined),
    ).rejects.toThrow('A voided version cannot take a signed PDF.');
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('400s a missing file and an empty file', async () => {
    const a = build();
    await expect(
      a.service.upload(as('BOSS'), VENDOR, AGREEMENT, undefined),
    ).rejects.toThrow('Choose the signed agreement to upload.');
    const b = build();
    await expect(
      b.service.upload(
        as('BOSS'),
        VENDOR,
        AGREEMENT,
        pdf({ size: 0, buffer: Buffer.alloc(0) }),
      ),
    ).rejects.toThrow('The agreement file is empty.');
    expect(a.storage.write).not.toHaveBeenCalled();
    expect(b.storage.write).not.toHaveBeenCalled();
  });

  it('accepts exactly the maximum size and refuses one byte more', async () => {
    const ok = build();
    await ok.service.upload(
      as('BOSS'),
      VENDOR,
      AGREEMENT,
      pdf({ size: AGREEMENT_MAX_BYTES }),
    );
    expect(ok.storage.write).toHaveBeenCalledTimes(1);

    const big = build();
    await expect(
      big.service.upload(
        as('BOSS'),
        VENDOR,
        AGREEMENT,
        pdf({ size: AGREEMENT_MAX_BYTES + 1 }),
      ),
    ).rejects.toThrow(AGREEMENT_TOO_LARGE);
    expect(big.storage.write).not.toHaveBeenCalled();
  });

  it.each([
    ['a wrong extension', pdf({ originalname: 'agreement.docx' })],
    [
      'a PDF name without PDF bytes',
      pdf({ buffer: Buffer.from('not a pdf at all'), size: 16 }),
    ],
  ])('400s %s and writes nothing', async (_n, file) => {
    const { service, storage } = build();
    await expect(
      service.upload(as('BOSS'), VENDOR, AGREEMENT, file),
    ).rejects.toThrow('The agreement must be a PDF file.');
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('stores under a new key and records name, type, size and time on the version', async () => {
    const { service, tx, storage } = build();
    const file = pdf({ originalname: '../x/Signed.pdf' });
    const res = await service.upload(as('BOSS'), VENDOR, AGREEMENT, file);
    expect(storage.newKey).toHaveBeenCalledWith('.pdf');
    expect(storage.write).toHaveBeenCalledWith(NEW_KEY, file.buffer);
    expect(tx.vendorCommercialAgreement.update).toHaveBeenCalledWith({
      where: { id: AGREEMENT },
      data: {
        pdfKey: NEW_KEY,
        pdfFileName: 'Signed.pdf',
        pdfMimeType: 'application/pdf',
        pdfSizeBytes: file.size,
        pdfUploadedAt: NOW,
      },
    });
    expect(res).toEqual({
      fileName: 'Signed.pdf',
      sizeBytes: file.size,
      uploadedAt: NOW.toISOString(),
    });
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('locks the version row of this vendor before it checks the plan', async () => {
    const { service, tx, limits } = build();
    await service.upload(as('BOSS'), VENDOR, AGREEMENT, pdf());
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      limits.assertWithin.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('charges storage only for the growth of a replacement', async () => {
    const first = build();
    await first.service.upload(
      as('BOSS'),
      VENDOR,
      AGREEMENT,
      pdf({ size: 1500 }),
    );
    expect(first.limits.assertWithin).toHaveBeenCalledWith(
      first.tx,
      AGENCY,
      'STORAGE_BYTES',
      1500,
    );

    const bigger = build({
      locked: { pdfKey: 'old.pdf', pdfSizeBytes: 1000, voidedAt: null },
    });
    await bigger.service.upload(
      as('BOSS'),
      VENDOR,
      AGREEMENT,
      pdf({ size: 1500 }),
    );
    expect(bigger.limits.assertWithin).toHaveBeenCalledWith(
      bigger.tx,
      AGENCY,
      'STORAGE_BYTES',
      500,
    );

    const smaller = build({
      locked: { pdfKey: 'old.pdf', pdfSizeBytes: 5000, voidedAt: null },
    });
    await smaller.service.upload(
      as('BOSS'),
      VENDOR,
      AGREEMENT,
      pdf({ size: 1500 }),
    );
    expect(smaller.limits.assertWithin).toHaveBeenCalledWith(
      smaller.tx,
      AGENCY,
      'STORAGE_BYTES',
      -3500,
    );
  });

  it('removes the new file and rethrows when the plan limit fails, leaving the old file alone', async () => {
    const { service, tx, storage, limits } = build({
      locked: { pdfKey: 'old.pdf', pdfSizeBytes: 10, voidedAt: null },
    });
    const boom = new Error('over the plan');
    limits.assertWithin.mockRejectedValue(boom);
    await expect(
      service.upload(as('BOSS'), VENDOR, AGREEMENT, pdf()),
    ).rejects.toBe(boom);
    expect(storage.remove).toHaveBeenCalledTimes(1);
    expect(storage.remove).toHaveBeenCalledWith(NEW_KEY);
    expect(tx.vendorCommercialAgreement.update).not.toHaveBeenCalled();
  });

  it('rethrows the original error when removing the new file also fails', async () => {
    const { service, limits, storage } = build({
      locked: { pdfKey: 'old.pdf', pdfSizeBytes: 10, voidedAt: null },
    });
    const boom = new Error('over the plan');
    limits.assertWithin.mockRejectedValue(boom);
    storage.remove.mockRejectedValue(new Error('disk busy'));
    await expect(
      service.upload(as('BOSS'), VENDOR, AGREEMENT, pdf()),
    ).rejects.toBe(boom);
  });

  it('removes the new file when the version vanished under the lock', async () => {
    const { service, storage } = build({ locked: null });
    await expect(
      service.upload(as('BOSS'), VENDOR, AGREEMENT, pdf()),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(storage.remove).toHaveBeenCalledWith(NEW_KEY);
  });

  it('removes the new file when the version was voided under the lock', async () => {
    const { service, storage, tx } = build({
      locked: { pdfKey: null, pdfSizeBytes: null, voidedAt: NOW },
    });
    await expect(
      service.upload(as('BOSS'), VENDOR, AGREEMENT, pdf()),
    ).rejects.toThrow('A voided version cannot take a signed PDF.');
    expect(storage.remove).toHaveBeenCalledWith(NEW_KEY);
    expect(tx.vendorCommercialAgreement.update).not.toHaveBeenCalled();
  });

  it('removes the replaced file after the commit', async () => {
    const { service, storage } = build({
      locked: { pdfKey: 'old.pdf', pdfSizeBytes: 10, voidedAt: null },
    });
    await service.upload(as('BOSS'), VENDOR, AGREEMENT, pdf());
    expect(storage.remove).toHaveBeenCalledTimes(1);
    expect(storage.remove).toHaveBeenCalledWith('old.pdf');
  });

  it('still answers when deleting the replaced file fails, and logs a warning', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    const { service, storage } = build({
      locked: { pdfKey: 'old.pdf', pdfSizeBytes: 10, voidedAt: null },
    });
    storage.remove.mockRejectedValue(new Error('disk busy'));
    const res = await service.upload(as('BOSS'), VENDOR, AGREEMENT, pdf());
    expect(res.fileName).toBe('Signed Agreement.pdf');
    expect(warn).toHaveBeenCalledWith(
      'Could not delete replaced agreement PDF old.pdf: disk busy',
    );
    warn.mockRestore();
  });
});

describe('VendorAgreementFileService.download', () => {
  const stream = () => ({ destroy: vi.fn() }) as unknown as ReadStream;
  const row = {
    pdfKey: 'k.pdf',
    pdfFileName: 'Signed.pdf',
    pdfMimeType: 'application/pdf',
  };

  it('404s an out-of-scope vendor, looks archived vendors up too, and reads no version', async () => {
    const { service, prisma } = build({ vendorFound: false });
    await expect(
      service.download(as('MANAGER'), VENDOR, AGREEMENT),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.vendor.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: VENDOR }, { ownerId: ME }, {}] },
      select: { id: true },
    });
    expect(prisma.vendorCommercialAgreement.findFirst).not.toHaveBeenCalled();
  });

  it('404s a version of another vendor and records no read', async () => {
    const { service, prisma } = build({ version: null });
    await expect(
      service.download(as('BOSS'), VENDOR, AGREEMENT),
    ).rejects.toThrow('This agreement version was not found.');
    expect(prisma.vendorCommercialAgreement.findFirst).toHaveBeenCalledWith({
      where: { id: AGREEMENT, vendorId: VENDOR },
      select: { pdfKey: true, pdfFileName: true, pdfMimeType: true },
    });
    expect(recordSensitiveRead).not.toHaveBeenCalled();
  });

  it('records a sensitive read only after the file opened', async () => {
    const { service, storage } = build({ version: row as never });
    const s = stream();
    storage.read.mockResolvedValue({ stream: s, size: 2048 });
    const res = await service.download(as('BOSS'), VENDOR, AGREEMENT);
    expect(res).toEqual({
      stream: s,
      fileName: 'Signed.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 2048,
    });
    expect(recordSensitiveRead).toHaveBeenCalledWith(
      expect.anything(),
      ME,
      'VENDOR_AGREEMENT',
      { vendorId: VENDOR },
      AGREEMENT,
    );
  });

  it('records nothing when the version has no PDF', async () => {
    const { service } = build({
      version: { ...row, pdfKey: null } as never,
    });
    await expect(
      service.download(as('BOSS'), VENDOR, AGREEMENT),
    ).rejects.toThrow('This version has no signed PDF yet.');
    expect(recordSensitiveRead).not.toHaveBeenCalled();
  });

  it('closes the opened file when the audit row cannot be written', async () => {
    const { service, storage } = build({ version: row as never });
    const s = stream();
    storage.read.mockResolvedValue({ stream: s, size: 10 });
    const boom = new Error('audit insert failed');
    vi.mocked(recordSensitiveRead).mockRejectedValue(boom);
    await expect(service.download(as('BOSS'), VENDOR, AGREEMENT)).rejects.toBe(
      boom,
    );
    expect(s.destroy).toHaveBeenCalledTimes(1);
  });
});

describe('VendorAgreementFileService.open', () => {
  const full = {
    pdfKey: 'k.pdf',
    pdfFileName: 'Signed.pdf',
    pdfMimeType: 'application/pdf',
  };

  it.each([
    ['key', { ...full, pdfKey: null }],
    ['file name', { ...full, pdfFileName: null }],
    ['mime type', { ...full, pdfMimeType: null }],
  ])(
    '404s NO_PDF when the %s is missing and reads nothing',
    async (_n, row) => {
      const { service, storage } = build();
      await expect(service.open(row)).rejects.toThrow(
        'This version has no signed PDF yet.',
      );
      expect(storage.read).not.toHaveBeenCalled();
    },
  );

  it('throws a plain Error for an unknown stored type and reads nothing', async () => {
    const { service, storage } = build();
    const err = await service
      .open({ ...full, pdfMimeType: 'image/png' })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(NotFoundException);
    expect((err as Error).message).toBe(
      'An agreement version has an unknown file type.',
    );
    expect(storage.read).not.toHaveBeenCalled();
  });

  it('404s and logs when the stored file is gone', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    const { service, storage } = build();
    storage.read.mockResolvedValue(null);
    await expect(service.open(full)).rejects.toThrow(
      'This version has no signed PDF yet.',
    );
    expect(storage.read).toHaveBeenCalledWith('k.pdf');
    expect(error).toHaveBeenCalledWith(
      'Agreement version PDF file is missing.',
    );
    error.mockRestore();
  });

  it('returns the stream, name, type and size', async () => {
    const { service, storage } = build();
    const s = { destroy: vi.fn() } as unknown as ReadStream;
    storage.read.mockResolvedValue({ stream: s, size: 2048 });
    expect(await service.open(full)).toEqual({
      stream: s,
      fileName: 'Signed.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 2048,
    });
  });
});
