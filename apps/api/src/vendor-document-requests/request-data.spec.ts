import { Readable } from 'node:stream';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  EMPLOYEE_DOCUMENT_MAX_BYTES,
  VENDOR_DOC_REQUEST_MAX_FILES,
  VENDOR_DOC_REQUEST_REJECTED_MESSAGE,
  VENDOR_DOC_REQUEST_UPLOAD_STATUSES,
  type VendorDocRequestStatus,
} from '@fa/shared';
import { createNotifications } from '../common/create-notifications.js';
import type { FileStorageService } from '../common/file-storage.service.js';
import { DOCUMENT_TOO_LARGE } from '../employees/document-upload.interceptor.js';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { VENDOR_NOT_FOUND } from '../vendors/vendor-access.js';
import {
  addVersion,
  FILE_NOT_FOUND,
  lockRequest,
  lockVendorOpen,
  openVersion,
  portalRequestResponse,
  recordStep,
  REQUEST_NOT_FOUND,
  staffRequestResponse,
} from './request-data.js';

vi.mock('../common/create-notifications.js', () => ({
  createNotifications: vi.fn().mockResolvedValue(0),
}));

const AGENCY = '00000000-0000-4000-8000-000000000001';
const VENDOR = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const OTHER_VENDOR = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const REQUEST = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const OWNER = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const MANAGER = '1e0f9a8b-7c6d-4e4f-8a3b-8c2d9a8b7c6d';
const STAFF = 'aaaaaaaa-0b7d-4c1e-9a55-2d3f4b5c6d7e';

const when = new Date('2026-12-04T05:30:00.000Z');
const file = (id: string, version: number) => ({
  id,
  version,
  fileName: 'pan.pdf',
  mimeType: 'application/pdf',
  sizeBytes: 100,
  createdAt: when,
});

const staffRow = (
  status: VendorDocRequestStatus,
  events: { comment: string | null }[] = [],
) => ({
  id: REQUEST,
  kind: 'PAN_CARD' as const,
  label: 'PAN card',
  status,
  createdAt: when,
  createdBy: { id: STAFF, name: 'Deepa', role: 'MANAGER' as const },
  files: [file('f1', 1)],
  events,
});

describe('staffRequestResponse', () => {
  it('shows canAct only when the caller may act and the request is open', () => {
    expect(staffRequestResponse(staffRow('SUBMITTED'), true).canAct).toBe(true);
    expect(staffRequestResponse(staffRow('SUBMITTED'), false).canAct).toBe(
      false,
    );
  });

  it.each<VendorDocRequestStatus>(['ACCEPTED', 'CANCELLED'])(
    'hides canAct on a closed (%s) request even for a caller who may act',
    (status) => {
      expect(staffRequestResponse(staffRow(status), true).canAct).toBe(false);
    },
  );

  it.each<VendorDocRequestStatus>(['REQUESTED', 'CORRECTION_NEEDED'])(
    'keeps canAct on an open (%s) request',
    (status) => {
      expect(staffRequestResponse(staffRow(status), true).canAct).toBe(true);
    },
  );

  it('reads the latest comment, or null with none', () => {
    expect(
      staffRequestResponse(staffRow('SUBMITTED', [{ comment: 'Redo' }]), true)
        .latestComment,
    ).toBe('Redo');
    expect(
      staffRequestResponse(staffRow('SUBMITTED'), true).latestComment,
    ).toBeNull();
    expect(
      staffRequestResponse(staffRow('SUBMITTED', [{ comment: null }]), true)
        .latestComment,
    ).toBeNull();
  });

  it('maps files to a version and an ISO uploadedAt, with no storage key', () => {
    const response = staffRequestResponse(staffRow('SUBMITTED'), true);
    expect(response.files).toEqual([
      {
        id: 'f1',
        version: 1,
        fileName: 'pan.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 100,
        uploadedAt: '2026-12-04T05:30:00.000Z',
      },
    ]);
    expect(response.createdAt).toBe('2026-12-04T05:30:00.000Z');
    expect(response.requestedBy).toEqual({
      id: STAFF,
      name: 'Deepa',
      role: 'MANAGER',
    });
    expect(JSON.stringify(response)).not.toContain('key');
  });
});

