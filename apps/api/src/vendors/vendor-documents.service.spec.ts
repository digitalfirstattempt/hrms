import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  VENDOR_DOCUMENT_DEFAULT_INTERVAL_DAYS,
  VENDOR_DOCUMENT_KINDS,
} from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { VendorDocumentsService } from './vendor-documents.service.js';

type Db = Parameters<VendorDocumentsService['ensure']>[0];

const AGENCY = '00000000-0000-4000-8000-000000000001';
const boss = { agencyId: AGENCY, id: 'boss-1', role: 'BOSS' as const };
const manager = { agencyId: AGENCY, id: 'mgr-1', role: 'MANAGER' as const };
const recruiter = { agencyId: AGENCY, id: 'rec-1', role: 'RECRUITER' as const };

/** A stored document row as the service selects it. Dates are `@db.Date` (UTC midnight). */
function docRow(over: Record<string, unknown> = {}) {
  return {
    id: 'doc-1',
    kind: 'BANK' as const,
    reviewIntervalDays: 180,
    expiresOn: null as Date | null,
    changeReportedOn: null as Date | null,
    dueOn: new Date('2026-12-10T00:00:00.000Z'),
    lastVerifiedAt: null as Date | null,
    verifiedBy: null,
    vendor: { createdAt: new Date('2026-06-01T05:00:00.000Z') },
    ...over,
  };
}

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

