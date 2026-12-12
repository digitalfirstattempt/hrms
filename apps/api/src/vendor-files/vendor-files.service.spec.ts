import {
  BadRequestException,
  ForbiddenException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  EMPLOYEE_DOCUMENT_MAX_BYTES,
  VENDOR_DOCUMENT_OTHERS_MAX,
  type Role,
} from '@fa/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BOOTSTRAP_AGENCY_ID } from '../common/agency.js';
import { vendorScope } from '../common/data-scope.js';
import type { FileStorageService } from '../common/file-storage.service.js';
import { DOCUMENT_TOO_LARGE } from '../employees/document-upload.interceptor.js';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type {
  CreateVendorFileDto,
  ListVendorFilesQuery,
} from './dto/vendor-file.dto.js';
import {
  ARCHIVED_HIDDEN,
  EMPTY_FILE,
  FILE_NOT_FOUND,
  NO_FILE,
  NO_PERMISSION,
  NO_SIGNED_AGREEMENT,
  VendorFilesService,
  WRONG_TYPE,
} from './vendor-files.service.js';

const VENDOR = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const OTHER_VENDOR = '7d6c5b4a-3f2e-4d1c-8b0a-9f8e7d6c5b4a';
const FILE = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const VENDOR_USER = '1b2c3d4e-5f60-4718-8a9b-0c1d2e3f4a5b';
const REQUEST = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
const REQUEST_FILE = 'b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e';
const AGREEMENT = 'c3d4e5f6-a7b8-4c9d-8e1f-2a3b4c5d6e7f';
const KEY = 'stored-key.pdf';

const as = (role: Role) => ({ id: ME, role, agencyId: BOOTSTRAP_AGENCY_ID });
const portal = {
  id: VENDOR,
  userId: VENDOR_USER,
  agencyId: BOOTSTRAP_AGENCY_ID,
};

const PDF = Buffer.from('%PDF-1.4 test');
const file = (
  over: Partial<{ originalname: string; size: number; buffer: Buffer }> = {},
) => ({
  originalname: 'GST certificate.pdf',
  size: 2048,
  buffer: PDF,
  ...over,
});
const dto = (over: Partial<CreateVendorFileDto> = {}) =>
  ({
    kind: 'GST_CERTIFICATE',
    title: 'GST certificate 2026',
    note: 'Deepa sent this by email.',
    expiresOn: '2027-03-31',
    ...over,
  }) as CreateVendorFileDto;
const query = (over: Partial<ListVendorFilesQuery> = {}) =>
  ({ page: 1, pageSize: 20, ...over }) as ListVendorFilesQuery;

const ROW = {
  id: FILE,
  kind: 'GST_CERTIFICATE',
  title: 'GST certificate 2026',
  note: 'Deepa sent this by email.',
  expiresOn: new Date('2027-03-31T00:00:00Z'),
  fileName: 'gst-certificate.pdf',
  mimeType: 'application/pdf',
  sizeBytes: 2048,
  createdAt: new Date('2026-12-06T04:30:00Z'),
  archivedAt: null as Date | null,
  uploadedByVendorUserId: null as string | null,
  uploadedBy: { name: 'Deepa' } as { name: string } | null,
};
const VENDOR_ROW = {
  ...ROW,
  uploadedByVendorUserId: VENDOR_USER,
  uploadedBy: null,
  note: 'From the vendor',
};

function setup() {
  const db = {
    $queryRaw: vi.fn().mockResolvedValue([{ agencyId: BOOTSTRAP_AGENCY_ID }]),
    $transaction: vi.fn(),
    vendor: {
      findFirst: vi.fn().mockResolvedValue({
        id: VENDOR,
        agreementFileName: null,
        agreementSizeBytes: null,
        agreementUploadedAt: null,
      }),
    },
    vendorFile: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      findFirst: vi.fn(),
      create: vi.fn().mockResolvedValue(ROW),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: vi.fn().mockResolvedValue(ROW),
    },
    vendorFileEvent: { create: vi.fn().mockResolvedValue({}) },
    vendorDocumentRequest: { findMany: vi.fn().mockResolvedValue([]) },
    vendorCommercialAgreement: { findMany: vi.fn().mockResolvedValue([]) },
    sensitiveRead: { create: vi.fn().mockResolvedValue({}) },
  };
  db.$transaction.mockImplementation((arg: unknown) =>
    Array.isArray(arg)
      ? Promise.all(arg)
      : (arg as (tx: unknown) => unknown)(db),
  );
  const stream = { destroy: vi.fn() };
  const storage = {
    newKey: vi.fn().mockReturnValue(KEY),
    write: vi.fn().mockResolvedValue(undefined),
    remove: vi.fn().mockResolvedValue(undefined),
    read: vi.fn().mockResolvedValue({ stream, size: 2048 }),
  };
  const limits = { assertWithin: vi.fn().mockResolvedValue(undefined) };
  const service = new VendorFilesService(
    db as unknown as PrismaService,
    storage as unknown as FileStorageService,
    limits as unknown as LimitsService,
  );
  return { db, storage, limits, service, stream };
}

