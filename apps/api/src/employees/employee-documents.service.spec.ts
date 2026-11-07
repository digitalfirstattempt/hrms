import type { ReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { EMPLOYEE_DOCUMENT_MAX_BYTES } from '@fa/shared';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { FileStorageService } from '../common/file-storage.service.js';
import type { PaginationQuery } from '../common/pagination.query.js';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { EmployeeDocumentsService } from './employee-documents.service.js';

const EMP = '00000000-0000-4000-8000-0000000000e1';
const OTHER = '00000000-0000-4000-8000-0000000000e2';
const DOC = '00000000-0000-4000-8000-0000000000d1';
const owner = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: '00000000-0000-4000-8000-000000000001',
  role: 'BOSS' as const,
};
const accounts = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: '00000000-0000-4000-8000-000000000002',
  role: 'ACCOUNTS' as const,
};
const self = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: EMP,
  role: 'RECRUITER' as const,
};
const manager = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: '00000000-0000-4000-8000-000000000003',
  role: 'MANAGER' as const,
};

const upload = (
  bytes: number[] = [0x25, 0x50, 0x44, 0x46, 0x2d],
  over: Partial<{ originalname: string; size: number }> = {},
) => {
  const buffer = Buffer.from(bytes);
  return {
    originalname: 'Offer Letter.pdf',
    size: buffer.length,
    buffer,
    ...over,
  };
};

const row = (over: Record<string, unknown> = {}) => ({
  id: DOC,
  fileName: 'Offer Letter.pdf',
  mimeType: 'application/pdf',
  sizeBytes: 5,
  createdAt: new Date('2026-10-01T10:00:00Z'),
  uploadedBy: { id: owner.id, name: 'Deepa' },
  ...over,
});

const query = (extra: Partial<PaginationQuery> = {}) =>
  ({ page: 2, pageSize: 10, ...extra }) as PaginationQuery;

function setup() {
  const prisma = {
    user: { findFirst: vi.fn().mockResolvedValue({ id: EMP }) },
    employeeDocument: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue(row()),
      findFirst: vi.fn().mockResolvedValue(null),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    $transaction: vi.fn((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (t: unknown) => unknown)(prisma)
        : Promise.all(arg as Promise<unknown>[]),
    ),
  };
  const storage = {
    newKey: vi.fn().mockReturnValue('new-key.pdf'),
    write: vi.fn().mockResolvedValue(undefined),
    read: vi.fn(),
    remove: vi.fn().mockResolvedValue(undefined),
  };
  return {
    prisma,
    storage,
    service: new EmployeeDocumentsService(
      prisma as unknown as PrismaService,
      storage as unknown as FileStorageService,
      {
        assertWithin: vi.fn().mockResolvedValue(undefined),
      } as unknown as LimitsService,
    ),
  };
}

describe('EmployeeDocumentsService.list', () => {
  it('returns the live documents as responses with the page numbers', async () => {
    const { prisma, service } = setup();
    prisma.employeeDocument.findMany.mockResolvedValue([row()]);
    prisma.employeeDocument.count.mockResolvedValue(11);
    const page = await service.list(owner, EMP, query());
    expect(page).toEqual({
      items: [
        {
          id: DOC,
          fileName: 'Offer Letter.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 5,
          uploadedAt: '2026-10-01T10:00:00.000Z',
          uploadedBy: { id: owner.id, name: 'Deepa' },
        },
      ],
      total: 11,
      page: 2,
      pageSize: 10,
    });
    expect(prisma.employeeDocument.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { employeeId: EMP, archivedAt: null },
        skip: 10,
        take: 10,
      }),
    );
  });

  it('never returns the storage key', async () => {
    const { prisma, service } = setup();
    prisma.employeeDocument.findMany.mockResolvedValue([
      row({ key: 'secret' }),
    ]);
    const page = await service.list(owner, EMP, query());
    expect(JSON.stringify(page)).not.toContain('secret');
  });

  it('matches the search on the file name, ignoring case', async () => {
    const { prisma, service } = setup();
    await service.list(accounts, EMP, query({ q: 'offer' }));
    expect(prisma.employeeDocument.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          employeeId: EMP,
          archivedAt: null,
          fileName: { contains: 'offer', mode: 'insensitive' },
        },
      }),
    );
  });

  it('lets a person read their own list', async () => {
    const { service } = setup();
    await expect(service.list(self, EMP, query())).resolves.toMatchObject({
      total: 0,
    });
  });

  it('answers 403 before looking anyone up when a non-managing role reads another person', async () => {
    const { prisma, service } = setup();
    for (const caller of [self, manager]) {
      await expect(service.list(caller, OTHER, query())).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    }
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
    expect(prisma.employeeDocument.findMany).not.toHaveBeenCalled();
  });

  it('answers 404 for a person who does not exist', async () => {
    const { prisma, service } = setup();
    prisma.user.findFirst.mockResolvedValue(null);
    await expect(service.list(owner, EMP, query())).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('fails loudly when a stored row has an unknown type', async () => {
    const { prisma, service } = setup();
    prisma.employeeDocument.findMany.mockResolvedValue([
      row({ mimeType: 'text/html' }),
    ]);
    await expect(service.list(owner, EMP, query())).rejects.toThrow(
      `Document ${DOC} has an unknown type.`,
    );
  });
});

