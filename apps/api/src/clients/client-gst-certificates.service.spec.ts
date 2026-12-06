import { BadRequestException, Logger, NotFoundException } from '@nestjs/common';
import { EMPLOYEE_DOCUMENT_MAX_BYTES, type Role } from '@fa/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { storedFileName } from '../candidates/resume-file.js';
import { BOOTSTRAP_AGENCY_ID } from '../common/agency.js';
import { agreementClientScope } from '../common/data-scope.js';
import type { FileStorageService } from '../common/file-storage.service.js';
import { DOCUMENT_TOO_LARGE } from '../employees/document-upload.interceptor.js';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { PaginationQuery } from '../common/pagination.query.js';
import { ClientGstCertificatesService } from './client-gst-certificates.service.js';

const CLIENT = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const KEY = 'stored-key.pdf';
const as = (role: Role, reportsToId: string | null = null) => ({
  id: ME,
  role,
  reportsToId,
  agencyId: BOOTSTRAP_AGENCY_ID,
});
const PDF = Buffer.from('%PDF-1.4 test');
const file = (
  over: Partial<{ originalname: string; size: number; buffer: Buffer }> = {},
) => ({ originalname: 'gst.pdf', size: 1024, buffer: PDF, ...over });
const query = (over: Partial<PaginationQuery> = {}) =>
  ({ page: 1, pageSize: 20, ...over }) as PaginationQuery;

const ROW = {
  id: 'g1',
  version: 1,
  fileName: 'gst-certificate.pdf',
  mimeType: 'application/pdf',
  sizeBytes: 1024,
  uploadedAt: new Date('2026-12-06T04:30:00Z'),
  uploadedBy: { id: ME, name: 'Deepa' },
};

function setup() {
  const db = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: CLIENT }]),
    $transaction: vi.fn(),
    client: { findFirst: vi.fn().mockResolvedValue({ id: CLIENT }) },
    clientGstCertificate: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      findUnique: vi.fn(),
      aggregate: vi.fn().mockResolvedValue({ _max: { version: null } }),
      create: vi.fn().mockResolvedValue(ROW),
    },
  };
  db.$transaction.mockImplementation((arg: unknown) =>
    Array.isArray(arg)
      ? Promise.all(arg)
      : (arg as (tx: unknown) => unknown)(db),
  );
  const storage = {
    newKey: vi.fn().mockReturnValue(KEY),
    write: vi.fn().mockResolvedValue(undefined),
    remove: vi.fn().mockResolvedValue(undefined),
    read: vi.fn(),
  };
  const limits = { assertWithin: vi.fn().mockResolvedValue(undefined) };
  const service = new ClientGstCertificatesService(
    db as unknown as PrismaService,
    storage as unknown as FileStorageService,
    limits as unknown as LimitsService,
  );
  return { db, storage, limits, service };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ClientGstCertificatesService.list', () => {
  it('lists newest version first under the client, paged', async () => {
    const { db, service } = setup();
    db.clientGstCertificate.findMany.mockResolvedValue([ROW]);
    db.clientGstCertificate.count.mockResolvedValue(21);
    const page = await service.list(as('BOSS'), CLIENT, query({ page: 2 }));
    expect(db.clientGstCertificate.findMany).toHaveBeenCalledWith({
      where: { clientId: CLIENT },
      select: expect.any(Object),
      orderBy: { version: 'desc' },
      skip: 20,
      take: 20,
    });
    expect(db.clientGstCertificate.count).toHaveBeenCalledWith({
      where: { clientId: CLIENT },
    });
    expect(page.items[0]?.uploadedAt).toBe('2026-12-06T04:30:00.000Z');
    expect(page).toMatchObject({ total: 21, page: 2, pageSize: 20 });
  });

  it('keeps the total on a page past the end', async () => {
    const { db, service } = setup();
    db.clientGstCertificate.count.mockResolvedValue(3);
    expect(
      await service.list(as('BOSS'), CLIENT, query({ page: 7, pageSize: 5 })),
    ).toEqual({ items: [], total: 3, page: 7, pageSize: 5 });
  });

  it('reads the client under the agreement scope and answers 404 out of scope', async () => {
    const { db, service } = setup();
    const caller = as('TL', 'm1');
    await service.list(caller, CLIENT, query());
    expect(db.client.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: CLIENT }, agreementClientScope(caller), {}] },
      select: { id: true },
    });
    db.client.findFirst.mockResolvedValue(null);
    db.clientGstCertificate.findMany.mockClear();
    await expect(
      service.list(as('RECRUITER'), CLIENT, query()),
    ).rejects.toThrow(new NotFoundException('This client was not found.'));
    expect(db.clientGstCertificate.findMany).not.toHaveBeenCalled();
  });
});

