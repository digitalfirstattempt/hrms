import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  VENDOR_AGREEMENT_CHANGED,
  VENDOR_AGREEMENT_DEFAULT_BODY,
  VENDOR_AGREEMENT_DEFAULT_VERSION,
} from '@fa/shared';
import type { UploadedResume } from '../candidates/resume-file.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AGREEMENT_MAX_BYTES } from './agreement-file.js';
import { AGREEMENT_TOO_LARGE } from './agreement-upload.interceptor.js';
import { notifyAgreementPublished } from './vendor-agreement-notices.js';
import { VendorAgreementTermsService } from './vendor-agreement-terms.service.js';
import type { FileStorageService } from '../common/file-storage.service.js';

vi.mock('./vendor-agreement-notices.js', () => ({
  notifyAgreementPublished: vi.fn().mockResolvedValue(0),
}));

function build(latest: { version: number; body: string } | null) {
  const create = vi.fn(
    ({ data }: { data: { version: number; body: string } }) =>
      Promise.resolve({ ...data, createdAt: new Date('2026-11-13T00:00:00Z') }),
  );
  const tx = {
    $executeRaw: vi.fn(() => Promise.resolve(1)),
    vendorAgreementTerm: {
      findFirst: vi.fn(() =>
        Promise.resolve(latest && { ...latest, createdAt: new Date() }),
      ),
      create,
    },
  };
  const prisma = {
    ...tx,
    $transaction: (fn: (t: typeof tx) => unknown) => fn(tx),
  } as unknown as PrismaService;
  return {
    service: new VendorAgreementTermsService(prisma, {} as FileStorageService),
    create,
  };
}

const operator = {
  id: 'u',
  role: 'BOSS',
  agencyId: 'a',
  platformAdmin: false,
} as const;

const portalMain = {
  id: 'v',
  userId: 'vu',
  isMain: true,
  contactName: 'Deepa',
  email: 'deepa@vendor.test',
} as const;

function buildAcceptance(opts: { version: number; existing?: boolean }) {
  const create = vi.fn(() => Promise.resolve({}));
  const tx = {
    $executeRaw: vi.fn(() => Promise.resolve(1)),
    vendorAgreementTerm: {
      findFirst: vi.fn(() =>
        Promise.resolve({
          version: opts.version,
          body: 'Two',
          createdAt: new Date(),
        }),
      ),
    },
    vendorAgreementAcceptance: {
      findUnique: vi.fn(() =>
        Promise.resolve(opts.existing ? { id: 'a' } : null),
      ),
      findFirst: vi.fn(() => Promise.resolve({ version: opts.version })),
      create,
      update: vi.fn(),
      updateMany: vi.fn(),
      delete: vi.fn(),
      deleteMany: vi.fn(),
    },
  };
  const prisma = {
    $transaction: (fn: (t: typeof tx) => unknown) => fn(tx),
  } as unknown as PrismaService;
  return {
    service: new VendorAgreementTermsService(prisma, {} as FileStorageService),
    tx,
    create,
  };
}

