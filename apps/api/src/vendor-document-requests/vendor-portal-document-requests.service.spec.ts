import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  VENDOR_DOC_REQUEST_REJECTED_MESSAGE,
  type VendorDocRequestStatus,
} from '@fa/shared';
import type { FileStorageService } from '../common/file-storage.service.js';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  addVersion,
  openVersion,
  PORTAL_REQUEST_SELECT,
  REQUEST_NOT_FOUND,
} from './request-data.js';
import { VendorPortalDocumentRequestsService } from './vendor-portal-document-requests.service.js';

vi.mock('./request-data.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./request-data.js')>()),
  addVersion: vi.fn().mockResolvedValue(undefined),
  openVersion: vi.fn(),
}));

const VENDOR = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const REQUEST = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const FILE = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const when = new Date('2026-12-04T05:30:00.000Z');

const approved = { id: VENDOR, verificationStatus: 'APPROVED' } as const;
const rejected = { id: VENDOR, verificationStatus: 'REJECTED' } as const;

const portalRow = (status: VendorDocRequestStatus = 'REQUESTED') => ({
  id: REQUEST,
  kind: 'PAN_CARD' as const,
  label: 'PAN card',
  status,
  createdAt: when,
  files: [],
  events: [],
});

function setup(options: { found?: unknown } = {}) {
  const tx = {
    vendorDocumentRequest: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
  };
  const prisma = {
    vendorDocumentRequest: {
      findFirst: vi
        .fn()
        .mockResolvedValue(
          options.found === undefined ? portalRow() : options.found,
        ),
    },
    $transaction: vi.fn((run: (t: typeof tx) => Promise<unknown>) => run(tx)),
  };
  const storage = {} as unknown as FileStorageService;
  const limits = {} as unknown as LimitsService;
  const service = new VendorPortalDocumentRequestsService(
    prisma as unknown as PrismaService,
    storage,
    limits,
  );
  return { service, prisma, tx, storage, limits };
}

const query = (extra: Record<string, unknown> = {}) =>
  ({ page: 1, pageSize: 20, ...extra }) as never;

beforeEach(() => {
  vi.clearAllMocks();
});

describe('VendorPortalDocumentRequestsService.list', () => {
  it('binds the query to the session vendor with the full portal select', async () => {
    const { service, tx } = setup();
    await service.list(approved, query());
    const where = { AND: [{ vendorId: VENDOR }, {}] };
    expect(tx.vendorDocumentRequest.findMany).toHaveBeenCalledWith({
      where,
      select: PORTAL_REQUEST_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: 0,
      take: 20,
    });
    expect(tx.vendorDocumentRequest.count).toHaveBeenCalledWith({ where });
  });

  it('adds the status filter when given', async () => {
    const { service, tx } = setup();
    await service.list(approved, query({ status: 'REQUESTED' }));
    expect(tx.vendorDocumentRequest.count).toHaveBeenCalledWith({
      where: { AND: [{ vendorId: VENDOR }, { status: 'REQUESTED' }] },
    });
  });

  it('still lists for a rejected vendor, but nothing can be uploaded', async () => {
    const { service, tx } = setup();
    tx.vendorDocumentRequest.findMany.mockResolvedValue([portalRow()]);
    tx.vendorDocumentRequest.count.mockResolvedValue(1);
    const open = await service.list(approved, query());
    expect(open.items[0].canUpload).toBe(true);
    const closed = await service.list(rejected, query());
    expect(closed.items).toHaveLength(1);
    expect(closed.items[0].canUpload).toBe(false);
  });

  it('returns an empty page past the end with the real total', async () => {
    const { service, tx } = setup();
    tx.vendorDocumentRequest.count.mockResolvedValue(3);
    await expect(service.list(approved, query({ page: 4 }))).resolves.toEqual({
      items: [],
      total: 3,
      page: 4,
      pageSize: 20,
    });
  });
});

describe('VendorPortalDocumentRequestsService.get', () => {
  it('answers 404 for another vendor request (not in the vendor-bound lookup)', async () => {
    const { service, prisma } = setup({ found: null });
    await expect(service.get(approved, REQUEST)).rejects.toThrow(
      new NotFoundException(REQUEST_NOT_FOUND),
    );
    expect(prisma.vendorDocumentRequest.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: REQUEST }, { vendorId: VENDOR }] },
      select: PORTAL_REQUEST_SELECT,
    });
  });

  it('returns the portal response of an own request', async () => {
    const { service } = setup();
    const response = await service.get(approved, REQUEST);
    expect(response).toMatchObject({
      id: REQUEST,
      status: 'REQUESTED',
      canUpload: true,
      createdAt: '2026-12-04T05:30:00.000Z',
    });
  });

  it('reports canUpload false for a rejected vendor', async () => {
    const { service } = setup();
    expect((await service.get(rejected, REQUEST)).canUpload).toBe(false);
  });

  it.each<[VendorDocRequestStatus, boolean]>([
    ['REQUESTED', true],
    ['CORRECTION_NEEDED', true],
    ['SUBMITTED', false],
    ['ACCEPTED', false],
    ['CANCELLED', false],
  ])(
    'for an approved vendor a %s request reports canUpload %s',
    async (status, canUpload) => {
      const { service } = setup({ found: portalRow(status) });
      expect((await service.get(approved, REQUEST)).canUpload).toBe(canUpload);
    },
  );
});