describe('portalRequestResponse', () => {
  const portalRow = (
    status: VendorDocRequestStatus,
    events: { actorId: string | null }[] = [],
  ) => ({
    id: REQUEST,
    kind: 'PAN_CARD' as const,
    label: 'PAN card',
    status,
    createdAt: when,
    files: [file('f1', 1)],
    events: events.map((e, i) => ({
      id: `e${i}`,
      kind: 'COMMENTED' as const,
      comment: 'Hello',
      fileVersion: null,
      actorId: e.actorId,
      createdAt: when,
    })),
  });

  it('allows an upload in a status that takes a file when the review is not rejected', () => {
    for (const status of VENDOR_DOC_REQUEST_UPLOAD_STATUSES) {
      expect(portalRequestResponse(portalRow(status), false).canUpload).toBe(
        true,
      );
    }
  });

  it('blocks an upload when the review is rejected', () => {
    expect(portalRequestResponse(portalRow('REQUESTED'), true).canUpload).toBe(
      false,
    );
  });

  it.each<VendorDocRequestStatus>(['SUBMITTED', 'ACCEPTED', 'CANCELLED'])(
    'blocks an upload in %s',
    (status) => {
      expect(portalRequestResponse(portalRow(status), false).canUpload).toBe(
        false,
      );
    },
  );

  it('marks a vendor-sent history row and never exposes the actor id', () => {
    const response = portalRequestResponse(
      portalRow('REQUESTED', [{ actorId: null }, { actorId: STAFF }]),
      false,
    );
    expect(response.history.map((h) => h.byVendor)).toEqual([true, false]);
    expect(response.history[0].at).toBe('2026-12-04T05:30:00.000Z');
    expect(JSON.stringify(response)).not.toContain(STAFF);
  });
});

function txOf(
  rows: unknown[] = [],
  extra: Record<string, unknown> = {},
): { tx: never; queryRaw: ReturnType<typeof vi.fn> } {
  const queryRaw = vi.fn().mockResolvedValue(rows);
  return { tx: { $queryRaw: queryRaw, ...extra } as never, queryRaw };
}

describe('lockVendorOpen', () => {
  it('answers 404 for a missing or archived vendor and locks only live rows', async () => {
    const { tx, queryRaw } = txOf([]);
    await expect(lockVendorOpen(tx, VENDOR)).rejects.toThrow(
      new NotFoundException(VENDOR_NOT_FOUND),
    );
    const sql = (queryRaw.mock.calls[0][0] as string[]).join('?');
    expect(sql).toContain('"archivedAt" IS NULL');
    expect(sql).toContain('FOR UPDATE');
    expect(queryRaw.mock.calls[0][1]).toBe(VENDOR);
  });

  it('answers 409 for a rejected vendor', async () => {
    const { tx } = txOf([
      {
        verificationStatus: 'REJECTED',
        name: 'Acme',
        code: 7,
        ownerId: OWNER,
        agencyId: AGENCY,
      },
    ]);
    await expect(lockVendorOpen(tx, VENDOR)).rejects.toThrow(
      new ConflictException(VENDOR_DOC_REQUEST_REJECTED_MESSAGE),
    );
  });

  it('returns exactly the notice fields for an open vendor', async () => {
    const { tx } = txOf([
      {
        verificationStatus: 'APPROVED',
        name: 'Acme',
        code: 7,
        ownerId: OWNER,
        agencyId: AGENCY,
      },
    ]);
    await expect(lockVendorOpen(tx, VENDOR)).resolves.toEqual({
      name: 'Acme',
      code: 7,
      ownerId: OWNER,
      agencyId: AGENCY,
    });
  });
});

describe('lockRequest', () => {
  it('answers 404 for a missing request', async () => {
    const { tx } = txOf([]);
    await expect(lockRequest(tx, REQUEST, VENDOR)).rejects.toThrow(
      new NotFoundException(REQUEST_NOT_FOUND),
    );
  });

  it('answers the same 404 for another vendor request', async () => {
    const { tx } = txOf([
      {
        status: 'SUBMITTED',
        fileCount: 1,
        label: 'PAN card',
        vendorId: OTHER_VENDOR,
      },
    ]);
    await expect(lockRequest(tx, REQUEST, VENDOR)).rejects.toThrow(
      new NotFoundException(REQUEST_NOT_FOUND),
    );
  });

  it('returns the status, file count and label without the vendor id', async () => {
    const { tx, queryRaw } = txOf([
      {
        status: 'SUBMITTED',
        fileCount: 2,
        label: 'PAN card',
        vendorId: VENDOR,
      },
    ]);
    await expect(lockRequest(tx, REQUEST, VENDOR)).resolves.toEqual({
      status: 'SUBMITTED',
      fileCount: 2,
      label: 'PAN card',
    });
    expect((queryRaw.mock.calls[0][0] as string[]).join('?')).toContain(
      'FOR UPDATE',
    );
  });
});

