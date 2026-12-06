import {
  BadRequestException,
  ForbiddenException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { EMPLOYEE_DOCUMENT_MAX_BYTES, type Role } from '@fa/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { storedFileName } from '../candidates/resume-file.js';
import { BOOTSTRAP_AGENCY_ID } from '../common/agency.js';
import { agreementClientScope } from '../common/data-scope.js';
import type { FileStorageService } from '../common/file-storage.service.js';
import { DOCUMENT_TOO_LARGE } from '../employees/document-upload.interceptor.js';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ClientDocumentsService } from './client-documents.service.js';
import type {
  CreateClientDocumentDto,
  ListClientDocumentsQuery,
} from './dto/client-document.dto.js';

const CLIENT = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const DOC = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const as = (role: Role, reportsToId: string | null = null) => ({
  id: ME,
  role,
  reportsToId,
  agencyId: BOOTSTRAP_AGENCY_ID,
});
const KEY = 'stored-key.pdf';

const PDF = Buffer.from('%PDF-1.4 test');
const file = (
  over: Partial<{ originalname: string; size: number; buffer: Buffer }> = {},
) => ({
  originalname: 'PAN card.pdf',
  size: 2048,
  buffer: PDF,
  ...over,
});
const dto = { kind: 'PAN', label: 'Company PAN' } as CreateClientDocumentDto;
const query = (over: Partial<ListClientDocumentsQuery> = {}) =>
  ({ page: 1, pageSize: 20, ...over }) as ListClientDocumentsQuery;

const ROW = {
  id: DOC,
  kind: 'PAN',
  label: 'Company PAN',
  fileName: 'pan-card.pdf',
  mimeType: 'application/pdf',
  sizeBytes: 2048,
  createdAt: new Date('2026-12-06T04:30:00Z'),
  archivedAt: null,
  uploadedBy: { id: ME, name: 'Deepa' },
  archivedBy: null,
};

function setup() {
  const db = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: CLIENT }]),
    $transaction: vi.fn(),
    client: { findFirst: vi.fn().mockResolvedValue({ id: CLIENT }) },
    clientDocument: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      findFirst: vi.fn(),
      create: vi.fn().mockResolvedValue(ROW),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: vi.fn().mockResolvedValue(ROW),
    },
    sensitiveRead: { create: vi.fn().mockResolvedValue({}) },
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
  const service = new ClientDocumentsService(
    db as unknown as PrismaService,
    storage as unknown as FileStorageService,
    limits as unknown as LimitsService,
  );
  return { db, storage, limits, service };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ClientDocumentsService.list', () => {
  it.each(['TL', 'RECRUITER', 'ACCOUNTS'] as const)(
    'refuses archived documents to %s before any client lookup',
    async (role) => {
      const { db, service } = setup();
      await expect(
        service.list(as(role), CLIENT, query({ archived: true })),
      ).rejects.toThrow(
        new ForbiddenException(
          'Only the Owner and Managers can see archived client documents.',
        ),
      );
      expect(db.client.findFirst).not.toHaveBeenCalled();
      expect(db.clientDocument.findMany).not.toHaveBeenCalled();
    },
  );

  it.each(['BOSS', 'MANAGER'] as const)(
    'lets %s list archived documents too, with no archive filter',
    async (role) => {
      const { db, service } = setup();
      await service.list(as(role), CLIENT, query({ archived: true }));
      expect(db.clientDocument.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { clientId: CLIENT } }),
      );
    },
  );

  it('hides archived documents by default and filters by kind only when asked', async () => {
    const { db, service } = setup();
    await service.list(as('BOSS'), CLIENT, query({ kind: 'PAN' }));
    expect(db.clientDocument.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { clientId: CLIENT, archivedAt: null, kind: 'PAN' },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: 0,
        take: 20,
      }),
    );
    expect(db.clientDocument.count).toHaveBeenLastCalledWith({
      where: { clientId: CLIENT, archivedAt: null, kind: 'PAN' },
    });
    await service.list(as('BOSS'), CLIENT, query());
    expect(db.clientDocument.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { clientId: CLIENT, archivedAt: null },
      }),
    );
  });

  it('reads the client under the agreement scope, without the archive filter', async () => {
    const { db, service } = setup();
    const caller = as('TL', 'm1');
    await service.list(caller, CLIENT, query());
    expect(db.client.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: CLIENT }, agreementClientScope(caller), {}] },
      select: { id: true },
    });
  });

  it('answers 404 for a client outside the scope and lists nothing', async () => {
    const { db, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    await expect(
      service.list(as('TL', 'other-manager'), CLIENT, query()),
    ).rejects.toThrow(new NotFoundException('This client was not found.'));
    expect(db.clientDocument.findMany).not.toHaveBeenCalled();
  });

  it('maps times to ISO text and keeps the total past the end', async () => {
    const { db, service } = setup();
    db.clientDocument.findMany.mockResolvedValue([
      { ...ROW, archivedAt: new Date('2026-12-07T00:00:00Z') },
    ]);
    db.clientDocument.count.mockResolvedValue(1);
    const page = await service.list(as('BOSS'), CLIENT, query());
    expect(page.items[0]).toMatchObject({
      createdAt: '2026-12-06T04:30:00.000Z',
      archivedAt: '2026-12-07T00:00:00.000Z',
    });
    db.clientDocument.findMany.mockResolvedValue([]);
    expect(
      await service.list(as('BOSS'), CLIENT, query({ page: 9, pageSize: 5 })),
    ).toEqual({ items: [], total: 1, page: 9, pageSize: 5 });
  });
});