describe('ClientGstCertificatesService.upload', () => {
  it('numbers the first file 1 and the next one the highest plus one, after the lock', async () => {
    const { db, service } = setup();
    await service.upload(as('MANAGER'), CLIENT, file());
    expect(db.clientGstCertificate.aggregate).toHaveBeenCalledWith({
      where: { clientId: CLIENT },
      _max: { version: true },
    });
    expect(db.clientGstCertificate.create).toHaveBeenLastCalledWith({
      data: expect.objectContaining({ clientId: CLIENT, version: 1 }),
      select: expect.any(Object),
    });
    db.clientGstCertificate.aggregate.mockResolvedValue({
      _max: { version: 6 },
    });
    await service.upload(as('MANAGER'), CLIENT, file());
    expect(db.clientGstCertificate.create).toHaveBeenLastCalledWith({
      data: expect.objectContaining({ version: 7 }),
      select: expect.any(Object),
    });
    expect(db.$queryRaw).toHaveBeenCalledTimes(2);
  });

  it('stores the generated name, detected type, size and uploader and checks the storage limit', async () => {
    const { db, storage, limits, service } = setup();
    await service.upload(
      as('MANAGER'),
      CLIENT,
      file({ originalname: 'My GST.pdf', size: 1024 }),
    );
    expect(storage.write).toHaveBeenCalledWith(KEY, PDF);
    expect(limits.assertWithin).toHaveBeenCalledWith(
      db,
      BOOTSTRAP_AGENCY_ID,
      'STORAGE_BYTES',
      1024,
    );
    expect(db.clientGstCertificate.create).toHaveBeenCalledWith({
      data: {
        clientId: CLIENT,
        version: 1,
        fileKey: KEY,
        fileName: storedFileName('My GST.pdf', '.pdf', 'gst-certificate'),
        mimeType: 'application/pdf',
        sizeBytes: 1024,
        uploadedById: ME,
      },
      select: expect.any(Object),
    });
  });

  it('refuses a missing, empty, oversize and wrong-type file with 400 before writing', async () => {
    const { storage, service } = setup();
    await expect(
      service.upload(as('MANAGER'), CLIENT, undefined),
    ).rejects.toThrow(
      new BadRequestException('Choose the GST certificate file to upload.'),
    );
    await expect(
      service.upload(as('MANAGER'), CLIENT, file({ size: 0 })),
    ).rejects.toThrow(
      new BadRequestException('The GST certificate file is empty.'),
    );
    await expect(
      service.upload(
        as('MANAGER'),
        CLIENT,
        file({ size: EMPLOYEE_DOCUMENT_MAX_BYTES + 1 }),
      ),
    ).rejects.toThrow(new BadRequestException(DOCUMENT_TOO_LARGE));
    await expect(
      service.upload(as('MANAGER'), CLIENT, file({ originalname: 'gst.docx' })),
    ).rejects.toThrow(
      new BadRequestException(
        'The GST certificate must be a PDF, JPG or PNG file.',
      ),
    );
    expect(storage.newKey).not.toHaveBeenCalled();
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('accepts a file at exactly the size limit', async () => {
    const { db, service } = setup();
    await service.upload(
      as('MANAGER'),
      CLIENT,
      file({ size: EMPLOYEE_DOCUMENT_MAX_BYTES }),
    );
    expect(db.clientGstCertificate.create).toHaveBeenCalledTimes(1);
  });

  it('answers 404 for an archived or out-of-scope client before writing a file', async () => {
    const { db, storage, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    const caller = as('MANAGER');
    await expect(service.upload(caller, CLIENT, file())).rejects.toThrow(
      new NotFoundException('This client was not found.'),
    );
    expect(db.client.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [
          { id: CLIENT },
          agreementClientScope(caller),
          { archivedAt: null },
        ],
      },
      select: { id: true },
    });
    expect(storage.newKey).not.toHaveBeenCalled();
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('removes the file and rethrows when the storage limit is passed', async () => {
    const { db, storage, limits, service } = setup();
    const full = new BadRequestException('Storage is full.');
    limits.assertWithin.mockRejectedValue(full);
    await expect(service.upload(as('MANAGER'), CLIENT, file())).rejects.toBe(
      full,
    );
    expect(storage.remove).toHaveBeenCalledWith(KEY);
    expect(db.clientGstCertificate.create).not.toHaveBeenCalled();
  });

  it('re-checks scope under the lock and removes the file if the client moved', async () => {
    const { db, storage, service } = setup();
    db.client.findFirst
      .mockResolvedValueOnce({ id: CLIENT })
      .mockResolvedValueOnce(null);
    await expect(
      service.upload(as('MANAGER'), CLIENT, file()),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(storage.remove).toHaveBeenCalledWith(KEY);
    expect(db.clientGstCertificate.create).not.toHaveBeenCalled();
  });

  it('logs a failed clean-up and still throws the original error', async () => {
    const { db, storage, service } = setup();
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    const dbError = new Error('insert failed');
    db.clientGstCertificate.create.mockRejectedValue(dbError);
    storage.remove.mockRejectedValue(new Error('EBUSY'));
    await expect(service.upload(as('MANAGER'), CLIENT, file())).rejects.toBe(
      dbError,
    );
    expect(warn).toHaveBeenCalledWith(
      `Could not delete GST certificate file ${KEY}: EBUSY`,
    );
  });
});

describe('ClientGstCertificatesService.download', () => {
  const NOT_FOUND = new NotFoundException(
    'This version of the GST certificate was not found.',
  );

  it.each([0, -1, 2147483648])(
    'answers 404 for version %s without a database query',
    async (version) => {
      const { db, service } = setup();
      await expect(
        service.download(as('BOSS'), CLIENT, version),
      ).rejects.toThrow(NOT_FOUND);
      expect(db.client.findFirst).not.toHaveBeenCalled();
      expect(db.clientGstCertificate.findUnique).not.toHaveBeenCalled();
    },
  );

  it('looks up the largest valid version by the client and version key', async () => {
    const { db, service } = setup();
    db.clientGstCertificate.findUnique.mockResolvedValue(null);
    await expect(
      service.download(as('BOSS'), CLIENT, 2147483647),
    ).rejects.toThrow(NOT_FOUND);
    expect(db.clientGstCertificate.findUnique).toHaveBeenCalledWith({
      where: { clientId_version: { clientId: CLIENT, version: 2147483647 } },
      select: { fileKey: true, fileName: true, mimeType: true },
    });
  });

  it('answers 404 for a client outside the scope before reading any version', async () => {
    const { db, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    await expect(service.download(as('RECRUITER'), CLIENT, 1)).rejects.toThrow(
      new NotFoundException('This client was not found.'),
    );
    expect(db.clientGstCertificate.findUnique).not.toHaveBeenCalled();
  });

  it('answers 404 and logs when the file is gone from storage', async () => {
    const { db, storage, service } = setup();
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    db.clientGstCertificate.findUnique.mockResolvedValue({
      fileKey: KEY,
      fileName: 'gst.pdf',
      mimeType: 'application/pdf',
    });
    storage.read.mockResolvedValue(null);
    await expect(service.download(as('BOSS'), CLIENT, 2)).rejects.toThrow(
      NOT_FOUND,
    );
    expect(error).toHaveBeenCalledWith(
      `GST certificate file missing for client ${CLIENT} version 2.`,
    );
  });

  it('serves the file with the stored name, type and the size read from storage', async () => {
    const { db, storage, service } = setup();
    const stream = { fake: true };
    db.clientGstCertificate.findUnique.mockResolvedValue({
      fileKey: KEY,
      fileName: 'gst.pdf',
      mimeType: 'application/pdf',
    });
    storage.read.mockResolvedValue({ stream, size: 777 });
    expect(await service.download(as('ACCOUNTS'), CLIENT, 3)).toEqual({
      stream,
      fileName: 'gst.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 777,
    });
    expect(storage.read).toHaveBeenCalledWith(KEY);
  });
});