describe('recordStep', () => {
  const step = (extra: Record<string, unknown> = {}) => ({
    requestId: REQUEST,
    vendorId: VENDOR,
    current: 'SUBMITTED' as const,
    from: ['SUBMITTED'] as const,
    notAllowed: 'Not now.',
    to: 'ACCEPTED' as const,
    kind: 'ACCEPTED' as const,
    comment: 'Looks good',
    fileVersion: 2,
    actorId: STAFF,
    ...extra,
  });
  const txWith = (count: number) => {
    const delegates = {
      vendorDocumentRequest: {
        updateMany: vi.fn().mockResolvedValue({ count }),
      },
      vendorDocumentRequestEvent: { create: vi.fn() },
    };
    return { tx: delegates as never, ...delegates };
  };

  it('rejects a status outside the allowed list before writing', async () => {
    const { tx, vendorDocumentRequest, vendorDocumentRequestEvent } = txWith(1);
    await expect(recordStep(tx, step({ current: 'ACCEPTED' }))).rejects.toThrow(
      new ConflictException('Not now.'),
    );
    expect(vendorDocumentRequest.updateMany).not.toHaveBeenCalled();
    expect(vendorDocumentRequestEvent.create).not.toHaveBeenCalled();
  });

  it('answers 409 when the guarded update matches no row, and writes no history', async () => {
    const { tx, vendorDocumentRequestEvent } = txWith(0);
    await expect(recordStep(tx, step())).rejects.toThrow(
      new ConflictException('This request changed. Reload and try again.'),
    );
    expect(vendorDocumentRequestEvent.create).not.toHaveBeenCalled();
  });

  it('writes the guarded status change and the history row', async () => {
    const { tx, vendorDocumentRequest, vendorDocumentRequestEvent } = txWith(1);
    await recordStep(tx, step({ data: { fileCount: 3 } }));
    expect(vendorDocumentRequest.updateMany).toHaveBeenCalledWith({
      where: { id: REQUEST, status: 'SUBMITTED' },
      data: { status: 'ACCEPTED', fileCount: 3 },
    });
    expect(vendorDocumentRequestEvent.create).toHaveBeenCalledWith({
      data: {
        requestId: REQUEST,
        vendorId: VENDOR,
        kind: 'ACCEPTED',
        comment: 'Looks good',
        fileVersion: 2,
        actorId: STAFF,
      },
    });
  });
});