afterEach(() => {
  vi.restoreAllMocks();
});

const vendorWhere = (role: Role, live: boolean) => ({
  AND: [
    { id: VENDOR },
    vendorScope(as(role)),
    live ? { archivedAt: null } : {},
  ],
});

describe('VendorFilesService.list', () => {
  it.each(['TL', 'RECRUITER'] as const)(
    'refuses %s before any lookup (403)',
    async (role) => {
      const { db, service } = setup();
      await expect(service.list(as(role), VENDOR, query())).rejects.toThrow(
        new ForbiddenException(NO_PERMISSION),
      );
      expect(db.vendor.findFirst).not.toHaveBeenCalled();
    },
  );

  it('refuses archived files to Accounts (403)', async () => {
    const { db, service } = setup();
    await expect(
      service.list(as('ACCOUNTS'), VENDOR, query({ archived: true })),
    ).rejects.toThrow(new ForbiddenException(ARCHIVED_HIDDEN));
    expect(db.vendorFile.findMany).not.toHaveBeenCalled();
  });

  it.each(['BOSS', 'MANAGER', 'ACCOUNTS'] as const)(
    'lets %s list live files of a vendor in scope, newest first and paged',
    async (role) => {
      const { db, service } = setup();
      db.vendorFile.findMany.mockResolvedValue([ROW]);
      db.vendorFile.count.mockResolvedValue(1);
      const page = await service.list(as(role), VENDOR, query());
      expect(db.vendor.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: vendorWhere(role, false) }),
      );
      expect(db.vendorFile.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { vendorId: VENDOR, archivedAt: null },
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          skip: 0,
          take: 20,
        }),
      );
      expect(db.vendorFile.count).toHaveBeenCalledWith({
        where: { vendorId: VENDOR, archivedAt: null },
      });
      expect(page).toEqual({
        items: [
          {
            id: FILE,
            kind: 'GST_CERTIFICATE',
            title: 'GST certificate 2026',
            note: 'Deepa sent this by email.',
            expiresOn: '2027-03-31',
            fileName: 'gst-certificate.pdf',
            mimeType: 'application/pdf',
            sizeBytes: 2048,
            createdAt: '2026-12-06T04:30:00.000Z',
            uploadedBy: 'Deepa',
            byVendor: false,
            archivedAt: null,
          },
        ],
        total: 1,
        page: 1,
        pageSize: 20,
      });
      expect(page.items[0]).not.toHaveProperty('fileKey');
    },
  );

  it('lists archived files too for a Manager who asks', async () => {
    const { db, service } = setup();
    await service.list(as('MANAGER'), VENDOR, query({ archived: true }));
    expect(db.vendorFile.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { vendorId: VENDOR } }),
    );
  });

  it('labels a portal upload as from the vendor', async () => {
    const { db, service } = setup();
    db.vendorFile.findMany.mockResolvedValue([VENDOR_ROW]);
    const page = await service.list(as('BOSS'), VENDOR, query());
    expect(page.items[0]).toMatchObject({
      uploadedBy: 'Vendor',
      byVendor: true,
      note: 'From the vendor',
    });
  });

  it('answers 404 for a vendor outside scope, with no file read', async () => {
    const { db, service } = setup();
    db.vendor.findFirst.mockResolvedValue(null);
    await expect(
      service.list(as('MANAGER'), VENDOR, query()),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(db.vendorFile.findMany).not.toHaveBeenCalled();
  });

  it('returns an empty page past the end', async () => {
    const { db, service } = setup();
    db.vendorFile.count.mockResolvedValue(3);
    const page = await service.list(as('BOSS'), VENDOR, query({ page: 9 }));
    expect(page).toEqual({ items: [], total: 3, page: 9, pageSize: 20 });
    expect(db.vendorFile.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 160, take: 20 }),
    );
  });
});

