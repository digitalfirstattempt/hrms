import { Readable } from 'node:stream';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  VENDOR_DOC_REQUEST_KIND_LABEL,
  VENDOR_DOC_REQUEST_MAX_COMMENTS,
  VENDOR_DOC_REQUEST_MAX_OPEN,
  VENDOR_DOC_REQUEST_OPEN_STATUSES,
  VENDOR_DOC_REQUEST_REJECTED_MESSAGE,
  type Role,
  type VendorDocRequestStatus,
} from '@fa/shared';
import { vendorScope } from '../common/data-scope.js';
import type { FileStorageService } from '../common/file-storage.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { recordSensitiveRead } from '../common/sensitive-read.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { findVendorInScope } from '../vendors/vendor-access.js';
import type { VendorDocumentsService } from '../vendors/vendor-documents.service.js';
import { notifyVendorReview } from '../vendors/vendor-onboarding-notices.js';
import {
  lockRequest,
  lockVendorOpen,
  openVersion,
  REQUEST_NOT_FOUND,
} from './request-data.js';
import { VendorDocumentRequestsService } from './vendor-document-requests.service.js';

vi.mock('../vendors/vendor-access.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../vendors/vendor-access.js')>()),
  findVendorInScope: vi.fn(),
}));
vi.mock('../common/sensitive-read.js', () => ({
  recordSensitiveRead: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../vendors/vendor-onboarding-notices.js', () => ({
  notifyVendorReview: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('./request-data.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./request-data.js')>()),
  lockRequest: vi.fn(),
  lockVendorOpen: vi.fn(),
  openVersion: vi.fn(),
}));

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const VENDOR = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const REQUEST = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const FILE = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const as = (role: Role) => ({ id: ME, role, agencyId: AGENCY });
const when = new Date('2026-12-04T05:30:00.000Z');

const requestRow = (status: VendorDocRequestStatus = 'REQUESTED') => ({
  id: REQUEST,
  kind: 'PAN_CARD' as const,
  label: 'PAN card',
  status,
  createdAt: when,
  createdBy: { id: ME, name: 'Deepa' },
  files: [],
  events: [],
});