describe('EmployeeDocumentsService.upload', () => {
  it('stores the file, records the uploader and returns the metadata', async () => {
    const { prisma, storage, service } = setup();
    const res = await service.upload(accounts, EMP, upload());
    expect(res.fileName).toBe('Offer Letter.pdf');
    expect(storage.newKey).toHaveBeenCalledWith('.pdf');
    expect(storage.write).toHaveBeenCalledWith(
      'new-key.pdf',
      expect.any(Buffer),
    );
    expect(prisma.employeeDocument.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          employeeId: EMP,
          key: 'new-key.pdf',
          fileName: 'Offer Letter.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 5,
          uploadedById: accounts.id,
        },
      }),
    );
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('stores a .jpeg as .jpg with the type from the bytes, not the name', async () => {
    const { prisma, storage, service } = setup();
    await service.upload(
      owner,
      EMP,
      upload([0xff, 0xd8, 0xff, 0xe0], { originalname: 'photo.JPEG' }),
    );
    expect(storage.newKey).toHaveBeenCalledWith('.jpg');
    expect(prisma.employeeDocument.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ mimeType: 'image/jpeg' }) as unknown,
      }),
    );
  });

  it('accepts a PNG', async () => {
    const { storage, service } = setup();
    await service.upload(
      owner,
      EMP,
      upload([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], {
        originalname: 'id.png',
      }),
    );
    expect(storage.newKey).toHaveBeenCalledWith('.png');
  });

  it('refuses a role that may not change documents, also on their own record', async () => {
    const { prisma, storage, service } = setup();
    for (const caller of [self, manager]) {
      await expect(
        service.upload(caller, EMP, upload()),
      ).rejects.toBeInstanceOf(ForbiddenException);
    }
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('checks the person before the file', async () => {
    const { prisma, service } = setup();
    prisma.user.findFirst.mockResolvedValue(null);
    await expect(service.upload(owner, EMP, undefined)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('rejects a missing, empty, oversize or mismatched file before writing anything', async () => {
    const { storage, service } = setup();
    await expect(service.upload(owner, EMP, undefined)).rejects.toThrow(
      'Choose a document to upload.',
    );
    await expect(
      service.upload(owner, EMP, upload([], { size: 0 })),
    ).rejects.toThrow('The document is empty.');
    await expect(
      service.upload(
        owner,
        EMP,
        upload(undefined, { size: EMPLOYEE_DOCUMENT_MAX_BYTES + 1 }),
      ),
    ).rejects.toThrow('2 MB or smaller');
    // Wrong extension, and a right extension with the wrong first bytes.
    await expect(
      service.upload(owner, EMP, upload(undefined, { originalname: 'a.docx' })),
    ).rejects.toThrow('The document must be a PDF, JPG or PNG file.');
    await expect(
      service.upload(owner, EMP, upload([0x4d, 0x5a, 0x90, 0x00])),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('accepts a file of exactly the size limit', async () => {
    const { service } = setup();
    await expect(
      service.upload(
        owner,
        EMP,
        upload(undefined, { size: EMPLOYEE_DOCUMENT_MAX_BYTES }),
      ),
    ).resolves.toBeDefined();
  });

  it('removes the orphan file when the row cannot be saved, and rethrows', async () => {
    const { prisma, storage, service } = setup();
    prisma.employeeDocument.create.mockRejectedValue(new Error('db down'));
    await expect(service.upload(owner, EMP, upload())).rejects.toThrow(
      'db down',
    );
    expect(storage.remove).toHaveBeenCalledWith('new-key.pdf');
  });

  it('uses a fallback name when the file name is only the extension', async () => {
    const { prisma, service } = setup();
    await service.upload(
      owner,
      EMP,
      upload(undefined, { originalname: ' .pdf' }),
    );
    expect(prisma.employeeDocument.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ fileName: 'document.pdf' }) as unknown,
      }),
    );
  });
});

describe('EmployeeDocumentsService.download', () => {
  const stream = Readable.from(['x']) as unknown as ReadStream;

  it('opens the live document of that employee and returns the stored name and type', async () => {
    const { prisma, storage, service } = setup();
    prisma.employeeDocument.findFirst.mockResolvedValue({
      id: DOC,
      key: 'k.pdf',
      fileName: 'Offer Letter.pdf',
      mimeType: 'application/pdf',
    });
    storage.read.mockResolvedValue({ stream, size: 99 });
    const res = await service.download(self, EMP, DOC);
    expect(res).toEqual({
      stream,
      fileName: 'Offer Letter.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 99,
    });
    expect(prisma.employeeDocument.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: DOC, employeeId: EMP, archivedAt: null },
      }),
    );
    expect(storage.read).toHaveBeenCalledWith('k.pdf');
  });

  it('answers 403 before any lookup for another person', async () => {
    const { prisma, service } = setup();
    await expect(service.download(self, OTHER, DOC)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
    expect(prisma.employeeDocument.findFirst).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown or archived document', async () => {
    const { storage, service } = setup();
    await expect(service.download(owner, EMP, DOC)).rejects.toThrow(
      'This document was not found.',
    );
    expect(storage.read).not.toHaveBeenCalled();
  });

  it('answers 404 when the file is gone from disk', async () => {
    const { prisma, storage, service } = setup();
    prisma.employeeDocument.findFirst.mockResolvedValue({
      id: DOC,
      key: 'k.pdf',
      fileName: 'a.pdf',
      mimeType: 'application/pdf',
    });
    storage.read.mockResolvedValue(null);
    await expect(service.download(owner, EMP, DOC)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('fails loudly on a stored unknown type', async () => {
    const { prisma, service } = setup();
    prisma.employeeDocument.findFirst.mockResolvedValue({
      id: DOC,
      key: 'k',
      fileName: 'a',
      mimeType: 'text/html',
    });
    await expect(service.download(owner, EMP, DOC)).rejects.toThrow(
      'unknown type',
    );
  });
});

describe('EmployeeDocumentsService.archive', () => {
  it('archives a live document, recording who and when, and keeps the file', async () => {
    const { prisma, storage, service } = setup();
    await service.archive(accounts, EMP, DOC);
    expect(prisma.employeeDocument.updateMany).toHaveBeenCalledWith({
      where: { id: DOC, employeeId: EMP, archivedAt: null },
      data: {
        archivedAt: expect.any(Date) as unknown,
        archivedById: accounts.id,
      },
    });
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('answers 404 when nothing was archived (already archived, or another employee)', async () => {
    const { prisma, service } = setup();
    prisma.employeeDocument.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.archive(owner, EMP, DOC)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('refuses roles that may not change documents before anything is read', async () => {
    const { prisma, service } = setup();
    for (const caller of [self, manager]) {
      await expect(service.archive(caller, EMP, DOC)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    }
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
    expect(prisma.employeeDocument.updateMany).not.toHaveBeenCalled();
  });

  it('answers 404 for a person who does not exist', async () => {
    const { prisma, service } = setup();
    prisma.user.findFirst.mockResolvedValue(null);
    await expect(service.archive(owner, EMP, DOC)).rejects.toThrow(
      'This person was not found.',
    );
    expect(prisma.employeeDocument.updateMany).not.toHaveBeenCalled();
  });
});