describe('VendorFilesService.upload', () => {
  it.each(['ACCOUNTS', 'TL', 'RECRUITER'] as const)(
    'refuses %s (403) before touching storage',
    async (role) => {
      const { db, storage, service } = setup();
      await expect(
        service.upload(as(role), VENDOR, dto(), file()),
      ).rejects.toThrow(new ForbiddenException(NO_PERMISSION));
      expect(db.vendor.findFirst).not.toHaveBeenCalled();
      expect(storage.write).not.toHaveBeenCalled();
    },
  );

  it.each(['BOSS', 'MANAGER'] as const)(
    'lets %s add a file: row, event, storage limit, lock',
    async (role) => {
      const { db, storage, limits, service } = setup();
      const result = await service.upload(as(role), VENDOR, dto(), file());
      expect(db.vendor.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: vendorWhere(role, true) }),
      );
      expect(storage.newKey).toHaveBeenCalledWith('.pdf');
      expect(storage.write).toHaveBeenCalledWith(KEY, PDF);
      expect(db.$queryRaw).toHaveBeenCalledTimes(1);
      expect(limits.assertWithin).toHaveBeenCalledWith(
        db,
        BOOTSTRAP_AGENCY_ID,
        'STORAGE_BYTES',
        2048,
      );
      expect(db.vendorFile.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            agencyId: BOOTSTRAP_AGENCY_ID,
            vendorId: VENDOR,
            kind: 'GST_CERTIFICATE',
            title: 'GST certificate 2026',
            note: 'Deepa sent this by email.',
            expiresOn: new Date('2027-03-31T00:00:00.000Z'),
            fileKey: KEY,
            fileName: 'GST certificate.pdf',
            mimeType: 'application/pdf',
            sizeBytes: 2048,
            uploadedByUserId: ME,
            uploadedByVendorUserId: null,
          },
        }),
      );
      expect(db.vendorFileEvent.create).toHaveBeenCalledWith({
        data: {
          fileId: FILE,
          vendorId: VENDOR,
          kind: 'UPLOADED',
          actorId: ME,
          vendorUserId: null,
        },
      });
      expect(result).not.toHaveProperty('fileKey');
      expect(storage.remove).not.toHaveBeenCalled();
    },
  );

  it('stores no expiry and no note when none are given', async () => {
    const { db, service } = setup();
    await service.upload(
      as('BOSS'),
      VENDOR,
      dto({ note: undefined, expiresOn: null }),
      file(),
    );
    expect(db.vendorFile.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ note: null, expiresOn: null }),
      }),
    );
  });

  it('answers 404 for a vendor outside scope or archived, with nothing stored', async () => {
    const { db, storage, service } = setup();
    db.vendor.findFirst.mockResolvedValue(null);
    await expect(
      service.upload(as('MANAGER'), VENDOR, dto(), file()),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(storage.write).not.toHaveBeenCalled();
  });

  it.each([
    ['no file', undefined, NO_FILE],
    ['an empty file', file({ size: 0 }), EMPTY_FILE],
    [
      'a file over 2 MB',
      file({ size: EMPLOYEE_DOCUMENT_MAX_BYTES + 1 }),
      DOCUMENT_TOO_LARGE,
    ],
    [
      'a renamed text file',
      file({ originalname: 'gst.pdf', buffer: Buffer.from('hello') }),
      WRONG_TYPE,
    ],
    [
      'a Word file',
      file({ originalname: 'gst.docx', buffer: Buffer.from('PK\u0003\u0004') }),
      WRONG_TYPE,
    ],
  ])('refuses %s (400) before storing', async (_, upload, message) => {
    const { storage, service } = setup();
    await expect(
      service.upload(as('BOSS'), VENDOR, dto(), upload),
    ).rejects.toThrow(new BadRequestException(message));
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('accepts exactly 2 MB', async () => {
    const { db, service } = setup();
    await service.upload(
      as('BOSS'),
      VENDOR,
      dto(),
      file({ size: EMPLOYEE_DOCUMENT_MAX_BYTES }),
    );
    expect(db.vendorFile.create).toHaveBeenCalled();
  });

  it('removes the written file when the storage limit refuses it', async () => {
    const { db, storage, limits, service } = setup();
    const refused = new Error('limit');
    limits.assertWithin.mockRejectedValue(refused);
    await expect(
      service.upload(as('BOSS'), VENDOR, dto(), file()),
    ).rejects.toBe(refused);
    expect(db.vendorFile.create).not.toHaveBeenCalled();
    expect(storage.remove).toHaveBeenCalledWith(KEY);
  });

  it('removes the written file when the vendor was archived before the lock (404)', async () => {
    const { db, storage, service } = setup();
    db.$queryRaw.mockResolvedValue([]);
    await expect(
      service.upload(as('BOSS'), VENDOR, dto(), file()),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(storage.remove).toHaveBeenCalledWith(KEY);
  });

  it('keeps the first error when the clean-up fails too', async () => {
    const { db, storage, service } = setup();
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const failed = new Error('db down');
    db.vendorFile.create.mockRejectedValue(failed);
    storage.remove.mockRejectedValue(new Error('disk'));
    await expect(
      service.upload(as('BOSS'), VENDOR, dto(), file()),
    ).rejects.toBe(failed);
  });
});

describe('VendorFilesService.download', () => {
  it.each(['TL', 'RECRUITER'] as const)('refuses %s (403)', async (role) => {
    const { db, service } = setup();
    await expect(
      service.download(as(role), VENDOR, FILE),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.sensitiveRead.create).not.toHaveBeenCalled();
  });

  it.each(['BOSS', 'MANAGER', 'ACCOUNTS'] as const)(
    'opens the file for %s and writes a VENDOR_DOCUMENT sensitive read',
    async (role) => {
      const { db, stream, service } = setup();
      db.vendorFile.findFirst.mockResolvedValue({
        id: FILE,
        fileKey: KEY,
        fileName: 'gst.pdf',
        mimeType: 'application/pdf',
      });
      const result = await service.download(as(role), VENDOR, FILE);
      expect(db.vendorFile.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: FILE, vendorId: VENDOR } }),
      );
      expect(db.sensitiveRead.create).toHaveBeenCalledWith({
        data: {
          kind: 'VENDOR_DOCUMENT',
          actorId: ME,
          recordId: FILE,
          vendorId: VENDOR,
        },
      });
      expect(result).toEqual({
        stream,
        fileName: 'gst.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 2048,
      });
    },
  );

  it("answers 404 for another vendor's file, with no read written", async () => {
    const { db, service } = setup();
    db.vendorFile.findFirst.mockResolvedValue(null);
    await expect(service.download(as('BOSS'), VENDOR, FILE)).rejects.toThrow(
      new NotFoundException(FILE_NOT_FOUND),
    );
    expect(db.sensitiveRead.create).not.toHaveBeenCalled();
  });

  it('answers 404 for a vendor outside scope', async () => {
    const { db, service } = setup();
    db.vendor.findFirst.mockResolvedValue(null);
    await expect(
      service.download(as('MANAGER'), VENDOR, FILE),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(db.vendorFile.findFirst).not.toHaveBeenCalled();
  });

  it('answers 404 when the stored file is missing', async () => {
    const { db, storage, service } = setup();
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    db.vendorFile.findFirst.mockResolvedValue({
      id: FILE,
      fileKey: KEY,
      fileName: 'gst.pdf',
      mimeType: 'application/pdf',
    });
    storage.read.mockResolvedValue(null);
    await expect(service.download(as('BOSS'), VENDOR, FILE)).rejects.toThrow(
      new NotFoundException(FILE_NOT_FOUND),
    );
    expect(db.sensitiveRead.create).not.toHaveBeenCalled();
  });

  it('closes the stream when the read cannot be recorded', async () => {
    const { db, stream, service } = setup();
    db.vendorFile.findFirst.mockResolvedValue({
      id: FILE,
      fileKey: KEY,
      fileName: 'gst.pdf',
      mimeType: 'application/pdf',
    });
    const failed = new Error('audit down');
    db.sensitiveRead.create.mockRejectedValue(failed);
    await expect(service.download(as('BOSS'), VENDOR, FILE)).rejects.toBe(
      failed,
    );
    expect(stream.destroy).toHaveBeenCalled();
  });
});