function setup(
  options: {
    open?: { kind: string }[];
    visible?: unknown;
    read?: unknown;
    comments?: number;
    created?: { id: string };
    createError?: unknown;
    rejected?: boolean;
  } = {},
) {
  const tx = {
    vendorDocumentRequest: {
      findMany: vi.fn().mockResolvedValue(options.open ?? []),
      count: vi.fn().mockResolvedValue(0),
      create: vi
        .fn()
        .mockImplementation(() =>
          options.createError
            ? Promise.reject(options.createError)
            : Promise.resolve(options.created ?? { id: REQUEST }),
        ),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: vi.fn().mockResolvedValue({ kind: 'PAN_CARD' }),
    },
    vendorDocumentRequestEvent: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(options.comments ?? 0),
      create: vi.fn().mockResolvedValue({}),
    },
  };
  const prisma = {
    vendorDocumentRequest: {
      findFirst: vi.fn().mockImplementation((args: { select: object }) => {
        // `assertVisible` selects only the id, `read` the full select.
        const idOnly = Object.keys(args.select).length === 1;
        if (idOnly) {
          return Promise.resolve(
            options.visible === undefined ? { id: REQUEST } : options.visible,
          );
        }
        return Promise.resolve(
          options.read === undefined ? requestRow() : options.read,
        );
      }),
    },
    $transaction: vi.fn((arg: unknown, _options?: unknown) =>
      typeof arg === 'function'
        ? (arg as (t: typeof tx) => Promise<unknown>)(tx)
        : Promise.all(arg as Promise<unknown>[]),
    ),
  };
  vi.mocked(findVendorInScope).mockResolvedValue({
    id: VENDOR,
    verificationStatus: options.rejected ? 'REJECTED' : 'APPROVED',
  } as never);
  vi.mocked(lockRequest).mockResolvedValue({
    status: 'SUBMITTED',
    fileCount: 2,
    label: 'PAN card',
  });
  vi.mocked(lockVendorOpen).mockResolvedValue({
    name: 'Acme',
    code: 7,
    ownerId: ME,
    agencyId: AGENCY,
  });
  const documents = {
    verifyForAcceptedRequest: vi.fn().mockResolvedValue(undefined),
  };
  const service = new VendorDocumentRequestsService(
    prisma as unknown as PrismaService,
    {} as unknown as FileStorageService,
    documents as unknown as VendorDocumentsService,
  );
  return { service, prisma, tx, documents };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('VendorDocumentRequestsService.list', () => {
  const query = (extra: Record<string, unknown> = {}) =>
    ({ page: 1, pageSize: 20, ...extra }) as never;

  it('checks vendor scope for read first, and a vendor out of scope stops everything', async () => {
    const { service, tx } = setup();
    vi.mocked(findVendorInScope).mockRejectedValue(new NotFoundException());
    await expect(service.list(as('MANAGER'), VENDOR, query())).rejects.toThrow(
      NotFoundException,
    );
    expect(tx.vendorDocumentRequest.findMany).not.toHaveBeenCalled();
    expect(findVendorInScope).toHaveBeenCalledWith(
      expect.anything(),
      as('MANAGER'),
      VENDOR,
      { id: true },
      false,
    );
  });

  it('filters by the vendor scope, the vendor and an optional status, with one where for rows and count', async () => {
    const { service, tx } = setup();
    tx.vendorDocumentRequest.count.mockResolvedValue(3);
    tx.vendorDocumentRequest.findMany.mockResolvedValue([
      requestRow('SUBMITTED'),
    ]);
    const result = await service.list(
      as('MANAGER'),
      VENDOR,
      query({ status: 'SUBMITTED' }),
    );
    const where = tx.vendorDocumentRequest.findMany.mock.calls[0][0].where;
    expect(where.AND).toHaveLength(3);
    expect(where.AND[0]).toEqual({
      vendor: vendorScope(as('MANAGER')),
    });
    expect(where.AND[1]).toEqual({ vendorId: VENDOR });
    expect(where.AND[2]).toEqual({ status: 'SUBMITTED' });
    expect(tx.vendorDocumentRequest.count).toHaveBeenCalledWith({ where });
    expect(tx.vendorDocumentRequest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: 0,
        take: 20,
      }),
    );
    expect(result.total).toBe(3);
    expect(result.items).toHaveLength(1);
  });

  it('adds an empty term when no status is asked for', async () => {
    const { service, tx } = setup();
    await service.list(as('MANAGER'), VENDOR, query());
    expect(
      tx.vendorDocumentRequest.findMany.mock.calls[0][0].where.AND[2],
    ).toEqual({});
  });

  it('sets canAct by role and by open status', async () => {
    const owner = setup();
    owner.tx.vendorDocumentRequest.findMany.mockResolvedValue([
      requestRow('SUBMITTED'),
      requestRow('ACCEPTED'),
    ]);
    const asOwner = await owner.service.list(as('BOSS'), VENDOR, query());
    expect(asOwner.items.map((i) => i.canAct)).toEqual([true, false]);
    const tl = setup();
    tl.tx.vendorDocumentRequest.findMany.mockResolvedValue([
      requestRow('SUBMITTED'),
    ]);
    const asTl = await tl.service.list(as('TL'), VENDOR, query());
    expect(asTl.items[0].canAct).toBe(false);
  });

  it('returns an empty page past the end with the real total', async () => {
    const { service, tx } = setup();
    tx.vendorDocumentRequest.count.mockResolvedValue(4);
    const result = await service.list(
      as('MANAGER'),
      VENDOR,
      query({ page: 5 }),
    );
    expect(result).toEqual({ items: [], total: 4, page: 5, pageSize: 20 });
  });
});