describe('addVersion', () => {
  const PDF = Buffer.from('%PDF-1.4 test');
  const upload = (extra: Record<string, unknown> = {}) => ({
    originalname: 'pan.pdf',
    size: PDF.length,
    buffer: PDF,
    ...extra,
  });
  const vendorRow = {
    verificationStatus: 'APPROVED',
    name: 'Acme',
    code: 7,
    ownerId: MANAGER,
    agencyId: AGENCY,
  };

  function setup(
    options: {
      status?: VendorDocRequestStatus;
      fileCount?: number;
      people?: { id: string }[];
      told?: { userId: string }[];
      updateCount?: number;
    } = {},
  ) {
    const queryRaw = vi
      .fn()
      .mockResolvedValueOnce([vendorRow])
      .mockResolvedValueOnce([
        {
          status: options.status ?? 'REQUESTED',
          fileCount: options.fileCount ?? 0,
          label: 'PAN card',
          vendorId: VENDOR,
        },
      ]);
    const tx = {
      $queryRaw: queryRaw,
      vendorDocumentRequest: {
        updateMany: vi
          .fn()
          .mockResolvedValue({ count: options.updateCount ?? 1 }),
      },
      vendorDocumentRequestEvent: { create: vi.fn() },
      vendorDocumentRequestFile: { create: vi.fn() },
      user: {
        findMany: vi
          .fn()
          .mockResolvedValue(
            options.people ?? [{ id: OWNER }, { id: MANAGER }],
          ),
      },
      notification: { findMany: vi.fn().mockResolvedValue(options.told ?? []) },
    };
    const prisma = {
      $transaction: vi.fn((run: (t: typeof tx) => Promise<unknown>) => run(tx)),
    };
    const storage = {
      newKey: vi.fn().mockReturnValue('key-1.pdf'),
      write: vi.fn().mockResolvedValue(undefined),
      remove: vi.fn().mockResolvedValue(undefined),
    };
    const limits = { assertWithin: vi.fn().mockResolvedValue(undefined) };
    const run = (...args: unknown[]) =>
      addVersion(
        prisma as unknown as PrismaService,
        storage as unknown as FileStorageService,
        limits as unknown as LimitsService,
        { id: REQUEST, vendorId: VENDOR },
        (args.length === 0 ? upload() : args[0]) as never,
      );
    return { tx, prisma, storage, limits, run };
  }

  beforeEach(() => {
    vi.mocked(createNotifications).mockClear();
  });

  it('rejects a missing file before touching storage', async () => {
    const { run, storage } = setup();
    await expect(run(undefined)).rejects.toThrow(
      new BadRequestException('Choose a file to upload.'),
    );
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('rejects an empty file', async () => {
    const { run, storage } = setup();
    await expect(run(upload({ size: 0 }))).rejects.toThrow(
      new BadRequestException('The file is empty.'),
    );
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('rejects a file one byte over the limit and accepts exactly the limit', async () => {
    const over = setup();
    await expect(
      over.run(upload({ size: EMPLOYEE_DOCUMENT_MAX_BYTES + 1 })),
    ).rejects.toThrow(new BadRequestException(DOCUMENT_TOO_LARGE));
    expect(over.storage.write).not.toHaveBeenCalled();
    const exact = setup();
    await exact.run(upload({ size: EMPLOYEE_DOCUMENT_MAX_BYTES }));
    expect(exact.storage.write).toHaveBeenCalledTimes(1);
  });

  it('rejects a file that is not a PDF, JPG or PNG by its first bytes', async () => {
    const { run, storage } = setup();
    await expect(
      run(upload({ buffer: Buffer.from('not a pdf at all') })),
    ).rejects.toThrow(
      new BadRequestException('The file must be a PDF, JPG or PNG.'),
    );
    await expect(run(upload({ originalname: 'pan.exe' }))).rejects.toThrow(
      BadRequestException,
    );
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('refuses a file past the per-request maximum and removes the stored bytes', async () => {
    const { run, storage, tx } = setup({
      fileCount: VENDOR_DOC_REQUEST_MAX_FILES,
    });
    await expect(run()).rejects.toThrow(
      new ConflictException(
        `A request holds at most ${VENDOR_DOC_REQUEST_MAX_FILES} files. Ask staff to open a new one.`,
      ),
    );
    expect(storage.remove).toHaveBeenCalledWith('key-1.pdf');
    expect(tx.vendorDocumentRequestFile.create).not.toHaveBeenCalled();
  });

  it('stores the version just under the maximum', async () => {
    const { run, tx } = setup({ fileCount: VENDOR_DOC_REQUEST_MAX_FILES - 1 });
    await run();
    expect(tx.vendorDocumentRequestFile.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ version: VENDOR_DOC_REQUEST_MAX_FILES }),
    });
  });

  it('checks the storage limit of the vendor agency with the file size', async () => {
    const { run, limits, tx } = setup();
    await run();
    expect(limits.assertWithin).toHaveBeenCalledWith(
      tx,
      AGENCY,
      'STORAGE_BYTES',
      PDF.length,
    );
  });

  it('removes the stored file and rethrows when the plan limit refuses', async () => {
    const { run, limits, storage } = setup();
    const refusal = new ConflictException('Storage is full.');
    limits.assertWithin.mockRejectedValue(refusal);
    await expect(run()).rejects.toBe(refusal);
    expect(storage.remove).toHaveBeenCalledWith('key-1.pdf');
  });

  it('marks a first upload SUBMITTED and writes the file row', async () => {
    const { run, tx, storage } = setup({ status: 'REQUESTED', fileCount: 0 });
    await run();
    expect(storage.newKey).toHaveBeenCalledWith('.pdf');
    expect(storage.write).toHaveBeenCalledWith('key-1.pdf', PDF);
    expect(tx.vendorDocumentRequest.updateMany).toHaveBeenCalledWith({
      where: { id: REQUEST, status: 'REQUESTED' },
      data: { status: 'SUBMITTED', fileCount: 1 },
    });
    expect(tx.vendorDocumentRequestEvent.create).toHaveBeenCalledWith({
      data: {
        requestId: REQUEST,
        vendorId: VENDOR,
        kind: 'SUBMITTED',
        comment: null,
        fileVersion: 1,
        actorId: null,
      },
    });
    expect(tx.vendorDocumentRequestFile.create).toHaveBeenCalledWith({
      data: {
        requestId: REQUEST,
        version: 1,
        key: 'key-1.pdf',
        fileName: 'pan.pdf',
        mimeType: 'application/pdf',
        sizeBytes: PDF.length,
      },
    });
  });

  it('marks a later upload RESUBMITTED with the next version', async () => {
    const { run, tx } = setup({ status: 'CORRECTION_NEEDED', fileCount: 1 });
    await run();
    expect(tx.vendorDocumentRequestEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ kind: 'RESUBMITTED', fileVersion: 2 }),
    });
    expect(tx.vendorDocumentRequestFile.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ version: 2 }),
    });
  });

  it('stores the file that fills the request to its maximum and records that count', async () => {
    const { run, tx, storage } = setup({
      fileCount: VENDOR_DOC_REQUEST_MAX_FILES - 1,
    });
    await run();
    expect(tx.vendorDocumentRequest.updateMany).toHaveBeenCalledWith({
      where: { id: REQUEST, status: 'REQUESTED' },
      data: { status: 'SUBMITTED', fileCount: VENDOR_DOC_REQUEST_MAX_FILES },
    });
    expect(tx.vendorDocumentRequestEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        fileVersion: VENDOR_DOC_REQUEST_MAX_FILES,
      }),
    });
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it.each<VendorDocRequestStatus>(['ACCEPTED', 'CANCELLED'])(
    'removes the stored bytes and writes no row or notice for a file on a %s request',
    async (status) => {
      const { run, storage, tx } = setup({ status, fileCount: 1 });
      await expect(run()).rejects.toThrow(ConflictException);
      expect(storage.write).toHaveBeenCalledTimes(1);
      expect(storage.remove).toHaveBeenCalledWith('key-1.pdf');
      expect(tx.vendorDocumentRequest.updateMany).not.toHaveBeenCalled();
      expect(tx.vendorDocumentRequestEvent.create).not.toHaveBeenCalled();
      expect(tx.vendorDocumentRequestFile.create).not.toHaveBeenCalled();
      expect(createNotifications).not.toHaveBeenCalled();
    },
  );

  it('refuses a file while one is with staff, with its own sentence, and cleans up', async () => {
    const { run, storage } = setup({ status: 'SUBMITTED', fileCount: 1 });
    await expect(run()).rejects.toThrow(
      new ConflictException('Your file is already with staff for review.'),
    );
    expect(storage.remove).toHaveBeenCalledWith('key-1.pdf');
  });

  it.each<VendorDocRequestStatus>(['ACCEPTED', 'CANCELLED'])(
    'refuses a file on a %s request',
    async (status) => {
      const { run } = setup({ status });
      await expect(run()).rejects.toThrow(
        new ConflictException(
          'This request is closed; it takes no more files.',
        ),
      );
    },
  );

  it('answers 409 and removes the file when the status moved under the vendor', async () => {
    const { run, storage, tx } = setup({ updateCount: 0 });
    await expect(run()).rejects.toThrow(
      new ConflictException('This request changed. Reload and try again.'),
    );
    expect(storage.remove).toHaveBeenCalledWith('key-1.pdf');
    expect(tx.vendorDocumentRequestFile.create).not.toHaveBeenCalled();
  });

  it('never removes the stored file when the upload succeeds', async () => {
    const { run, storage } = setup();
    await run();
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('keeps the original error when removing the stored file fails too', async () => {
    const { run, storage, limits } = setup();
    const refusal = new ConflictException('Storage is full.');
    limits.assertWithin.mockRejectedValue(refusal);
    storage.remove.mockRejectedValue(new Error('disk gone'));
    await expect(run()).rejects.toBe(refusal);
  });

  describe('notice to staff', () => {
    it('tells the active Owners and the vendor manager of the vendor agency only', async () => {
      const { run, tx } = setup();
      await run();
      expect(tx.user.findMany).toHaveBeenCalledWith({
        where: {
          agencyId: AGENCY,
          archivedAt: null,
          OR: [{ role: 'BOSS' }, { id: MANAGER }],
        },
        select: { id: true },
      });
    });

    it('words a first file and a corrected file, with the vendor code padded', async () => {
      const first = setup({ status: 'REQUESTED' });
      await first.run();
      const rows = vi.mocked(createNotifications).mock.calls[0][1];
      expect(rows).toEqual([
        {
          userId: OWNER,
          kind: 'VENDOR_FILE_SUBMITTED',
          message: 'Acme (VEN-0007) sent a file for PAN card.',
        },
        {
          userId: MANAGER,
          kind: 'VENDOR_FILE_SUBMITTED',
          message: 'Acme (VEN-0007) sent a file for PAN card.',
        },
      ]);
      vi.mocked(createNotifications).mockClear();
      const again = setup({ status: 'CORRECTION_NEEDED', fileCount: 1 });
      await again.run();
      expect(vi.mocked(createNotifications).mock.calls[0][1][0]).toMatchObject({
        message: 'Acme (VEN-0007) sent a corrected file for PAN card.',
      });
    });

    it('stores the file and tells nobody when the agency has no active Owner and the vendor manager is gone', async () => {
      const { run, tx } = setup({ people: [] });
      await run();
      expect(tx.vendorDocumentRequestFile.create).toHaveBeenCalledTimes(1);
      expect(tx.notification.findMany).toHaveBeenCalledWith({
        where: expect.objectContaining({ userId: { in: [] } }),
        select: { userId: true },
      });
      expect(vi.mocked(createNotifications).mock.calls[0][1]).toEqual([]);
    });

    it('skips people with an unread notice about this vendor, and tells nobody when all have one', async () => {
      const some = setup({ told: [{ userId: OWNER }] });
      await some.run();
      expect(some.tx.notification.findMany).toHaveBeenCalledWith({
        where: {
          kind: 'VENDOR_FILE_SUBMITTED',
          readAt: null,
          userId: { in: [OWNER, MANAGER] },
          message: { startsWith: 'Acme (VEN-0007) ' },
        },
        select: { userId: true },
      });
      expect(
        vi.mocked(createNotifications).mock.calls[0][1].map((r) => r.userId),
      ).toEqual([MANAGER]);
      vi.mocked(createNotifications).mockClear();
      const all = setup({ told: [{ userId: OWNER }, { userId: MANAGER }] });
      await all.run();
      expect(vi.mocked(createNotifications).mock.calls[0][1]).toEqual([]);
    });
  });
});