describe('VendorFilesService.archive', () => {
  it.each(['ACCOUNTS', 'TL', 'RECRUITER'] as const)(
    'refuses %s (403)',
    async (role) => {
      const { db, service } = setup();
      await expect(
        service.archive(as(role), VENDOR, FILE),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(db.vendorFile.updateMany).not.toHaveBeenCalled();
    },
  );

  it.each(['BOSS', 'MANAGER'] as const)(
    'lets %s archive a live file under the vendor lock, with an event',
    async (role) => {
      const { db, service } = setup();
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-13T19:00:00Z'));
      db.vendorFile.findUniqueOrThrow.mockResolvedValue({
        ...ROW,
        archivedAt: new Date('2026-12-13T19:00:00Z'),
      });
      const result = await service.archive(as(role), VENDOR, FILE);
      vi.useRealTimers();
      expect(db.$queryRaw).toHaveBeenCalledTimes(1);
      expect(db.vendorFile.updateMany).toHaveBeenCalledWith({
        where: { id: FILE, vendorId: VENDOR, archivedAt: null },
        data: {
          archivedAt: new Date('2026-12-13T19:00:00Z'),
          archivedById: ME,
        },
      });
      expect(db.vendorFileEvent.create).toHaveBeenCalledWith({
        data: { fileId: FILE, vendorId: VENDOR, kind: 'ARCHIVED', actorId: ME },
      });
      expect(result.archivedAt).toBe('2026-12-13T19:00:00.000Z');
    },
  );

  it("answers 404 for an already archived or another vendor's file, with no event", async () => {
    const { db, service } = setup();
    db.vendorFile.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.archive(as('BOSS'), VENDOR, FILE)).rejects.toThrow(
      new NotFoundException(FILE_NOT_FOUND),
    );
    expect(db.vendorFileEvent.create).not.toHaveBeenCalled();
  });

  it('answers 404 for a vendor outside scope', async () => {
    const { db, service } = setup();
    db.vendor.findFirst.mockResolvedValue(null);
    await expect(
      service.archive(as('MANAGER'), VENDOR, FILE),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(db.vendorFile.updateMany).not.toHaveBeenCalled();
  });
});

describe('VendorFilesService portal', () => {
  it("lists only the session vendor's live files, hiding staff names and notes", async () => {
    const { db, service } = setup();
    db.vendorFile.findMany.mockResolvedValue([ROW, VENDOR_ROW]);
    db.vendorFile.count.mockResolvedValue(2);
    const page = await service.portalList(portal, query());
    expect(db.vendorFile.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { vendorId: VENDOR, archivedAt: null },
      }),
    );
    expect(page.items[0]).toMatchObject({
      uploadedBy: 'Staff',
      note: null,
      byVendor: false,
    });
    expect(page.items[1]).toMatchObject({
      uploadedBy: 'You',
      note: 'From the vendor',
      byVendor: true,
    });
    expect(JSON.stringify(page)).not.toContain('Deepa');
  });

  it('refuses archived files to the vendor (403)', async () => {
    const { service } = setup();
    await expect(
      service.portalList(portal, query({ archived: true })),
    ).rejects.toThrow(new ForbiddenException(ARCHIVED_HIDDEN));
    await expect(
      service.portalAllDocuments(portal, query({ archived: true })),
    ).rejects.toThrow(new ForbiddenException(ARCHIVED_HIDDEN));
  });

  it('uploads unasked as the vendor login, with a vendor event', async () => {
    const { db, limits, service } = setup();
    db.vendorFile.create.mockResolvedValue(VENDOR_ROW);
    const result = await service.portalUpload(portal, dto(), file());
    expect(db.vendor.findFirst).not.toHaveBeenCalled();
    expect(limits.assertWithin).toHaveBeenCalledWith(
      db,
      BOOTSTRAP_AGENCY_ID,
      'STORAGE_BYTES',
      2048,
    );
    expect(db.vendorFile.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          vendorId: VENDOR,
          agencyId: BOOTSTRAP_AGENCY_ID,
          uploadedByUserId: null,
          uploadedByVendorUserId: VENDOR_USER,
        }),
      }),
    );
    expect(db.vendorFileEvent.create).toHaveBeenCalledWith({
      data: {
        fileId: FILE,
        vendorId: VENDOR,
        kind: 'UPLOADED',
        actorId: null,
        vendorUserId: VENDOR_USER,
      },
    });
    expect(result).toMatchObject({ uploadedBy: 'You', byVendor: true });
  });

  it('refuses a bad portal upload (400) before storing', async () => {
    const { storage, service } = setup();
    await expect(
      service.portalUpload(portal, dto(), file({ size: 0 })),
    ).rejects.toThrow(new BadRequestException(EMPTY_FILE));
    expect(storage.write).not.toHaveBeenCalled();
  });

  it("opens only the session vendor's live file, with no sensitive read", async () => {
    const { db, service } = setup();
    db.vendorFile.findFirst.mockResolvedValue({
      id: FILE,
      fileKey: KEY,
      fileName: 'gst.pdf',
      mimeType: 'application/pdf',
    });
    await service.portalDownload(portal, FILE);
    expect(db.vendorFile.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: FILE, vendorId: VENDOR, archivedAt: null },
      }),
    );
    expect(db.sensitiveRead.create).not.toHaveBeenCalled();
  });

  it("answers 404 for another vendor's file", async () => {
    const { db, service } = setup();
    db.vendorFile.findFirst.mockResolvedValue(null);
    await expect(
      service.portalDownload({ ...portal, id: OTHER_VENDOR }, FILE),
    ).rejects.toThrow(new NotFoundException(FILE_NOT_FOUND));
    expect(db.vendorFile.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: FILE, vendorId: OTHER_VENDOR, archivedAt: null },
      }),
    );
  });
});