describe('VendorDocumentRequestsService.history', () => {
  const query = (extra: Record<string, unknown> = {}) =>
    ({ page: 1, pageSize: 20, ...extra }) as never;

  it('404s for a vendor out of scope without querying events', async () => {
    const { service, tx } = setup();
    vi.mocked(findVendorInScope).mockRejectedValue(new NotFoundException());
    await expect(
      service.history(as('MANAGER'), VENDOR, query()),
    ).rejects.toThrow(NotFoundException);
    expect(tx.vendorDocumentRequestEvent.findMany).not.toHaveBeenCalled();
  });

  it('filters by vendor, and by request only when one is given', async () => {
    const all = setup();
    await all.service.history(as('MANAGER'), VENDOR, query());
    expect(all.tx.vendorDocumentRequestEvent.count).toHaveBeenCalledWith({
      where: { vendorId: VENDOR },
    });
    const one = setup();
    await one.service.history(
      as('MANAGER'),
      VENDOR,
      query({ requestId: REQUEST }),
    );
    expect(one.tx.vendorDocumentRequestEvent.count).toHaveBeenCalledWith({
      where: { vendorId: VENDOR, requestId: REQUEST },
    });
  });

  it('maps the actor to by (null for the vendor), the label and an ISO date', async () => {
    const { service, tx } = setup();
    tx.vendorDocumentRequestEvent.findMany.mockResolvedValue([
      {
        id: 'e1',
        requestId: REQUEST,
        kind: 'SUBMITTED',
        comment: null,
        fileVersion: 1,
        createdAt: when,
        actor: null,
        request: { label: 'PAN card' },
      },
    ]);
    tx.vendorDocumentRequestEvent.count.mockResolvedValue(1);
    const result = await service.history(as('MANAGER'), VENDOR, query());
    expect(result.items).toEqual([
      {
        id: 'e1',
        requestId: REQUEST,
        requestLabel: 'PAN card',
        kind: 'SUBMITTED',
        comment: null,
        fileVersion: 1,
        by: null,
        at: '2026-12-04T05:30:00.000Z',
      },
    ]);
    expect(result.total).toBe(1);
  });
});