describe('openVersion', () => {
  function setup(row: unknown, stored: unknown) {
    const prisma = {
      vendorDocumentRequestFile: { findFirst: vi.fn().mockResolvedValue(row) },
    };
    const storage = { read: vi.fn().mockResolvedValue(stored) };
    const run = () =>
      openVersion(
        prisma as unknown as PrismaService,
        storage as unknown as FileStorageService,
        REQUEST,
        'f1',
      );
    return { prisma, storage, run };
  }

  it('answers 404 for an unknown file and reads no storage', async () => {
    const { run, storage, prisma } = setup(null, null);
    await expect(run()).rejects.toThrow(new NotFoundException(FILE_NOT_FOUND));
    expect(prisma.vendorDocumentRequestFile.findFirst).toHaveBeenCalledWith({
      where: { id: 'f1', requestId: REQUEST },
      select: { id: true, key: true, fileName: true, mimeType: true },
    });
    expect(storage.read).not.toHaveBeenCalled();
  });

  it('answers 404 when the stored file is gone', async () => {
    const { run, storage } = setup(
      { id: 'f1', key: 'secret-key.pdf', fileName: 'a.pdf', mimeType: 'x' },
      null,
    );
    await expect(run()).rejects.toThrow(new NotFoundException(FILE_NOT_FOUND));
    expect(storage.read).toHaveBeenCalledWith('secret-key.pdf');
  });

  it('returns the stream with the row metadata and the stored size', async () => {
    const stream = Readable.from(['x']);
    const { run } = setup(
      {
        id: 'f1',
        key: 'secret-key.pdf',
        fileName: 'pan.pdf',
        mimeType: 'application/pdf',
      },
      { stream, size: 123 },
    );
    await expect(run()).resolves.toEqual({
      stream,
      fileName: 'pan.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 123,
    });
  });
});