const requestRow = (n: number) => ({
  id:
    n === 0 ? REQUEST : `${REQUEST.slice(0, -4)}${String(n).padStart(4, '0')}`,
  kind: 'PAN_CARD',
  label: 'PAN card',
  files: [
    {
      id: REQUEST_FILE,
      fileName: 'pan.pdf',
      sizeBytes: 1000,
      createdAt: new Date('2026-12-01T10:00:00Z'),
    },
  ],
});

describe('VendorFilesService.allDocuments', () => {
  it('refuses a TL (403)', async () => {
    const { service } = setup();
    await expect(
      service.allDocuments(as('TL'), VENDOR, query()),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('answers 404 for a vendor outside scope', async () => {
    const { db, service } = setup();
    db.vendor.findFirst.mockResolvedValue(null);
    await expect(
      service.allDocuments(as('ACCOUNTS'), VENDOR, query()),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('pages vendor_files and merges the other sources with their own download routes', async () => {
    const { db, service } = setup();
    db.vendor.findFirst.mockResolvedValue({
      id: VENDOR,
      agreementFileName: 'agreement.pdf',
      agreementSizeBytes: 5000,
      agreementUploadedAt: new Date('2026-11-01T10:00:00Z'),
    });
    db.vendorFile.findMany.mockResolvedValue([ROW]);
    db.vendorFile.count.mockResolvedValue(21);
    db.vendorDocumentRequest.findMany.mockResolvedValue([requestRow(0)]);
    db.vendorCommercialAgreement.findMany.mockResolvedValue([
      {
        id: AGREEMENT,
        version: 2,
        pdfFileName: 'v2.pdf',
        pdfSizeBytes: 3000,
        pdfUploadedAt: new Date('2026-12-03T10:00:00Z'),
        createdBy: { name: 'Deepa' },
      },
      {
        id: AGREEMENT,
        version: 1,
        pdfFileName: null,
        pdfSizeBytes: null,
        pdfUploadedAt: null,
        createdBy: { name: 'Deepa' },
      },
    ]);
    const result = await service.allDocuments(
      as('ACCOUNTS'),
      VENDOR,
      query({ page: 2, pageSize: 20 }),
    );
    expect(db.vendorFile.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 20, take: 20 }),
    );
    expect(db.vendorDocumentRequest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          vendorId: VENDOR,
          fileCount: { gt: 0 },
          status: { not: 'CANCELLED' },
        },
        take: VENDOR_DOCUMENT_OTHERS_MAX + 1,
      }),
    );
    expect(db.vendorCommercialAgreement.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { vendorId: VENDOR, voidedAt: null, pdfKey: { not: null } },
        take: VENDOR_DOCUMENT_OTHERS_MAX + 1,
      }),
    );
    expect(result.files).toEqual({
      items: [
        expect.objectContaining({
          source: 'FILE',
          id: FILE,
          uploadedBy: 'Deepa',
          expiresOn: '2027-03-31',
          downloadUrl: `/vendors/${VENDOR}/files/${FILE}/download`,
        }),
      ],
      total: 21,
      page: 2,
      pageSize: 20,
    });
    expect(result.others.map((r) => [r.source, r.downloadUrl])).toEqual([
      ['AGREEMENT', `/vendors/${VENDOR}/agreements/${AGREEMENT}/file`],
      [
        'REQUEST',
        `/vendors/${VENDOR}/document-requests/${REQUEST}/files/${REQUEST_FILE}`,
      ],
      ['AGREEMENT', `/vendors/${VENDOR}/agreement`],
    ]);
    expect(result.others[1]).toMatchObject({
      requestId: REQUEST,
      kind: 'PAN_CARD',
      title: 'PAN card',
      uploadedBy: 'Vendor',
    });
    expect(result.others[2]).toMatchObject({
      id: VENDOR,
      agreementId: null,
      title: 'Signed agreement',
    });
    expect(result.othersTruncated).toBe(false);
    expect(JSON.stringify(result)).not.toContain('fileKey');
  });

  it('says when a source had more rows than the list carries', async () => {
    const { db, service } = setup();
    db.vendorDocumentRequest.findMany.mockResolvedValue(
      Array.from({ length: VENDOR_DOCUMENT_OTHERS_MAX + 1 }, (_, i) =>
        requestRow(i),
      ),
    );
    const result = await service.allDocuments(as('BOSS'), VENDOR, query());
    expect(result.others).toHaveLength(VENDOR_DOCUMENT_OTHERS_MAX);
    expect(result.othersTruncated).toBe(true);
  });

  it('gives the portal its own files and request files through portal routes only', async () => {
    const { db, service } = setup();
    db.vendorFile.findMany.mockResolvedValue([ROW]);
    db.vendorFile.count.mockResolvedValue(1);
    db.vendorDocumentRequest.findMany.mockResolvedValue([requestRow(0)]);
    const result = await service.portalAllDocuments(portal, query());
    expect(db.vendor.findFirst).toHaveBeenCalledWith({
      where: { id: VENDOR, archivedAt: null },
      select: {
        agreementFileName: true,
        agreementSizeBytes: true,
        agreementUploadedAt: true,
      },
    });
    expect(db.vendorCommercialAgreement.findMany).not.toHaveBeenCalled();
    expect(db.vendorFile.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { vendorId: VENDOR, archivedAt: null },
      }),
    );
    expect(result.files.items[0]).toMatchObject({
      uploadedBy: 'Staff',
      downloadUrl: `/vendor-portal/files/${FILE}/download`,
    });
    expect(result.others).toEqual([
      expect.objectContaining({
        source: 'REQUEST',
        uploadedBy: 'You',
        downloadUrl: `/vendor-portal/document-requests/${REQUEST}/files/${REQUEST_FILE}`,
      }),
    ]);
  });

  it("adds the vendor's signed agreement through the portal agreement route, newest first", async () => {
    const { db, service } = setup();
    db.vendorDocumentRequest.findMany.mockResolvedValue([requestRow(0)]);
    db.vendor.findFirst.mockResolvedValue({
      agreementFileName: 'signed.pdf',
      agreementSizeBytes: 4096,
      agreementUploadedAt: new Date('2026-12-05T08:00:00Z'),
    });
    const result = await service.portalAllDocuments(portal, query());
    expect(result.others.map((r) => [r.source, r.downloadUrl])).toEqual([
      ['AGREEMENT', '/vendor-portal/files/agreement'],
      [
        'REQUEST',
        `/vendor-portal/document-requests/${REQUEST}/files/${REQUEST_FILE}`,
      ],
    ]);
    expect(result.others[0]).toEqual({
      source: 'AGREEMENT',
      id: VENDOR,
      requestId: null,
      agreementId: null,
      kind: 'AGREEMENT',
      title: 'Signed agreement',
      fileName: 'signed.pdf',
      sizeBytes: 4096,
      uploadedAt: '2026-12-05T08:00:00.000Z',
      uploadedBy: null,
      expiresOn: null,
      archivedAt: null,
      downloadUrl: '/vendor-portal/files/agreement',
    });
    expect(JSON.stringify(result)).not.toContain(`/vendors/${VENDOR}`);
  });

  it.each([
    [
      'no agreement file',
      {
        agreementFileName: null,
        agreementSizeBytes: null,
        agreementUploadedAt: null,
      },
    ],
    [
      'no size',
      {
        agreementFileName: 'signed.pdf',
        agreementSizeBytes: null,
        agreementUploadedAt: new Date('2026-12-05T08:00:00Z'),
      },
    ],
    [
      'no upload time',
      {
        agreementFileName: 'signed.pdf',
        agreementSizeBytes: 4096,
        agreementUploadedAt: null,
      },
    ],
    ['the vendor row gone', null],
  ])('leaves the portal agreement row out with %s', async (_, vendorRow) => {
    const { db, service } = setup();
    db.vendor.findFirst.mockResolvedValue(vendorRow);
    const result = await service.portalAllDocuments(portal, query());
    expect(result.others).toEqual([]);
    expect(result.othersTruncated).toBe(false);
  });

  it('keeps an agreement of size 0 in the portal list', async () => {
    const { db, service } = setup();
    db.vendor.findFirst.mockResolvedValue({
      agreementFileName: 'signed.pdf',
      agreementSizeBytes: 0,
      agreementUploadedAt: new Date('2026-12-05T08:00:00Z'),
    });
    const result = await service.portalAllDocuments(portal, query());
    expect(result.others).toEqual([
      expect.objectContaining({ source: 'AGREEMENT', sizeBytes: 0 }),
    ]);
  });
});