describe('VendorDocumentRequestsService.create', () => {
  it('names the document of a generic request before any lookup', async () => {
    const { service, tx } = setup();
    await expect(
      service.create(as('MANAGER'), VENDOR, { kind: 'OTHER' } as never),
    ).rejects.toThrow(new BadRequestException('Name the document you need.'));
    await expect(
      service.create(as('MANAGER'), VENDOR, {
        kind: 'OTHER',
        label: '',
      } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(findVendorInScope).not.toHaveBeenCalled();
    expect(tx.vendorDocumentRequest.create).not.toHaveBeenCalled();
  });

  it('uses the fixed label of a standard kind and records the REQUESTED event', async () => {
    const { service, tx } = setup();
    const response = await service.create(as('MANAGER'), VENDOR, {
      kind: 'BANK_PROOF',
      label: 'ignored',
      comment: 'Please send',
    } as never);
    expect(tx.vendorDocumentRequest.create).toHaveBeenCalledWith({
      data: {
        vendorId: VENDOR,
        kind: 'BANK_PROOF',
        label: VENDOR_DOC_REQUEST_KIND_LABEL.BANK_PROOF,
        createdById: ME,
        events: {
          create: {
            vendorId: VENDOR,
            kind: 'REQUESTED',
            comment: 'Please send',
            actorId: ME,
          },
        },
      },
      select: { id: true },
    });
    expect(response.id).toBe(REQUEST);
  });

  it('stores a null comment when none is given and keeps the typed label of OTHER', async () => {
    const { service, tx } = setup();
    await service.create(as('BOSS'), VENDOR, {
      kind: 'OTHER',
      label: 'Trade licence',
    } as never);
    expect(tx.vendorDocumentRequest.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        label: 'Trade licence',
        events: {
          create: expect.objectContaining({ comment: null, actorId: ME }),
        },
      }),
      select: { id: true },
    });
  });

  it('requires a live vendor in scope for write, and 404s outside it', async () => {
    const { service, tx } = setup();
    vi.mocked(findVendorInScope).mockRejectedValue(new NotFoundException());
    await expect(
      service.create(as('MANAGER'), VENDOR, { kind: 'PAN_CARD' } as never),
    ).rejects.toThrow(NotFoundException);
    expect(tx.vendorDocumentRequest.create).not.toHaveBeenCalled();
    setup();
    await service.create(as('MANAGER'), VENDOR, { kind: 'PAN_CARD' } as never);
    expect(findVendorInScope).toHaveBeenLastCalledWith(
      expect.anything(),
      as('MANAGER'),
      VENDOR,
      { id: true, verificationStatus: true },
      true,
    );
  });

  it('answers 409 for a rejected vendor, with no transaction', async () => {
    const { service, prisma } = setup({ rejected: true });
    await expect(
      service.create(as('MANAGER'), VENDOR, { kind: 'PAN_CARD' } as never),
    ).rejects.toThrow(
      new ConflictException(VENDOR_DOC_REQUEST_REJECTED_MESSAGE),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('locks the vendor first, then counts only its open requests', async () => {
    const { service, tx } = setup();
    await service.create(as('MANAGER'), VENDOR, { kind: 'PAN_CARD' } as never);
    expect(lockVendorOpen).toHaveBeenCalledWith(tx, VENDOR);
    expect(tx.vendorDocumentRequest.findMany).toHaveBeenCalledWith({
      where: {
        vendorId: VENDOR,
        status: { in: [...VENDOR_DOC_REQUEST_OPEN_STATUSES] },
      },
      select: { kind: true },
    });
  });

  it('refuses at the open-request cap and allows one below it', async () => {
    const full = setup({
      open: Array.from({ length: VENDOR_DOC_REQUEST_MAX_OPEN }, () => ({
        kind: 'OTHER',
      })),
    });
    await expect(
      full.service.create(as('MANAGER'), VENDOR, {
        kind: 'PAN_CARD',
      } as never),
    ).rejects.toThrow(
      new ConflictException(
        `A vendor can have at most ${VENDOR_DOC_REQUEST_MAX_OPEN} open requests. Close one first.`,
      ),
    );
    expect(full.tx.vendorDocumentRequest.create).not.toHaveBeenCalled();
    const below = setup({
      open: Array.from({ length: VENDOR_DOC_REQUEST_MAX_OPEN - 1 }, () => ({
        kind: 'OTHER',
      })),
    });
    await below.service.create(as('MANAGER'), VENDOR, {
      kind: 'PAN_CARD',
    } as never);
    expect(below.tx.vendorDocumentRequest.create).toHaveBeenCalledTimes(1);
  });

  it('refuses a second open request of the same standard kind but allows a second OTHER', async () => {
    const same = setup({ open: [{ kind: 'PAN_CARD' }] });
    await expect(
      same.service.create(as('MANAGER'), VENDOR, {
        kind: 'PAN_CARD',
      } as never),
    ).rejects.toThrow(
      new ConflictException(
        'A request for "PAN card" is already open for this vendor.',
      ),
    );
    const other = setup({ open: [{ kind: 'OTHER' }] });
    await other.service.create(as('MANAGER'), VENDOR, {
      kind: 'OTHER',
      label: 'Trade licence',
    } as never);
    expect(other.tx.vendorDocumentRequest.create).toHaveBeenCalledTimes(1);
  });

  it('maps a unique violation of the write to the already-open sentence', async () => {
    const violation = new Prisma.PrismaClientKnownRequestError('dup', {
      code: 'P2002',
      clientVersion: 'test',
    });
    const { service } = setup({ createError: violation });
    await expect(
      service.create(as('MANAGER'), VENDOR, { kind: 'PAN_CARD' } as never),
    ).rejects.toThrow(
      new ConflictException(
        'A request for "PAN card" is already open for this vendor.',
      ),
    );
  });

  it('rethrows any other error unchanged', async () => {
    const boom = new Error('db down');
    const { service } = setup({ createError: boom });
    await expect(
      service.create(as('MANAGER'), VENDOR, { kind: 'PAN_CARD' } as never),
    ).rejects.toBe(boom);
  });

  it('re-reads the request inside the caller scope and 404s if it vanished', async () => {
    const { service, prisma } = setup({ read: null });
    await expect(
      service.create(as('MANAGER'), VENDOR, { kind: 'PAN_CARD' } as never),
    ).rejects.toThrow(new NotFoundException(REQUEST_NOT_FOUND));
    const where = prisma.vendorDocumentRequest.findFirst.mock.calls[0][0].where;
    expect(where.AND[0]).toEqual({ id: REQUEST });
    expect(where.AND[1]).toEqual({
      vendor: vendorScope(as('MANAGER')),
    });
  });
});

describe('VendorDocumentRequestsService steps', () => {
  const locked = (
    status: VendorDocRequestStatus,
    fileCount = 2,
    label = 'PAN card',
  ) => vi.mocked(lockRequest).mockResolvedValue({ status, fileCount, label });

  describe('shared guards', () => {
    it('refuses a rejected vendor before looking at the request (409 beats 404)', async () => {
      const { service, prisma } = setup({ rejected: true, visible: null });
      await expect(
        service.cancel(as('MANAGER'), VENDOR, REQUEST, null),
      ).rejects.toThrow(
        new ConflictException(VENDOR_DOC_REQUEST_REJECTED_MESSAGE),
      );
      expect(prisma.vendorDocumentRequest.findFirst).not.toHaveBeenCalled();
    });

    it('answers 404 for a request outside the vendor or scope, before locking', async () => {
      const { service, prisma } = setup({ visible: null });
      await expect(
        service.comment(as('MANAGER'), VENDOR, REQUEST, 'Hi'),
      ).rejects.toThrow(new NotFoundException(REQUEST_NOT_FOUND));
      expect(lockRequest).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
      const where =
        prisma.vendorDocumentRequest.findFirst.mock.calls[0][0].where;
      expect(where.AND[0]).toEqual({ id: REQUEST, vendorId: VENDOR });
    });

    it('locks the request with the vendor id the caller was allowed to see', async () => {
      const { service, tx } = setup();
      locked('REQUESTED');
      await service.comment(as('MANAGER'), VENDOR, REQUEST, 'Hi');
      expect(lockRequest).toHaveBeenCalledWith(tx, REQUEST, VENDOR);
    });

    it('locks the vendor row before the request row, inside the same transaction', async () => {
      const { service, tx } = setup();
      locked('REQUESTED');
      await service.comment(as('MANAGER'), VENDOR, REQUEST, 'Hi');
      expect(lockVendorOpen).toHaveBeenCalledWith(tx, VENDOR);
      expect(
        vi.mocked(lockVendorOpen).mock.invocationCallOrder[0],
      ).toBeLessThan(vi.mocked(lockRequest).mock.invocationCallOrder[0]);
    });

    it.each(['comment', 'requestCorrection', 'accept', 'cancel'] as const)(
      '%s writes nothing when the vendor was rejected after the first check',
      async (step) => {
        const { service, tx, documents } = setup();
        locked('SUBMITTED');
        // The vendor passed `assertWritable`, then its review was rejected before the transaction took the row.
        vi.mocked(lockVendorOpen).mockRejectedValue(
          new ConflictException(VENDOR_DOC_REQUEST_REJECTED_MESSAGE),
        );
        await expect(
          step === 'comment' || step === 'requestCorrection'
            ? service[step](as('MANAGER'), VENDOR, REQUEST, 'Hi')
            : service[step](as('MANAGER'), VENDOR, REQUEST, null),
        ).rejects.toThrow(
          new ConflictException(VENDOR_DOC_REQUEST_REJECTED_MESSAGE),
        );
        expect(lockRequest).not.toHaveBeenCalled();
        expect(tx.vendorDocumentRequestEvent.create).not.toHaveBeenCalled();
        expect(tx.vendorDocumentRequest.update).not.toHaveBeenCalled();
        expect(tx.vendorDocumentRequest.updateMany).not.toHaveBeenCalled();
        expect(documents.verifyForAcceptedRequest).not.toHaveBeenCalled();
        expect(notifyVendorReview).not.toHaveBeenCalled();
      },
    );
  });

  describe('comment', () => {
    it('writes a COMMENTED event by the caller and bumps updatedAt', async () => {
      const { service, tx } = setup();
      locked('SUBMITTED');
      await service.comment(as('MANAGER'), VENDOR, REQUEST, 'Blurry scan');
      expect(tx.vendorDocumentRequestEvent.count).toHaveBeenCalledWith({
        where: { requestId: REQUEST, kind: 'COMMENTED' },
      });
      expect(tx.vendorDocumentRequestEvent.create).toHaveBeenCalledWith({
        data: {
          requestId: REQUEST,
          vendorId: VENDOR,
          kind: 'COMMENTED',
          comment: 'Blurry scan',
          actorId: ME,
        },
      });
      expect(tx.vendorDocumentRequest.update).toHaveBeenCalledWith({
        where: { id: REQUEST },
        data: { updatedAt: expect.any(Date) },
      });
    });

    it.each<VendorDocRequestStatus>(['ACCEPTED', 'CANCELLED'])(
      'refuses a %s request',
      async (status) => {
        const { service, tx } = setup();
        locked(status);
        await expect(
          service.comment(as('MANAGER'), VENDOR, REQUEST, 'Hi'),
        ).rejects.toThrow(
          new ConflictException('This request is already closed.'),
        );
        expect(tx.vendorDocumentRequestEvent.create).not.toHaveBeenCalled();
        expect(tx.vendorDocumentRequest.update).not.toHaveBeenCalled();
      },
    );

    it('refuses at the comment cap and allows one below it', async () => {
      const full = setup({ comments: VENDOR_DOC_REQUEST_MAX_COMMENTS });
      locked('SUBMITTED');
      await expect(
        full.service.comment(as('MANAGER'), VENDOR, REQUEST, 'Hi'),
      ).rejects.toThrow(
        new ConflictException(
          `A request holds at most ${VENDOR_DOC_REQUEST_MAX_COMMENTS} comments. Accept it, cancel it or ask for a correction.`,
        ),
      );
      expect(full.tx.vendorDocumentRequestEvent.create).not.toHaveBeenCalled();
      const below = setup({ comments: VENDOR_DOC_REQUEST_MAX_COMMENTS - 1 });
      locked('SUBMITTED');
      await below.service.comment(as('MANAGER'), VENDOR, REQUEST, 'Hi');
      expect(below.tx.vendorDocumentRequestEvent.create).toHaveBeenCalledTimes(
        1,
      );
    });
  });

  describe('requestCorrection', () => {
    it('refuses a request that is not SUBMITTED and tells nobody', async () => {
      const { service, tx } = setup();
      locked('REQUESTED');
      await expect(
        service.requestCorrection(as('MANAGER'), VENDOR, REQUEST, 'Redo'),
      ).rejects.toThrow(
        new ConflictException('There is no submitted file to decide on.'),
      );
      expect(tx.vendorDocumentRequest.updateMany).not.toHaveBeenCalled();
      expect(notifyVendorReview).not.toHaveBeenCalled();
    });

    it('moves to CORRECTION_NEEDED on the submitted version and notifies once per version', async () => {
      const { service, tx } = setup();
      locked('SUBMITTED', 2);
      await service.requestCorrection(as('MANAGER'), VENDOR, REQUEST, 'Redo');
      expect(tx.vendorDocumentRequest.updateMany).toHaveBeenCalledWith({
        where: { id: REQUEST, status: 'SUBMITTED' },
        data: { status: 'CORRECTION_NEEDED' },
      });
      expect(tx.vendorDocumentRequestEvent.create).toHaveBeenCalledWith({
        data: {
          requestId: REQUEST,
          vendorId: VENDOR,
          kind: 'CORRECTION_REQUESTED',
          comment: 'Redo',
          fileVersion: 2,
          actorId: ME,
        },
      });
      expect(notifyVendorReview).toHaveBeenCalledWith(tx, VENDOR, {
        step: 'CORRECTION',
        key: `${REQUEST}:2`,
        label: 'PAN card',
        comment: 'Redo',
      });
    });
  });

  describe('accept', () => {
    it('refuses a request that is not SUBMITTED and verifies nothing', async () => {
      const { service, documents } = setup();
      locked('ACCEPTED');
      await expect(
        service.accept(as('MANAGER'), VENDOR, REQUEST, null),
      ).rejects.toThrow(
        new ConflictException('There is no submitted file to decide on.'),
      );
      expect(documents.verifyForAcceptedRequest).not.toHaveBeenCalled();
    });

    it.each([
      ['BANK_PROOF', 'BANK'],
      ['GST_CERTIFICATE', 'GST'],
      ['PAN_CARD', 'PAN'],
      ['AGREEMENT', 'AGREEMENT'],
    ])('verifies the %s document of the vendor', async (kind, documentKind) => {
      const { service, tx, documents } = setup();
      tx.vendorDocumentRequest.findUniqueOrThrow.mockResolvedValue({ kind });
      locked('SUBMITTED', 1, 'Bank proof');
      await service.accept(as('MANAGER'), VENDOR, REQUEST, 'Good');
      expect(tx.vendorDocumentRequest.updateMany).toHaveBeenCalledWith({
        where: { id: REQUEST, status: 'SUBMITTED' },
        data: { status: 'ACCEPTED' },
      });
      expect(tx.vendorDocumentRequestEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          kind: 'ACCEPTED',
          comment: 'Good',
          fileVersion: 1,
          actorId: ME,
        }),
      });
      expect(documents.verifyForAcceptedRequest).toHaveBeenCalledWith(
        tx,
        VENDOR,
        documentKind,
        ME,
        'Request accepted: Bank proof.',
      );
    });

    it('rethrows a failed verification unchanged, after the status step ran in the same transaction', async () => {
      const { service, tx, documents } = setup();
      const failure = new Error('verify failed');
      documents.verifyForAcceptedRequest.mockRejectedValue(failure);
      tx.vendorDocumentRequest.findUniqueOrThrow.mockResolvedValue({
        kind: 'BANK_PROOF',
      });
      locked('SUBMITTED');
      await expect(
        service.accept(as('MANAGER'), VENDOR, REQUEST, null),
      ).rejects.toBe(failure);
      // Both run on `tx`, so the throw rolls the ACCEPTED status and its event back with it.
      expect(tx.vendorDocumentRequest.updateMany).toHaveBeenCalledTimes(1);
      expect(tx.vendorDocumentRequestEvent.create).toHaveBeenCalledTimes(1);
      expect(documents.verifyForAcceptedRequest).toHaveBeenCalledWith(
        tx,
        VENDOR,
        'BANK',
        ME,
        expect.any(String),
      );
    });

    it('accepts a request kind with no document row without verifying anything', async () => {
      const { service, tx, documents } = setup();
      tx.vendorDocumentRequest.findUniqueOrThrow.mockResolvedValue({
        kind: 'OTHER',
      });
      locked('SUBMITTED');
      await service.accept(as('MANAGER'), VENDOR, REQUEST, null);
      expect(tx.vendorDocumentRequestEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ kind: 'ACCEPTED', comment: null }),
      });
      expect(documents.verifyForAcceptedRequest).not.toHaveBeenCalled();
    });
  });

  describe('cancel', () => {
    it.each<VendorDocRequestStatus>([
      'REQUESTED',
      'SUBMITTED',
      'CORRECTION_NEEDED',
    ])('withdraws a %s request, with no file version', async (status) => {
      const { service, tx } = setup();
      locked(status);
      await service.cancel(as('MANAGER'), VENDOR, REQUEST, 'Asked by mistake');
      expect(tx.vendorDocumentRequest.updateMany).toHaveBeenCalledWith({
        where: { id: REQUEST, status },
        data: { status: 'CANCELLED' },
      });
      expect(tx.vendorDocumentRequestEvent.create).toHaveBeenCalledWith({
        data: {
          requestId: REQUEST,
          vendorId: VENDOR,
          kind: 'CANCELLED',
          comment: 'Asked by mistake',
          fileVersion: null,
          actorId: ME,
        },
      });
    });

    it.each<VendorDocRequestStatus>(['ACCEPTED', 'CANCELLED'])(
      'refuses a %s request',
      async (status) => {
        const { service, tx } = setup();
        locked(status);
        await expect(
          service.cancel(as('MANAGER'), VENDOR, REQUEST, null),
        ).rejects.toThrow(
          new ConflictException('This request is already closed.'),
        );
        expect(tx.vendorDocumentRequest.updateMany).not.toHaveBeenCalled();
      },
    );
  });

  describe('reading back', () => {
    it('returns the request with canAct for the caller role', async () => {
      const staff = setup({ read: requestRow('SUBMITTED') });
      locked('SUBMITTED');
      const asManager = await staff.service.cancel(
        as('MANAGER'),
        VENDOR,
        REQUEST,
        null,
      );
      expect(asManager.canAct).toBe(true);
      const closed = setup({ read: requestRow('CANCELLED') });
      locked('SUBMITTED');
      const afterCancel = await closed.service.cancel(
        as('MANAGER'),
        VENDOR,
        REQUEST,
        null,
      );
      expect(afterCancel.canAct).toBe(false);
    });

    it('404s when the re-read finds nothing', async () => {
      const { service } = setup({ read: null });
      locked('SUBMITTED');
      await expect(
        service.cancel(as('MANAGER'), VENDOR, REQUEST, null),
      ).rejects.toThrow(new NotFoundException(REQUEST_NOT_FOUND));
    });
  });
});