describe('VendorDocumentsService (T-885, D-249 to D-251)', () => {
  const vendor = { findFirst: vi.fn(), findUniqueOrThrow: vi.fn() };
  const vendorDocument = {
    findMany: vi.fn(),
    createMany: vi.fn(),
    findUniqueOrThrow: vi.fn(),
    update: vi.fn(),
  };
  const vendorDocumentEvent = {
    findMany: vi.fn(),
    count: vi.fn(),
    create: vi.fn(),
  };
  const queryRaw = vi.fn();
  const tx = {
    vendor,
    vendorDocument,
    vendorDocumentEvent,
    $queryRaw: queryRaw,
  };
  const prisma = {
    ...tx,
    $transaction: vi.fn((arg: unknown[] | ((t: typeof tx) => unknown)) =>
      typeof arg === 'function' ? arg(tx) : Promise.all(arg),
    ),
  };
  const db = tx as unknown as Db;
  let service: VendorDocumentsService;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    // 12:00 IST on 6 Dec 2026.
    vi.setSystemTime(new Date('2026-12-06T06:30:00.000Z'));
    vendor.findFirst.mockResolvedValue({ id: 'v-1' });
    vendor.findUniqueOrThrow.mockResolvedValue({
      createdAt: new Date('2026-06-01T05:00:00.000Z'),
    });
    vendorDocument.createMany.mockResolvedValue({ count: 0 });
    queryRaw.mockResolvedValue([{ id: 'doc-1' }]);
    service = new VendorDocumentsService(prisma as unknown as PrismaService);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('ensure', () => {
    it('writes the four rows, each first due one default interval after the vendor was added (India day)', async () => {
      // 01:30 IST on 2 Dec: the UTC day is still 1 Dec, the India day is 2 Dec.
      vendor.findUniqueOrThrow.mockResolvedValue({
        createdAt: new Date('2026-12-01T20:00:00.000Z'),
      });
      await service.ensure(db, 'v-1');
      expect(vendor.findUniqueOrThrow).toHaveBeenCalledWith({
        where: { id: 'v-1' },
        select: { createdAt: true },
      });
      const args = vendorDocument.createMany.mock.calls[0][0];
      expect(args.skipDuplicates).toBe(true);
      expect(args.data).toEqual([
        {
          vendorId: 'v-1',
          kind: 'BANK',
          reviewIntervalDays: 180,
          dueOn: day('2027-05-31'),
        },
        {
          vendorId: 'v-1',
          kind: 'GST',
          reviewIntervalDays: 365,
          dueOn: day('2027-12-02'),
        },
        {
          vendorId: 'v-1',
          kind: 'PAN',
          reviewIntervalDays: 730,
          dueOn: day('2028-12-01'),
        },
        {
          vendorId: 'v-1',
          kind: 'AGREEMENT',
          reviewIntervalDays: 365,
          dueOn: day('2027-12-02'),
        },
      ]);
      expect(args.data.map((d: { kind: string }) => d.kind)).toEqual([
        ...VENDOR_DOCUMENT_KINDS,
      ]);
      for (const d of args.data) {
        expect(d.reviewIntervalDays).toBe(
          VENDOR_DOCUMENT_DEFAULT_INTERVAL_DAYS[d.kind as 'BANK'],
        );
      }
    });

    it('a vendor that does not exist rejects and writes nothing', async () => {
      vendor.findUniqueOrThrow.mockRejectedValue(new Error('not found'));
      await expect(service.ensure(db, 'v-x')).rejects.toThrow('not found');
      expect(vendorDocument.createMany).not.toHaveBeenCalled();
    });
  });

  describe('list', () => {
    it('is 404 for a vendor outside the caller scope and reads and writes nothing', async () => {
      vendor.findFirst.mockResolvedValue(null);
      await expect(service.list(manager, 'v-9')).rejects.toThrow(
        new NotFoundException('This vendor was not found.'),
      );
      expect(vendor.findFirst).toHaveBeenCalledWith({
        where: { AND: [{ id: 'v-9' }, { ownerId: manager.id }] },
        select: { id: true },
      });
      expect(vendorDocument.findMany).not.toHaveBeenCalled();
      expect(vendorDocument.createMany).not.toHaveBeenCalled();
    });

    it('a Recruiter reaches no vendor (404), whatever the id', async () => {
      vendor.findFirst.mockResolvedValue(null);
      await expect(service.list(recruiter, 'v-1')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      const where = vendor.findFirst.mock.calls[0][0].where;
      expect(where.AND[0]).toEqual({ id: 'v-1' });
      expect(where.AND[1]).toEqual({ id: { in: [] } });
    });

    it('the Owner is bound to the agency, and an archived vendor is still readable', async () => {
      vendorDocument.findMany.mockResolvedValue([]);
      await service.list(boss, 'v-1');
      expect(vendor.findFirst.mock.calls[0][0].where).toEqual({
        AND: [{ id: 'v-1' }, { agencyId: AGENCY }],
      });
    });

    it('fills in missing rows first, then reads this vendor only', async () => {
      vendorDocument.findMany.mockResolvedValue([]);
      await service.list(manager, 'v-1');
      expect(vendorDocument.createMany).toHaveBeenCalledTimes(1);
      expect(
        vendorDocument.createMany.mock.invocationCallOrder[0],
      ).toBeLessThan(vendorDocument.findMany.mock.invocationCallOrder[0]);
      expect(vendorDocument.findMany.mock.calls[0][0].where).toEqual({
        vendorId: 'v-1',
      });
    });

    it('keeps the kinds that have a row in the shared order and leaves a missing kind out', async () => {
      vendorDocument.findMany.mockResolvedValue([
        docRow({ id: 'd-agr', kind: 'AGREEMENT' }),
        docRow({ id: 'd-gst', kind: 'GST' }),
      ]);
      const res = await service.list(manager, 'v-1');
      expect(res.map((d) => d.kind)).toEqual(['GST', 'AGREEMENT']);
    });

    it('no rows gives an empty list, not null entries', async () => {
      vendorDocument.findMany.mockResolvedValue([]);
      expect(await service.list(manager, 'v-1')).toEqual([]);
    });

    it('maps dates, the verifier and the state of each document', async () => {
      const verifiedBy = {
        id: 'u-1',
        name: 'Deepa',
        role: 'MANAGER',
        agencyId: AGENCY,
      };
      vendorDocument.findMany.mockResolvedValue([
        docRow({
          kind: 'BANK',
          dueOn: day('2026-12-20'),
          expiresOn: day('2027-03-31'),
          changeReportedOn: day('2026-12-01'),
          lastVerifiedAt: new Date('2026-11-01T04:30:00.000Z'),
          verifiedBy,
        }),
      ]);
      const [bank] = await service.list(manager, 'v-1');
      expect(bank).toEqual({
        id: 'doc-1',
        kind: 'BANK',
        state: 'CURRENT',
        reviewIntervalDays: 180,
        expiresOn: '2027-03-31',
        dueOn: '2026-12-20',
        changeReportedOn: '2026-12-01',
        lastVerifiedAt: '2026-11-01T04:30:00.000Z',
        verifiedBy,
      });
    });

    it('says DUE on the review day and EXPIRED after the expiry day, by the India day at 00:15 IST', async () => {
      // 18:45 UTC on 6 Dec is 00:15 IST on 7 Dec.
      vi.setSystemTime(new Date('2026-12-06T18:45:00.000Z'));
      vendorDocument.findMany.mockResolvedValue([
        docRow({ kind: 'BANK', dueOn: day('2026-12-07') }),
        docRow({ kind: 'GST', dueOn: day('2026-12-08') }),
        docRow({
          kind: 'PAN',
          dueOn: day('2026-12-06'),
          expiresOn: day('2026-12-06'),
        }),
        docRow({
          kind: 'AGREEMENT',
          dueOn: day('2026-12-07'),
          expiresOn: day('2026-12-07'),
        }),
      ]);
      const res = await service.list(manager, 'v-1');
      expect(Object.fromEntries(res.map((d) => [d.kind, d.state]))).toEqual({
        BANK: 'DUE',
        GST: 'CURRENT',
        PAN: 'EXPIRED',
        AGREEMENT: 'DUE',
      });
    });
  });

  describe('events', () => {
    it('is 404 for a vendor outside the scope and reads no event', async () => {
      vendor.findFirst.mockResolvedValue(null);
      await expect(
        service.events(manager, 'v-9', { page: 1, pageSize: 10 }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(vendorDocumentEvent.findMany).not.toHaveBeenCalled();
    });

    it('pages newest first with one where for the page and the count, and maps the row', async () => {
      const changedBy = { id: 'u-1', name: 'Deepa' };
      vendorDocumentEvent.findMany.mockResolvedValue([
        {
          id: 'e-1',
          kind: 'VERIFIED',
          dueOn: day('2027-06-04'),
          note: 'Checked.',
          createdAt: new Date('2026-12-06T06:30:00.000Z'),
          document: { kind: 'GST' },
          changedBy,
        },
      ]);
      vendorDocumentEvent.count.mockResolvedValue(25);
      const res = await service.events(manager, 'v-1', {
        page: 2,
        pageSize: 10,
      });
      const args = vendorDocumentEvent.findMany.mock.calls[0][0];
      expect(args.where).toEqual({ document: { vendorId: 'v-1' } });
      expect(args.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'asc' }]);
      expect(args.skip).toBe(10);
      expect(args.take).toBe(10);
      expect(vendorDocumentEvent.count).toHaveBeenCalledWith({
        where: args.where,
      });
      expect(res).toEqual({
        items: [
          {
            id: 'e-1',
            kind: 'VERIFIED',
            note: 'Checked.',
            changedBy,
            documentKind: 'GST',
            dueOn: '2027-06-04',
            createdAt: '2026-12-06T06:30:00.000Z',
          },
        ],
        total: 25,
        page: 2,
        pageSize: 10,
      });
    });

    it('a page past the end is empty and keeps the real total', async () => {
      vendorDocumentEvent.findMany.mockResolvedValue([]);
      vendorDocumentEvent.count.mockResolvedValue(25);
      const res = await service.events(manager, 'v-1', {
        page: 9999,
        pageSize: 10,
      });
      expect(res).toEqual({ items: [], total: 25, page: 9999, pageSize: 10 });
      expect(vendorDocumentEvent.findMany.mock.calls[0][0].skip).toBe(99_980);
    });
  });

  /** The write path: scope check, then ensure, lock, read, action, re-read in one transaction. */
  describe('writes', () => {
    beforeEach(() => {
      vendorDocument.findUniqueOrThrow.mockResolvedValue(docRow());
      vendorDocument.update.mockResolvedValue(undefined);
      vendorDocumentEvent.create.mockResolvedValue(undefined);
    });

    it.each([
      ['verify', () => service.verify(manager, 'v-9', 'BANK', {})] as const,
      [
        'reportChange',
        () => service.reportChange(manager, 'v-9', 'BANK', {}),
      ] as const,
      [
        'setSchedule',
        () =>
          service.setSchedule(manager, 'v-9', 'BANK', {
            reviewIntervalDays: 30,
          }),
      ] as const,
    ])(
      '%s on an archived or out-of-scope vendor is 404 before a transaction opens',
      async (_name, run) => {
        vendor.findFirst.mockResolvedValue(null);
        await expect(run()).rejects.toThrow(
          new NotFoundException('This vendor was not found.'),
        );
        expect(vendor.findFirst).toHaveBeenCalledWith({
          where: {
            AND: [{ id: 'v-9' }, { archivedAt: null }, { ownerId: manager.id }],
          },
          select: { id: true },
        });
        expect(prisma.$transaction).not.toHaveBeenCalled();
        expect(vendorDocument.update).not.toHaveBeenCalled();
        expect(vendorDocumentEvent.create).not.toHaveBeenCalled();
      },
    );

    it('a Recruiter cannot write (the scope matches no vendor)', async () => {
      vendor.findFirst.mockResolvedValue(null);
      await expect(
        service.verify(recruiter, 'v-1', 'BANK', {}),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(vendor.findFirst.mock.calls[0][0].where.AND[2]).toEqual({
        id: { in: [] },
      });
    });

    it('takes the row lock FOR UPDATE on this vendor and kind before it reads or writes the document', async () => {
      await service.verify(manager, 'v-1', 'PAN', {});
      expect(queryRaw).toHaveBeenCalledTimes(1);
      const [strings, ...values] = queryRaw.mock.calls[0];
      expect(strings.join('?')).toContain('FOR UPDATE');
      expect(strings.join('?')).toContain('::"VendorDocumentKind"');
      expect(values).toEqual(['v-1', 'PAN']);
      const lockAt = queryRaw.mock.invocationCallOrder[0];
      expect(lockAt).toBeLessThan(
        vendorDocument.findUniqueOrThrow.mock.invocationCallOrder[0],
      );
      expect(lockAt).toBeLessThan(
        vendorDocument.update.mock.invocationCallOrder[0],
      );
      expect(vendorDocument.findUniqueOrThrow.mock.calls[0][0].where).toEqual({
        vendorId_kind: { vendorId: 'v-1', kind: 'PAN' },
      });
    });

    describe('verify', () => {
      it('refuses a document that expired before today (409) and writes nothing', async () => {
        vendorDocument.findUniqueOrThrow.mockResolvedValue(
          docRow({ expiresOn: day('2026-12-05') }),
        );
        await expect(
          service.verify(manager, 'v-1', 'BANK', {}),
        ).rejects.toThrow(
          new ConflictException(
            'This document has expired. Set a new expiry date before you verify it.',
          ),
        );
        expect(vendorDocument.update).not.toHaveBeenCalled();
        expect(vendorDocumentEvent.create).not.toHaveBeenCalled();
      });

      it('a document expiring today can still be verified, and is due on its expiry day', async () => {
        vendorDocument.findUniqueOrThrow.mockResolvedValue(
          docRow({ expiresOn: day('2026-12-06') }),
        );
        await service.verify(manager, 'v-1', 'BANK', {});
        expect(vendorDocument.update.mock.calls[0][0].data.dueOn).toEqual(
          day('2026-12-06'),
        );
        expect(vendorDocumentEvent.create.mock.calls[0][0].data.kind).toBe(
          'VERIFIED',
        );
      });

      it('compares the expiry with the India day, not the UTC day', async () => {
        // 00:15 IST on 7 Dec; the UTC day is still 6 Dec.
        vi.setSystemTime(new Date('2026-12-06T18:45:00.000Z'));
        vendorDocument.findUniqueOrThrow.mockResolvedValue(
          docRow({ expiresOn: day('2026-12-06') }),
        );
        await expect(
          service.verify(manager, 'v-1', 'BANK', {}),
        ).rejects.toBeInstanceOf(ConflictException);
      });

      it('restarts the clock today, clears a reported change, stamps the verifier and logs VERIFIED', async () => {
        vendorDocument.findUniqueOrThrow.mockResolvedValue(
          docRow({ changeReportedOn: day('2026-12-01') }),
        );
        await service.verify(manager, 'v-1', 'BANK', {});
        expect(vendorDocument.update).toHaveBeenCalledWith({
          where: { id: 'doc-1' },
          data: {
            lastVerifiedAt: new Date('2026-12-06T06:30:00.000Z'),
            verifiedById: manager.id,
            changeReportedOn: null,
            // Six Dec plus the 180-day interval, though a change was waiting.
            dueOn: day('2027-06-04'),
          },
        });
        expect(vendorDocumentEvent.create).toHaveBeenCalledWith({
          data: {
            documentId: 'doc-1',
            kind: 'VERIFIED',
            dueOn: day('2027-06-04'),
            note: undefined,
            changedById: manager.id,
          },
        });
      });

      it('stores the note as given, and a null note as null', async () => {
        await service.verify(manager, 'v-1', 'BANK', { note: 'Seen cheque.' });
        await service.verify(manager, 'v-1', 'BANK', { note: null });
        expect(vendorDocumentEvent.create.mock.calls[0][0].data.note).toBe(
          'Seen cheque.',
        );
        expect(
          vendorDocumentEvent.create.mock.calls[1][0].data.note,
        ).toBeNull();
      });

      it('an expiry earlier than the next interval is the next review day', async () => {
        vendorDocument.findUniqueOrThrow.mockResolvedValue(
          docRow({ expiresOn: day('2027-01-15') }),
        );
        await service.verify(manager, 'v-1', 'BANK', {});
        expect(vendorDocument.update.mock.calls[0][0].data.dueOn).toEqual(
          day('2027-01-15'),
        );
      });

      it('returns the re-read document with its state', async () => {
        vendorDocument.findUniqueOrThrow
          .mockResolvedValueOnce(docRow())
          .mockResolvedValueOnce(
            docRow({
              dueOn: day('2027-06-04'),
              lastVerifiedAt: new Date('2026-12-06T06:30:00.000Z'),
            }),
          );
        const res = await service.verify(manager, 'v-1', 'BANK', {});
        expect(res).toMatchObject({
          id: 'doc-1',
          state: 'CURRENT',
          dueOn: '2027-06-04',
          lastVerifiedAt: '2026-12-06T06:30:00.000Z',
        });
        expect(vendorDocument.findUniqueOrThrow.mock.calls[1][0].where).toEqual(
          {
            id: 'doc-1',
          },
        );
      });
    });

    describe('verifyForAcceptedRequest', () => {
      it('ensures, locks, then verifies with the given user and note', async () => {
        await service.verifyForAcceptedRequest(
          db,
          'v-1',
          'GST',
          'u-9',
          'Request accepted.',
        );
        expect(vendorDocument.createMany).toHaveBeenCalledTimes(1);
        expect(queryRaw).toHaveBeenCalledTimes(1);
        expect(queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
          vendorDocument.findUniqueOrThrow.mock.invocationCallOrder[0],
        );
        expect(vendorDocument.update.mock.calls[0][0].data).toMatchObject({
          verifiedById: 'u-9',
          changeReportedOn: null,
        });
        expect(vendorDocumentEvent.create.mock.calls[0][0].data).toMatchObject({
          kind: 'VERIFIED',
          note: 'Request accepted.',
          changedById: 'u-9',
        });
      });

      it('leaves an expired document alone, quietly, after the lock', async () => {
        vendorDocument.findUniqueOrThrow.mockResolvedValue(
          docRow({ expiresOn: day('2026-12-05') }),
        );
        await expect(
          service.verifyForAcceptedRequest(db, 'v-1', 'BANK', 'u-9', 'n'),
        ).resolves.toBeUndefined();
        expect(queryRaw).toHaveBeenCalledTimes(1);
        expect(vendorDocument.update).not.toHaveBeenCalled();
        expect(vendorDocumentEvent.create).not.toHaveBeenCalled();
      });

      it('verifies a document that expires today', async () => {
        vendorDocument.findUniqueOrThrow.mockResolvedValue(
          docRow({ expiresOn: day('2026-12-06') }),
        );
        await service.verifyForAcceptedRequest(db, 'v-1', 'BANK', 'u-9', 'n');
        expect(vendorDocument.update).toHaveBeenCalledTimes(1);
      });

      it('a kind with no document row rejects and writes nothing', async () => {
        vendorDocument.findUniqueOrThrow.mockRejectedValue(
          new Error('No VendorDocument found'),
        );
        await expect(
          service.verifyForAcceptedRequest(db, 'v-1', 'BANK', 'u-9', 'n'),
        ).rejects.toThrow('No VendorDocument found');
        expect(vendorDocument.update).not.toHaveBeenCalled();
        expect(vendorDocumentEvent.create).not.toHaveBeenCalled();
      });
    });

    describe('reportChange', () => {
      it('sets the change day and the review day to today and logs CHANGED', async () => {
        vendorDocument.findUniqueOrThrow.mockResolvedValue(
          docRow({
            reviewIntervalDays: 90,
            lastVerifiedAt: new Date('2026-11-01T04:30:00.000Z'),
          }),
        );
        await service.reportChange(manager, 'v-1', 'BANK', {
          note: 'New account.',
        });
        expect(vendorDocument.update).toHaveBeenCalledWith({
          where: { id: 'doc-1' },
          data: {
            changeReportedOn: day('2026-12-06'),
            dueOn: day('2026-12-06'),
          },
        });
        expect(vendorDocumentEvent.create).toHaveBeenCalledWith({
          data: {
            documentId: 'doc-1',
            kind: 'CHANGED',
            dueOn: day('2026-12-06'),
            note: 'New account.',
            changedById: manager.id,
          },
        });
      });

      it('passes a missing note through as undefined', async () => {
        await service.reportChange(manager, 'v-1', 'BANK', {});
        expect(
          vendorDocumentEvent.create.mock.calls[0][0].data.note,
        ).toBeUndefined();
      });

      it('an expiry already past stays the review day, never later than the expiry', async () => {
        vendorDocument.findUniqueOrThrow.mockResolvedValue(
          docRow({ expiresOn: day('2026-11-30') }),
        );
        await service.reportChange(manager, 'v-1', 'BANK', {});
        const data = vendorDocument.update.mock.calls[0][0].data;
        expect(data.changeReportedOn).toEqual(day('2026-12-06'));
        expect(data.dueOn).toEqual(day('2026-11-30'));
      });

      it('uses the India day for the change day just after midnight IST', async () => {
        vi.setSystemTime(new Date('2026-12-06T18:45:00.000Z'));
        await service.reportChange(manager, 'v-1', 'BANK', {});
        expect(
          vendorDocument.update.mock.calls[0][0].data.changeReportedOn,
        ).toEqual(day('2026-12-07'));
      });
    });

    describe('flagChanged', () => {
      it('ensures, locks and marks the document changed today in the caller transaction', async () => {
        await service.flagChanged(db, 'v-1', 'GST', 'u-9', 'GSTIN removed.');
        expect(vendorDocument.createMany).toHaveBeenCalledTimes(1);
        expect(queryRaw).toHaveBeenCalledTimes(1);
        expect(prisma.$transaction).not.toHaveBeenCalled();
        expect(vendorDocument.update.mock.calls[0][0].data).toEqual({
          changeReportedOn: day('2026-12-06'),
          dueOn: day('2026-12-06'),
        });
        expect(vendorDocumentEvent.create.mock.calls[0][0].data).toMatchObject({
          kind: 'CHANGED',
          note: 'GSTIN removed.',
          changedById: 'u-9',
        });
      });
    });

    describe('setSchedule', () => {
      it('with neither field is 400 before any scope read or transaction', async () => {
        await expect(
          service.setSchedule(manager, 'v-1', 'BANK', {}),
        ).rejects.toThrow(
          new BadRequestException(
            'Give a review interval, an expiry date, or both.',
          ),
        );
        expect(vendor.findFirst).not.toHaveBeenCalled();
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });

      it('an interval of 0 is a value, not a missing field', async () => {
        await service.setSchedule(manager, 'v-1', 'BANK', {
          reviewIntervalDays: 0,
        });
        expect(
          vendorDocument.update.mock.calls[0][0].data.reviewIntervalDays,
        ).toBe(0);
        expect(vendorDocumentEvent.create.mock.calls[0][0].data).toMatchObject({
          kind: 'SCHEDULED',
          note: 'Every 0 days, no expiry.',
        });
      });

      it('a new interval alone keeps the stored expiry and counts from the last verification', async () => {
        vendorDocument.findUniqueOrThrow.mockResolvedValue(
          docRow({
            expiresOn: day('2027-12-31'),
            lastVerifiedAt: new Date('2026-12-01T04:30:00.000Z'),
          }),
        );
        await service.setSchedule(manager, 'v-1', 'BANK', {
          reviewIntervalDays: 30,
        });
        expect(vendorDocument.update).toHaveBeenCalledWith({
          where: { id: 'doc-1' },
          data: {
            reviewIntervalDays: 30,
            expiresOn: day('2027-12-31'),
            dueOn: day('2026-12-31'),
          },
        });
        expect(vendorDocumentEvent.create.mock.calls[0][0].data).toEqual({
          documentId: 'doc-1',
          kind: 'SCHEDULED',
          dueOn: day('2026-12-31'),
          note: 'Every 30 days, expires 2027-12-31.',
          changedById: manager.id,
        });
      });

      it('a null expiry clears it and says so in the log', async () => {
        vendorDocument.findUniqueOrThrow.mockResolvedValue(
          docRow({
            expiresOn: day('2027-01-01'),
            lastVerifiedAt: new Date('2026-12-01T04:30:00.000Z'),
          }),
        );
        await service.setSchedule(manager, 'v-1', 'BANK', { expiresOn: null });
        const data = vendorDocument.update.mock.calls[0][0].data;
        expect(data.expiresOn).toBeNull();
        // The interval stays 180 days from 1 Dec, no longer cut short by the old expiry.
        expect(data.reviewIntervalDays).toBe(180);
        expect(data.dueOn).toEqual(day('2027-05-30'));
        expect(vendorDocumentEvent.create.mock.calls[0][0].data.note).toBe(
          'Every 180 days, no expiry.',
        );
      });

      it('a new expiry sooner than the interval becomes the review day', async () => {
        vendorDocument.findUniqueOrThrow.mockResolvedValue(
          docRow({ lastVerifiedAt: new Date('2026-12-01T04:30:00.000Z') }),
        );
        await service.setSchedule(manager, 'v-1', 'BANK', {
          expiresOn: '2027-03-31',
        });
        const data = vendorDocument.update.mock.calls[0][0].data;
        expect(data.expiresOn).toEqual(day('2027-03-31'));
        expect(data.dueOn).toEqual(day('2027-03-31'));
        expect(vendorDocumentEvent.create.mock.calls[0][0].data.note).toBe(
          'Every 180 days, expires 2027-03-31.',
        );
      });

      it('a waiting reported change stays due and the schedule change does not clear it', async () => {
        vendorDocument.findUniqueOrThrow.mockResolvedValue(
          docRow({ changeReportedOn: day('2026-12-02') }),
        );
        await service.setSchedule(manager, 'v-1', 'BANK', {
          reviewIntervalDays: 365,
        });
        const data = vendorDocument.update.mock.calls[0][0].data;
        expect(data.dueOn).toEqual(day('2026-12-02'));
        expect(data).not.toHaveProperty('changeReportedOn');
      });
    });
  });
});