describe('VendorFilesService.portalAgreement', () => {
  const AGREEMENT_ROW = {
    agreementKey: 'agreement-key.pdf',
    agreementFileName: 'signed.pdf',
    agreementMimeType: 'application/pdf',
  };

  it("streams the session vendor's own signed agreement, with no sensitive read", async () => {
    const { db, storage, service, stream } = setup();
    db.vendor.findFirst.mockResolvedValue(AGREEMENT_ROW);
    const result = await service.portalAgreement(portal);
    expect(db.vendor.findFirst).toHaveBeenCalledWith({
      where: { id: VENDOR, archivedAt: null },
      select: {
        agreementKey: true,
        agreementFileName: true,
        agreementMimeType: true,
      },
    });
    expect(storage.read).toHaveBeenCalledWith('agreement-key.pdf');
    expect(result).toEqual({
      stream,
      fileName: 'signed.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 2048,
    });
    expect(db.sensitiveRead.create).not.toHaveBeenCalled();
  });

  it('reads the vendor from the session only', async () => {
    const { db, service } = setup();
    db.vendor.findFirst.mockResolvedValue(null);
    await expect(
      service.portalAgreement({ ...portal, id: OTHER_VENDOR }),
    ).rejects.toThrow(new NotFoundException(NO_SIGNED_AGREEMENT));
    expect(db.vendor.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: OTHER_VENDOR, archivedAt: null },
      }),
    );
  });

  it.each([
    ['no key', { ...AGREEMENT_ROW, agreementKey: null }],
    ['no file name', { ...AGREEMENT_ROW, agreementFileName: null }],
    ['no MIME type', { ...AGREEMENT_ROW, agreementMimeType: null }],
  ])('answers 404 with %s, without touching storage', async (_, row) => {
    const { db, storage, service } = setup();
    db.vendor.findFirst.mockResolvedValue(row);
    await expect(service.portalAgreement(portal)).rejects.toThrow(
      new NotFoundException(NO_SIGNED_AGREEMENT),
    );
    expect(storage.read).not.toHaveBeenCalled();
  });

  it('answers 404 and logs when the stored file is gone', async () => {
    const { db, storage, service } = setup();
    db.vendor.findFirst.mockResolvedValue(AGREEMENT_ROW);
    storage.read.mockResolvedValue(null);
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    await expect(service.portalAgreement(portal)).rejects.toThrow(
      new NotFoundException(NO_SIGNED_AGREEMENT),
    );
    expect(error).toHaveBeenCalledWith(
      `Agreement file missing for vendor ${VENDOR}.`,
    );
  });
});