describe('ClientDocumentsService.upload', () => {
  it('refuses a missing file and an empty file with 400, before any storage write', async () => {
    const { storage, service } = setup();
    await expect(
      service.upload(as('MANAGER'), CLIENT, dto, undefined),
    ).rejects.toThrow(
      new BadRequestException('Choose the document file to upload.'),
    );
    await expect(
      service.upload(as('MANAGER'), CLIENT, dto, file({ size: 0 })),
    ).rejects.toThrow(new BadRequestException('The document file is empty.'));
    expect(storage.newKey).not.toHaveBeenCalled();
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('accepts a file at exactly the size limit and refuses one byte more', async () => {
    const { db, storage, service } = setup();
    await service.upload(
      as('MANAGER'),
      CLIENT,
      dto,
      file({ size: EMPLOYEE_DOCUMENT_MAX_BYTES }),
    );
    expect(db.clientDocument.create).toHaveBeenCalledTimes(1);
    storage.write.mockClear();
    await expect(
      service.upload(
        as('MANAGER'),
        CLIENT,
        dto,
        file({ size: EMPLOYEE_DOCUMENT_MAX_BYTES + 1 }),
      ),
    ).rejects.toThrow(new BadRequestException(DOCUMENT_TOO_LARGE));
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('refuses a type that is not PDF, JPG or PNG, and a file whose bytes do not match its name', async () => {
    const { storage, service } = setup();
    const wrong = new BadRequestException(
      'The document must be a PDF, JPG or PNG file.',
    );
    await expect(
      service.upload(
        as('MANAGER'),
        CLIENT,
        dto,
        file({ originalname: 'setup.exe' }),
      ),
    ).rejects.toThrow(wrong);
    await expect(
      service.upload(
        as('MANAGER'),
        CLIENT,
        dto,
        file({ buffer: Buffer.from('not a pdf') }),
      ),
    ).rejects.toThrow(wrong);
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('answers 404 for an archived or out-of-scope client before writing a file', async () => {
    const { db, storage, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    const caller = as('MANAGER');
    await expect(service.upload(caller, CLIENT, dto, file())).rejects.toThrow(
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
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('stores the row with the generated name, detected type, size and uploader', async () => {
    const { db, storage, limits, service } = setup();
    const out = await service.upload(
      as('MANAGER'),
      CLIENT,
      dto,
      file({ originalname: 'PAN card.pdf', size: 2048 }),
    );
    expect(storage.write).toHaveBeenCalledWith(KEY, PDF);
    expect(limits.assertWithin).toHaveBeenCalledWith(
      db,
      BOOTSTRAP_AGENCY_ID,
      'STORAGE_BYTES',
      2048,
    );
    expect(db.clientDocument.create).toHaveBeenCalledWith({
      data: {
        clientId: CLIENT,
        kind: 'PAN',
        label: 'Company PAN',
        fileKey: KEY,
        fileName: storedFileName('PAN card.pdf', '.pdf', 'client-document'),
        mimeType: 'application/pdf',
        sizeBytes: 2048,
        uploadedById: ME,
      },
      select: expect.any(Object),
    });
    expect(db.$queryRaw).toHaveBeenCalledTimes(1);
    expect(out.createdAt).toBe('2026-12-06T04:30:00.000Z');
    expect(out.archivedAt).toBeNull();
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('removes the stored file and rethrows when the storage limit is passed', async () => {
    const { db, storage, limits, service } = setup();
    const full = new BadRequestException('Storage is full.');
    limits.assertWithin.mockRejectedValue(full);
    await expect(
      service.upload(as('MANAGER'), CLIENT, dto, file()),
    ).rejects.toBe(full);
    expect(storage.remove).toHaveBeenCalledWith(KEY);
    expect(db.clientDocument.create).not.toHaveBeenCalled();
  });

  it('re-checks scope under the lock and removes the file if the client moved', async () => {
    const { db, storage, service } = setup();
    db.client.findFirst
      .mockResolvedValueOnce({ id: CLIENT })
      .mockResolvedValueOnce(null);
    await expect(
      service.upload(as('MANAGER'), CLIENT, dto, file()),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(db.client.findFirst).toHaveBeenCalledTimes(2);
    expect(storage.remove).toHaveBeenCalledWith(KEY);
    expect(db.clientDocument.create).not.toHaveBeenCalled();
  });

  it('logs a failed clean-up and still throws the original error', async () => {
    const { db, storage, service } = setup();
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    const dbError = new Error('insert failed');
    db.clientDocument.create.mockRejectedValue(dbError);
    storage.remove.mockRejectedValue(new Error('EBUSY'));
    await expect(
      service.upload(as('MANAGER'), CLIENT, dto, file()),
    ).rejects.toBe(dbError);
    expect(warn).toHaveBeenCalledWith(
      `Could not delete client document file ${KEY}: EBUSY`,
    );
  });
});

describe('ClientDocumentsService.download', () => {
  it('answers 404 for an unknown document and reads no file', async () => {
    const { db, storage, service } = setup();
    db.clientDocument.findFirst.mockResolvedValue(null);
    await expect(service.download(as('BOSS'), CLIENT, DOC)).rejects.toThrow(
      new NotFoundException('This client document was not found.'),
    );
    expect(db.clientDocument.findFirst).toHaveBeenCalledWith({
      where: { id: DOC, clientId: CLIENT },
      select: { id: true, fileKey: true, fileName: true, mimeType: true },
    });
    expect(storage.read).not.toHaveBeenCalled();
    expect(db.sensitiveRead.create).not.toHaveBeenCalled();
  });

  it('answers 404 and logs when the file is gone from storage, without an audit row', async () => {
    const { db, storage, service } = setup();
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    db.clientDocument.findFirst.mockResolvedValue({ ...ROW, fileKey: KEY });
    storage.read.mockResolvedValue(null);
    await expect(service.download(as('BOSS'), CLIENT, DOC)).rejects.toThrow(
      new NotFoundException('This client document was not found.'),
    );
    expect(error).toHaveBeenCalledWith(
      `Client document file missing for ${DOC}.`,
    );
    expect(db.sensitiveRead.create).not.toHaveBeenCalled();
  });

  it('answers 404 for a client out of scope before reading the document', async () => {
    const { db, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    await expect(
      service.download(as('RECRUITER'), CLIENT, DOC),
    ).rejects.toThrow(new NotFoundException('This client was not found.'));
    expect(db.clientDocument.findFirst).not.toHaveBeenCalled();
  });

  it('serves an archived document and records a client document sensitive read', async () => {
    const { db, storage, service } = setup();
    const stream = { fake: true };
    db.clientDocument.findFirst.mockResolvedValue({
      id: DOC,
      fileKey: KEY,
      fileName: 'pan.pdf',
      mimeType: 'application/pdf',
    });
    storage.read.mockResolvedValue({ stream, size: 4096 });
    const out = await service.download(as('ACCOUNTS'), CLIENT, DOC);
    expect(storage.read).toHaveBeenCalledWith(KEY);
    expect(db.sensitiveRead.create).toHaveBeenCalledWith({
      data: {
        kind: 'CLIENT_DOCUMENT',
        actorId: ME,
        recordId: DOC,
        clientId: CLIENT,
      },
    });
    expect(out).toEqual({
      stream,
      fileName: 'pan.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 4096,
    });
  });
});

describe('ClientDocumentsService.download audit failure', () => {
  it('closes the opened file and refuses the download when the audit row cannot be written', async () => {
    const { db, storage, service } = setup();
    const stream = { destroy: vi.fn() };
    db.clientDocument.findFirst.mockResolvedValue({
      id: DOC,
      fileKey: KEY,
      fileName: 'pan.pdf',
      mimeType: 'application/pdf',
    });
    storage.read.mockResolvedValue({ stream, size: 4096 });
    const failure = new Error('audit down');
    db.sensitiveRead.create.mockRejectedValue(failure);
    await expect(service.download(as('BOSS'), CLIENT, DOC)).rejects.toBe(
      failure,
    );
    expect(stream.destroy).toHaveBeenCalledTimes(1);
  });
});

describe('ClientDocumentsService.archive', () => {
  it('archives a live document under the lock and answers with the row', async () => {
    const { db, service } = setup();
    const archived = {
      ...ROW,
      archivedAt: new Date('2026-12-07T00:00:00Z'),
      archivedBy: { id: ME, name: 'Deepa' },
    };
    db.clientDocument.findUniqueOrThrow.mockResolvedValue(archived);
    const out = await service.archive(as('MANAGER'), CLIENT, DOC);
    expect(db.$queryRaw).toHaveBeenCalledTimes(1);
    expect(db.clientDocument.updateMany).toHaveBeenCalledWith({
      where: { id: DOC, clientId: CLIENT, archivedAt: null },
      data: { archivedAt: expect.any(Date), archivedById: ME },
    });
    expect(out.archivedAt).toBe('2026-12-07T00:00:00.000Z');
  });

  it('answers 404 for a second archive and reads nothing back', async () => {
    const { db, service } = setup();
    db.clientDocument.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.archive(as('MANAGER'), CLIENT, DOC)).rejects.toThrow(
      new NotFoundException('This client document was not found.'),
    );
    expect(db.clientDocument.findUniqueOrThrow).not.toHaveBeenCalled();
  });

  it('answers 404 for an archived or out-of-scope client and archives nothing', async () => {
    const { db, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    const caller = as('MANAGER');
    await expect(service.archive(caller, CLIENT, DOC)).rejects.toThrow(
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
    expect(db.clientDocument.updateMany).not.toHaveBeenCalled();
  });
});