describe('acceptAsVendor (T-1718, D-1718)', () => {
  it('records the vendor login, its name and the time, and never touches an earlier acceptance', async () => {
    const { service, tx, create } = buildAcceptance({ version: 2 });
    const now = new Date('2026-11-15T10:00:00Z');
    const status = await service.acceptAsVendor(portalMain, 2, now);
    expect(status.accepted).toBe(true);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({
      data: {
        vendorId: 'v',
        version: 2,
        bodySnapshot: 'Two',
        acceptanceMethod: 'VENDOR_PORTAL',
        acceptedByVendorUserId: 'vu',
        acceptedByName: 'Deepa <deepa@vendor.test>',
        acceptedAt: now,
      },
    });
    const acceptance = tx.vendorAgreementAcceptance;
    expect(acceptance.update).not.toHaveBeenCalled();
    expect(acceptance.updateMany).not.toHaveBeenCalled();
    expect(acceptance.delete).not.toHaveBeenCalled();
    expect(acceptance.deleteMany).not.toHaveBeenCalled();
  });

  it('is a no-op when the vendor already accepted that version', async () => {
    const { service, create } = buildAcceptance({ version: 2, existing: true });
    await service.acceptAsVendor(portalMain, 2);
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses a version that is no longer in force', async () => {
    const { service, create } = buildAcceptance({ version: 3 });
    await expect(service.acceptAsVendor(portalMain, 2)).rejects.toThrow(
      ConflictException,
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses a recruiter seat', async () => {
    const { service, create } = buildAcceptance({ version: 2 });
    await expect(
      service.acceptAsVendor({ ...portalMain, isMain: false }, 2),
    ).rejects.toThrow(ForbiddenException);
    expect(create).not.toHaveBeenCalled();
  });
});

describe('VendorAgreementTermsService', () => {
  it('reads the shipped version while nothing is published', async () => {
    const { service } = build(null);
    expect((await service.current()).version).toBe(
      VENDOR_AGREEMENT_DEFAULT_VERSION,
    );
  });

  it('reads the highest published version', async () => {
    const { service } = build({ version: 4, body: 'Four' });
    expect(await service.current()).toMatchObject({ version: 4, body: 'Four' });
  });

  it('refuses a caller who is not a platform admin', async () => {
    const { service, create } = build(null);
    await expect(
      service.publish(operator, { body: 'x' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(create).not.toHaveBeenCalled();
  });
});

const PLATFORM_AGENCY = '00000000-0000-4000-8000-000000000001';

const PLATFORM_ADMIN = {
  id: 'admin',
  role: 'BOSS',
  agencyId: PLATFORM_AGENCY,
  platformAdmin: true,
} as const;

describe('platform admin check', () => {
  it('needs the platform flag on an Owner of the platform agency', async () => {
    const tenantOwner = { ...PLATFORM_ADMIN, agencyId: 'tenant' };
    const { service } = buildFull();
    await expect(
      service.versions(tenantOwner, { page: 1, pageSize: 10 }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.versions(
        { ...PLATFORM_ADMIN, agencyId: PLATFORM_AGENCY, platformAdmin: false },
        { page: 1, pageSize: 10 },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});

const day = new Date('2026-11-13T00:00:00.000Z');
const pdfFile = (over: Partial<UploadedResume> = {}): UploadedResume => {
  const buffer = Buffer.from('%PDF-1.4 terms');
  return {
    originalname: 'Vendor Terms.pdf',
    size: buffer.length,
    buffer,
    ...over,
  };
};

function buildFull(
  opts: {
    latest?: {
      version: number;
      body: string;
      pdfFileName?: string | null;
      pdfSizeBytes?: number | null;
      pdfKey?: string | null;
      pdfMimeType?: string | null;
    } | null;
    acceptances?: { version: number; _count: { _all: number } }[];
  } = {},
) {
  const latest = opts.latest === undefined ? null : opts.latest;
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    vendorAgreementTerm: {
      findFirst: vi.fn().mockResolvedValue(
        latest && {
          pdfFileName: null,
          pdfSizeBytes: null,
          createdAt: day,
          ...latest,
        },
      ),
      create: vi.fn(({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve({
          pdfFileName: null,
          pdfSizeBytes: null,
          ...data,
          createdAt: day,
        }),
      ),
    },
    vendorAgreementAcceptance: {
      create: vi.fn().mockResolvedValue({}),
      findUnique: vi.fn().mockResolvedValue(null),
      findFirst: vi.fn().mockResolvedValue(null),
      groupBy: vi.fn().mockResolvedValue(opts.acceptances ?? []),
    },
  };
  const prisma = {
    vendor: { findFirst: vi.fn().mockResolvedValue({ id: 'v1' }) },
    vendorAgreementTerm: {
      ...tx.vendorAgreementTerm,
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    vendorAgreementAcceptance: tx.vendorAgreementAcceptance,
    $transaction: vi.fn(async (arg: unknown, options?: unknown) => {
      void options;
      return typeof arg === 'function'
        ? (arg as (t: typeof tx) => Promise<unknown>)(tx)
        : Promise.all(arg as Promise<unknown>[]);
    }),
  };
  const storage = {
    newKey: vi.fn().mockReturnValue('terms-key.pdf'),
    write: vi.fn().mockResolvedValue(undefined),
    remove: vi.fn().mockResolvedValue(undefined),
    read: vi.fn(),
  };
  const service = new VendorAgreementTermsService(
    prisma as unknown as PrismaService,
    storage as unknown as FileStorageService,
  );
  return { service, prisma, tx, storage };
}

describe('VendorAgreementTermsService.current (response shape)', () => {
  it('returns the built-in body with no publish time and no pdf while nothing is published', async () => {
    const { service } = buildFull();
    expect(await service.current()).toEqual({
      version: VENDOR_AGREEMENT_DEFAULT_VERSION,
      body: VENDOR_AGREEMENT_DEFAULT_BODY,
      publishedAt: null,
      pdf: null,
    });
  });

  it('shows the pdf only when name and size are both set', async () => {
    const half = buildFull({
      latest: {
        version: 2,
        body: 'Two',
        pdfFileName: 'a.pdf',
        pdfSizeBytes: null,
      },
    });
    expect((await half.service.current()).pdf).toBeNull();
    const full = buildFull({
      latest: {
        version: 2,
        body: 'Two',
        pdfFileName: 'a.pdf',
        pdfSizeBytes: 0,
      },
    });
    expect(await full.service.current()).toMatchObject({
      publishedAt: day.toISOString(),
      pdf: { fileName: 'a.pdf', sizeBytes: 0 },
    });
  });
});

describe('VendorAgreementTermsService.versions', () => {
  const query = { page: 2, pageSize: 10 };

  it('refuses a tenant Owner before any query', async () => {
    const { service, prisma } = buildFull();
    await expect(
      service.versions({ ...PLATFORM_ADMIN, platformAdmin: false }, query),
    ).rejects.toThrow('You do not have permission to do this.');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('pages newest first and counts acceptances per version, 0 when none', async () => {
    const { service, prisma, tx } = buildFull({
      acceptances: [{ version: 3, _count: { _all: 2 } }],
    });
    prisma.vendorAgreementTerm.findMany.mockResolvedValue([
      {
        version: 3,
        body: 'Three',
        createdAt: day,
        pdfFileName: null,
        pdfSizeBytes: null,
        createdBy: { id: 'admin', name: 'Deepa', role: 'BOSS' },
      },
      {
        version: 2,
        body: 'Two',
        createdAt: day,
        pdfFileName: 'two.pdf',
        pdfSizeBytes: 10,
        createdBy: { id: 'admin', name: 'Deepa', role: 'BOSS' },
      },
    ]);
    prisma.vendorAgreementTerm.count.mockResolvedValue(12);
    const page = await service.versions(PLATFORM_ADMIN, query);
    expect(prisma.vendorAgreementTerm.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: { version: 'desc' },
        skip: 10,
        take: 10,
      }),
    );
    expect(tx.vendorAgreementAcceptance.groupBy).toHaveBeenCalledWith({
      by: ['version'],
      where: { version: { in: [3, 2] } },
      orderBy: { version: 'asc' },
      _count: { _all: true },
    });
    expect(page.total).toBe(12);
    expect(page.items.map((i) => [i.version, i.acceptedCount])).toEqual([
      [3, 2],
      [2, 0],
    ]);
    expect(page.items[0]).toMatchObject({
      publishedAt: day.toISOString(),
      publishedBy: { name: 'Deepa' },
      pdf: null,
    });
    expect(page.items[1]?.pdf).toEqual({ fileName: 'two.pdf', sizeBytes: 10 });
  });

  it('returns an empty page past the end without error and still reports the total', async () => {
    const { service, prisma, tx } = buildFull();
    prisma.vendorAgreementTerm.count.mockResolvedValue(5);
    const page = await service.versions(PLATFORM_ADMIN, {
      page: 9,
      pageSize: 10,
    });
    expect(page).toEqual({ items: [], total: 5, page: 9, pageSize: 10 });
    expect(tx.vendorAgreementAcceptance.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({ where: { version: { in: [] } } }),
    );
  });
});

describe('VendorAgreementTermsService.publish', () => {
  it('without a file creates the next version, tells vendors in the same transaction and stores no file', async () => {
    const { service, prisma, tx, storage } = buildFull({
      latest: { version: 4, body: 'Four' },
    });
    const res = await service.publish(PLATFORM_ADMIN, { body: 'Five' });
    expect(tx.vendorAgreementTerm.create).toHaveBeenCalledWith({
      data: { version: 5, body: 'Five', createdById: 'admin' },
      select: expect.any(Object) as unknown,
    });
    expect(notifyAgreementPublished).toHaveBeenCalledWith(tx, 5);
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      timeout: 60_000,
      maxWait: 10_000,
    });
    expect(storage.write).not.toHaveBeenCalled();
    expect(storage.remove).not.toHaveBeenCalled();
    expect(res).toMatchObject({ version: 5, body: 'Five', pdf: null });
  });

  it('takes the advisory lock before it reads the current version', async () => {
    const { service, tx } = buildFull({ latest: { version: 4, body: 'Four' } });
    await service.publish(PLATFORM_ADMIN, { body: 'Five' });
    expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.vendorAgreementTerm.findFirst.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('numbers the first published version after the built-in one', async () => {
    const { service, tx } = buildFull();
    await service.publish(PLATFORM_ADMIN, { body: 'Two' });
    expect(tx.vendorAgreementTerm.create.mock.calls[0]?.[0]).toMatchObject({
      data: { version: VENDOR_AGREEMENT_DEFAULT_VERSION + 1 },
    });
  });

  it.each([
    [
      'an empty file',
      pdfFile({ size: 0, buffer: Buffer.alloc(0) }),
      'The agreement file is empty.',
    ],
    [
      'an oversize file',
      pdfFile({ size: AGREEMENT_MAX_BYTES + 1 }),
      AGREEMENT_TOO_LARGE,
    ],
    [
      'a file that is not a PDF',
      pdfFile({ buffer: Buffer.from('plain text'), size: 10 }),
      'The agreement must be a PDF file.',
    ],
  ])('400s %s and stores nothing', async (_n, file, message) => {
    const { service, storage, prisma } = buildFull();
    const err = await service
      .publish(PLATFORM_ADMIN, { body: 'x' }, file)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as BadRequestException).message).toBe(message);
    expect(storage.write).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('accepts exactly the maximum size', async () => {
    const { service, storage } = buildFull();
    await service.publish(
      PLATFORM_ADMIN,
      { body: 'x' },
      pdfFile({ size: AGREEMENT_MAX_BYTES }),
    );
    expect(storage.write).toHaveBeenCalledTimes(1);
  });

  it('stores the PDF once and keeps its name, type and size on the version', async () => {
    const { service, tx, storage } = buildFull();
    const file = pdfFile();
    const res = await service.publish(PLATFORM_ADMIN, { body: 'x' }, file);
    expect(storage.newKey).toHaveBeenCalledWith('.pdf');
    expect(storage.write).toHaveBeenCalledTimes(1);
    expect(storage.write).toHaveBeenCalledWith('terms-key.pdf', file.buffer);
    expect(tx.vendorAgreementTerm.create).toHaveBeenCalledWith({
      data: {
        version: 2,
        body: 'x',
        createdById: 'admin',
        pdfKey: 'terms-key.pdf',
        pdfFileName: 'Vendor Terms.pdf',
        pdfMimeType: 'application/pdf',
        pdfSizeBytes: file.size,
      },
      select: expect.any(Object) as unknown,
    });
    expect(res.pdf).toEqual({
      fileName: 'Vendor Terms.pdf',
      sizeBytes: file.size,
    });
  });

  it('removes the stored PDF and rethrows when the transaction fails', async () => {
    const { service, storage } = buildFull();
    const boom = new Error('notify failed');
    vi.mocked(notifyAgreementPublished).mockRejectedValueOnce(boom);
    await expect(
      service.publish(PLATFORM_ADMIN, { body: 'x' }, pdfFile()),
    ).rejects.toBe(boom);
    expect(storage.remove).toHaveBeenCalledWith('terms-key.pdf');
  });

  it('rethrows the original error when removing the stored PDF also fails', async () => {
    const { service, storage } = buildFull();
    const boom = new Error('notify failed');
    vi.mocked(notifyAgreementPublished).mockRejectedValueOnce(boom);
    storage.remove.mockRejectedValue(new Error('disk busy'));
    await expect(
      service.publish(PLATFORM_ADMIN, { body: 'x' }, pdfFile()),
    ).rejects.toBe(boom);
  });

  it('removes nothing when a publish with no file fails', async () => {
    const { service, storage } = buildFull();
    vi.mocked(notifyAgreementPublished).mockRejectedValueOnce(new Error('x'));
    await expect(
      service.publish(PLATFORM_ADMIN, { body: 'x' }),
    ).rejects.toThrow('x');
    expect(storage.remove).not.toHaveBeenCalled();
  });
});

describe('VendorAgreementTermsService.currentPdf', () => {
  const stored = {
    version: 2,
    body: 'Two',
    pdfKey: 'k.pdf',
    pdfFileName: 'Terms.pdf',
    pdfMimeType: 'application/pdf',
  };

  it.each([
    ['no version row', null],
    ['no key', { ...stored, pdfKey: null }],
    ['no name', { ...stored, pdfFileName: null }],
    ['no mime type', { ...stored, pdfMimeType: null }],
  ])('404s when there is %s', async (_n, latest) => {
    const { service, storage } = buildFull({ latest });
    await expect(service.currentPdf()).rejects.toThrow(
      'This agreement version has no PDF.',
    );
    expect(storage.read).not.toHaveBeenCalled();
  });

  it('404s and logs when the stored file is gone', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    const { service, storage } = buildFull({ latest: stored });
    storage.read.mockResolvedValue(null);
    await expect(service.currentPdf()).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(error).toHaveBeenCalledWith('Vendor agreement PDF file is missing.');
    error.mockRestore();
  });

  it('returns the stream and metadata of the version in force', async () => {
    const { service, storage, prisma } = buildFull({ latest: stored });
    const stream = {} as never;
    storage.read.mockResolvedValue({ stream, size: 4096 });
    expect(await service.currentPdf()).toEqual({
      stream,
      fileName: 'Terms.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 4096,
    });
    expect(storage.read).toHaveBeenCalledWith('k.pdf');
    expect(prisma.vendorAgreementTerm.findFirst).toHaveBeenCalledWith({
      orderBy: { version: 'desc' },
      select: { pdfKey: true, pdfFileName: true, pdfMimeType: true },
    });
  });
});

describe('VendorAgreementTermsService.status', () => {
  const caller = { id: 'u1', role: 'MANAGER', agencyId: 'a' } as const;

  it('404s a vendor outside scope and reads no status', async () => {
    const { service, prisma } = buildFull();
    prisma.vendor.findFirst.mockResolvedValue(null);
    await expect(service.status(caller, 'v1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.vendor.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: 'v1' }, { ownerId: 'u1' }, {}] },
      select: { id: true },
    });
    expect(prisma.vendorAgreementTerm.findFirst).not.toHaveBeenCalled();
  });

  it('answers with where the vendor stands on the version in force', async () => {
    const { service, tx } = buildFull({
      latest: { version: 3, body: 'Three' },
    });
    tx.vendorAgreementAcceptance.findFirst.mockResolvedValue({ version: 2 });
    expect(await service.status(caller, 'v1')).toEqual({
      acceptedVersion: 2,
      currentVersion: 3,
      accepted: false,
      state: 'REACCEPTANCE_PENDING',
    });
    expect(tx.vendorAgreementAcceptance.findFirst).toHaveBeenCalledWith({
      where: { vendorId: 'v1' },
      orderBy: { version: 'desc' },
      select: { version: true },
    });
  });
});

describe('VendorAgreementTermsService.acceptAtRegistration', () => {
  const now = new Date('2026-12-06T05:00:00.000Z');

  it('409s when the submitted version is not the one in force and writes nothing', async () => {
    const { service, tx } = buildFull({
      latest: { version: 3, body: 'Three' },
    });
    const err = await service
      .acceptAtRegistration(tx as never, 'v1', 2, 'Deepa', now)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect((err as ConflictException).message).toBe(VENDOR_AGREEMENT_CHANGED);
    expect(tx.vendorAgreementAcceptance.create).not.toHaveBeenCalled();
  });

  it('writes a self-registration acceptance with the body snapshot and the name as sent', async () => {
    const { service, tx } = buildFull({
      latest: { version: 3, body: 'Three' },
    });
    await service.acceptAtRegistration(tx as never, 'v1', 3, 'Deepa', now);
    expect(tx.vendorAgreementAcceptance.create).toHaveBeenCalledWith({
      data: {
        vendorId: 'v1',
        version: 3,
        bodySnapshot: 'Three',
        acceptanceMethod: 'SELF_REGISTRATION',
        acceptedByName: 'Deepa',
        acceptedAt: now,
      },
    });
  });

  it('accepts the built-in version while nothing is published', async () => {
    const { service, tx } = buildFull();
    await service.acceptAtRegistration(
      tx as never,
      'v1',
      VENDOR_AGREEMENT_DEFAULT_VERSION,
      'Deepa',
      now,
    );
    expect(
      tx.vendorAgreementAcceptance.create.mock.calls[0]?.[0],
    ).toMatchObject({
      data: { bodySnapshot: VENDOR_AGREEMENT_DEFAULT_BODY },
    });
  });
});

describe('acceptAsVendor (concurrent duplicate)', () => {
  const unique = () =>
    new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
      code: 'P2002',
      clientVersion: 'test',
    });

  it('treats a parallel accept that won the unique key as a no-op and answers with the status', async () => {
    const { service, tx, prisma } = buildFull({
      latest: { version: 2, body: 'Two' },
    });
    tx.vendorAgreementAcceptance.create.mockRejectedValue(unique());
    // After the lost race the other request's row is visible to a fresh read.
    prisma.vendorAgreementAcceptance.findFirst.mockResolvedValue({
      version: 2,
    });
    const status = await service.acceptAsVendor(portalMain, 2);
    expect(status).toMatchObject({
      accepted: true,
      acceptedVersion: 2,
      currentVersion: 2,
    });
  });

  it('rethrows any other failure of the write', async () => {
    const { service, tx } = buildFull({ latest: { version: 2, body: 'Two' } });
    const boom = new Error('db down');
    tx.vendorAgreementAcceptance.create.mockRejectedValue(boom);
    await expect(service.acceptAsVendor(portalMain, 2)).rejects.toBe(boom);
  });
});