describe('VendorPortalDocumentRequestsService.upload', () => {
  const file = { originalname: 'pan.pdf', size: 5, buffer: Buffer.from('x') };

  it('refuses a rejected vendor before any lookup', async () => {
    const { service, prisma } = setup();
    await expect(service.upload(rejected, REQUEST, file)).rejects.toThrow(
      new ConflictException(VENDOR_DOC_REQUEST_REJECTED_MESSAGE),
    );
    expect(prisma.vendorDocumentRequest.findFirst).not.toHaveBeenCalled();
    expect(addVersion).not.toHaveBeenCalled();
  });

  it('answers 404 for a request that is not the vendor own, storing nothing', async () => {
    const { service, prisma } = setup({ found: null });
    await expect(service.upload(approved, REQUEST, file)).rejects.toThrow(
      new NotFoundException(REQUEST_NOT_FOUND),
    );
    expect(prisma.vendorDocumentRequest.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: REQUEST }, { vendorId: VENDOR }] },
      select: { id: true },
    });
    expect(addVersion).not.toHaveBeenCalled();
  });

  it('delegates to addVersion with the session vendor id, then re-reads', async () => {
    const { service, prisma, storage, limits } = setup();
    const response = await service.upload(approved, REQUEST, file);
    expect(addVersion).toHaveBeenCalledWith(
      prisma,
      storage,
      limits,
      { id: REQUEST, vendorId: VENDOR },
      file,
    );
    expect(response.id).toBe(REQUEST);
    expect(prisma.vendorDocumentRequest.findFirst).toHaveBeenCalledTimes(2);
  });

  it('lets the 400 of a missing file reach the caller unchanged', async () => {
    const { service } = setup();
    const refusal = new Error('Choose a file to upload.');
    vi.mocked(addVersion).mockRejectedValueOnce(refusal);
    await expect(service.upload(approved, REQUEST, undefined)).rejects.toBe(
      refusal,
    );
  });

  it('lets the 409 of a closed request reach the caller unchanged and does not re-read', async () => {
    const { service, prisma } = setup({ found: portalRow('ACCEPTED') });
    const closed = new ConflictException(
      'This request is closed; it takes no more files.',
    );
    vi.mocked(addVersion).mockRejectedValueOnce(closed);
    await expect(service.upload(approved, REQUEST, file)).rejects.toBe(closed);
    // Only the ownership lookup ran; no second read after the refusal.
    expect(prisma.vendorDocumentRequest.findFirst).toHaveBeenCalledTimes(1);
  });

  it('answers 404 when the request vanishes before the re-read', async () => {
    const { service, prisma } = setup();
    prisma.vendorDocumentRequest.findFirst
      .mockResolvedValueOnce({ id: REQUEST })
      .mockResolvedValueOnce(null);
    await expect(service.upload(approved, REQUEST, file)).rejects.toThrow(
      new NotFoundException(REQUEST_NOT_FOUND),
    );
  });
});

describe('VendorPortalDocumentRequestsService.file', () => {
  it('answers 404 for another vendor request without opening a file', async () => {
    const { service } = setup({ found: null });
    await expect(service.file(approved, REQUEST, FILE)).rejects.toThrow(
      new NotFoundException(REQUEST_NOT_FOUND),
    );
    expect(openVersion).not.toHaveBeenCalled();
  });

  it('still opens an own file for a rejected vendor (reading stays open, only upload is refused)', async () => {
    const { service, prisma, storage } = setup();
    const stored = { stream: {}, fileName: 'a.pdf' };
    vi.mocked(openVersion).mockResolvedValue(stored as never);
    await expect(service.file(rejected, REQUEST, FILE)).resolves.toBe(stored);
    expect(prisma.vendorDocumentRequest.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: REQUEST }, { vendorId: VENDOR }] },
      select: { id: true },
    });
    expect(openVersion).toHaveBeenCalledWith(prisma, storage, REQUEST, FILE);
  });

  it('streams a version of an own request', async () => {
    const { service, prisma, storage } = setup();
    const stored = {
      stream: {},
      fileName: 'pan.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 1,
    };
    vi.mocked(openVersion).mockResolvedValue(stored as never);
    await expect(service.file(approved, REQUEST, FILE)).resolves.toBe(stored);
    expect(openVersion).toHaveBeenCalledWith(prisma, storage, REQUEST, FILE);
  });
});