describe('VendorDocumentRequestsService.file', () => {
  const stored = () => ({
    stream: Readable.from(['x']),
    fileName: 'pan.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 1,
  });

  it('streams the version and writes a sensitive-read row for the vendor', async () => {
    const { service, prisma } = setup();
    const file = stored();
    vi.mocked(openVersion).mockResolvedValue(file);
    await expect(
      service.file(as('MANAGER'), VENDOR, REQUEST, FILE),
    ).resolves.toBe(file);
    expect(openVersion).toHaveBeenCalledWith(
      prisma,
      expect.anything(),
      REQUEST,
      FILE,
    );
    expect(recordSensitiveRead).toHaveBeenCalledWith(
      prisma,
      ME,
      'VENDOR_DOCUMENT',
      { vendorId: VENDOR },
      FILE,
    );
  });

  it('checks the vendor in scope for read, then the request in scope', async () => {
    const { service } = setup();
    vi.mocked(openVersion).mockResolvedValue(stored());
    await service.file(as('MANAGER'), VENDOR, REQUEST, FILE);
    expect(findVendorInScope).toHaveBeenCalledWith(
      expect.anything(),
      as('MANAGER'),
      VENDOR,
      { id: true },
      false,
    );
  });

  it('404s for a request outside the vendor, opening and auditing nothing', async () => {
    const { service } = setup({ visible: null });
    await expect(
      service.file(as('MANAGER'), VENDOR, REQUEST, FILE),
    ).rejects.toThrow(new NotFoundException(REQUEST_NOT_FOUND));
    expect(openVersion).not.toHaveBeenCalled();
    expect(recordSensitiveRead).not.toHaveBeenCalled();
  });

  it('404s for a vendor outside the scope', async () => {
    const { service } = setup();
    vi.mocked(findVendorInScope).mockRejectedValue(new NotFoundException());
    await expect(
      service.file(as('MANAGER'), VENDOR, REQUEST, FILE),
    ).rejects.toThrow(NotFoundException);
    expect(openVersion).not.toHaveBeenCalled();
  });

  it('writes no audit row when the file is missing', async () => {
    const { service } = setup();
    vi.mocked(openVersion).mockRejectedValue(new NotFoundException());
    await expect(
      service.file(as('MANAGER'), VENDOR, REQUEST, FILE),
    ).rejects.toThrow(NotFoundException);
    expect(recordSensitiveRead).not.toHaveBeenCalled();
  });

  it('closes the opened stream when the audit row cannot be written', async () => {
    const { service } = setup();
    const file = stored();
    vi.mocked(openVersion).mockResolvedValue(file);
    const failure = new Error('audit down');
    vi.mocked(recordSensitiveRead).mockRejectedValueOnce(failure);
    await expect(
      service.file(as('MANAGER'), VENDOR, REQUEST, FILE),
    ).rejects.toBe(failure);
    expect(file.stream.destroyed).toBe(true);
  });
});
