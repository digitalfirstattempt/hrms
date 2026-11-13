import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { VendorCommercialService } from './vendor-commercial.service.js';
import type { CreateVendorAgreementDto } from './dto/vendor-agreement.dto.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const OWNER = { id: id(1), role: 'BOSS' as const, agencyId: id(900) };
const MANAGER = { id: id(2), role: 'MANAGER' as const, agencyId: id(900) };
const VENDOR = id(10);
const PAGE = { page: 1, pageSize: 10 } as never;

const version = (over: Record<string, unknown> = {}) => ({
  id: id(50),
  version: 1,
  effectiveFrom: new Date('2026-12-01T00:00:00Z'),
  payoutKind: 'PERCENT_OF_CTC',
  payoutBasisPoints: 1000,
  payoutFlatPaise: null,
  payoutDays: 30,
  replacementDays: null,
  requireClientPaid: true,
  minSeatDays: null,
  note: null,
  createdAt: new Date('2026-11-01T00:00:00Z'),
  createdBy: { id: id(1), name: 'Deepa' },
  voidedAt: null as Date | null,
  voidedBy: null,
  voidReason: null,
  pdfFileName: null as string | null,
  pdfSizeBytes: null as number | null,
  pdfUploadedAt: null as Date | null,
  _count: { payouts: 0 },
  ...over,
});

const dto = (
  over: Partial<CreateVendorAgreementDto> = {},
): CreateVendorAgreementDto =>
  ({
    effectiveFrom: '2026-12-01',
    payoutKind: 'PERCENT_OF_CTC',
    payoutBasisPoints: 1000,
    payoutDays: 30,
    ...over,
  }) as CreateVendorAgreementDto;

describe('VendorCommercialService', () => {
  let vendor: { findFirst: ReturnType<typeof vi.fn> };
  let agr: Record<string, ReturnType<typeof vi.fn>>;
  let event: { create: ReturnType<typeof vi.fn> };
  let queryRaw: ReturnType<typeof vi.fn>;
  let service: VendorCommercialService;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-13T06:00:00Z'));
    vendor = { findFirst: vi.fn().mockResolvedValue({ id: VENDOR }) };
    agr = {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      findFirst: vi.fn().mockResolvedValue(null),
      findFirstOrThrow: vi.fn().mockResolvedValue(version()),
      aggregate: vi.fn().mockResolvedValue({ _max: { version: null } }),
      create: vi.fn().mockResolvedValue({ id: id(50) }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    };
    event = { create: vi.fn().mockResolvedValue({}) };
    queryRaw = vi.fn().mockResolvedValue([{ id: VENDOR }]);
    const tx = {
      vendorCommercialAgreement: agr,
      vendorAgreementEvent: event,
      $queryRaw: queryRaw,
    };
    const prisma = {
      vendor,
      vendorCommercialAgreement: agr,
      $transaction: vi.fn((arg: unknown) =>
        typeof arg === 'function'
          ? arg(tx)
          : Promise.all(arg as Promise<unknown>[]),
      ),
    };
    service = new VendorCommercialService(prisma as unknown as PrismaService);
  });

  afterEach(() => vi.useRealTimers());

  describe('list', () => {
    it('is a 404 outside scope', async () => {
      vendor.findFirst.mockResolvedValue(null);
      await expect(service.list(MANAGER, VENDOR, PAGE)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('gives each version its state', async () => {
      agr.findMany.mockResolvedValue([
        version({
          id: id(51),
          effectiveFrom: new Date('2027-01-01T00:00:00Z'),
        }),
        version({
          id: id(52),
          effectiveFrom: new Date('2026-06-01T00:00:00Z'),
        }),
        version({
          id: id(53),
          effectiveFrom: new Date('2026-05-01T00:00:00Z'),
          voidedAt: new Date('2026-05-02T00:00:00Z'),
        }),
        version({
          id: id(54),
          effectiveFrom: new Date('2026-03-01T00:00:00Z'),
          pdfFileName: 'terms.pdf',
          pdfSizeBytes: 100,
          pdfUploadedAt: new Date('2026-03-02T00:00:00Z'),
        }),
      ]);
      agr.count.mockResolvedValue(4);
      agr.findFirst.mockResolvedValue({ id: id(52) });
      const page = await service.list(OWNER, VENDOR, PAGE);
      expect(page.items.map((i) => i.state)).toEqual([
        'UPCOMING',
        'IN_FORCE',
        'VOIDED',
        'SUPERSEDED',
      ]);
      expect(page.items.map((i) => i.canVoid)).toEqual([
        true,
        false,
        false,
        false,
      ]);
      expect(page.items[3]?.pdf).toMatchObject({ fileName: 'terms.pdf' });
      expect(page.items[0]?.pdf).toBeNull();
    });

    it('has no version in force when none has started', async () => {
      agr.findMany.mockResolvedValue([version()]);
      const page = await service.list(OWNER, VENDOR, PAGE);
      expect(page.items[0]?.state).toBe('UPCOMING');
    });
  });

  describe('create', () => {
    it('is a 404 outside scope', async () => {
      vendor.findFirst.mockResolvedValue(null);
      await expect(
        service.create(MANAGER, VENDOR, dto()),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('refuses a day that does not exist', async () => {
      await expect(
        service.create(OWNER, VENDOR, dto({ effectiveFrom: '2026-02-31' })),
      ).rejects.toMatchObject({
        response: { fields: { effectiveFrom: ['Enter a real start day.'] } },
      });
    });

    it('refuses terms that do not hold together', async () => {
      await expect(
        service.create(OWNER, VENDOR, dto({ payoutBasisPoints: undefined })),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('is a 404 when the vendor is archived under the lock', async () => {
      queryRaw.mockResolvedValue([]);
      await expect(service.create(OWNER, VENDOR, dto())).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('refuses a start day not after the latest version', async () => {
      agr.findFirst.mockResolvedValue({
        effectiveFrom: new Date('2026-12-01T00:00:00Z'),
      });
      await expect(service.create(OWNER, VENDOR, dto())).rejects.toMatchObject({
        response: {
          fields: {
            effectiveFrom: [expect.stringContaining('1 Dec 2026')],
          },
        },
      });
    });

    it('numbers the first version 1 and defaults the optional columns', async () => {
      await service.create(OWNER, VENDOR, dto());
      const arg = agr.create.mock.calls[0]?.[0] as {
        data: Record<string, unknown>;
      };
      expect(arg.data).toMatchObject({
        version: 1,
        requireClientPaid: true,
        replacementDays: null,
        minSeatDays: null,
        note: null,
        payoutFlatPaise: null,
        createdById: OWNER.id,
      });
    });

    it('takes the next number and the optional values it is given', async () => {
      agr.findFirst
        .mockResolvedValueOnce({
          effectiveFrom: new Date('2026-06-01T00:00:00Z'),
        })
        .mockResolvedValue(null);
      agr.aggregate.mockResolvedValue({ _max: { version: 3 } });
      await service.create(
        OWNER,
        VENDOR,
        dto({
          replacementDays: 45,
          requireClientPaid: false,
          minSeatDays: 10,
          note: 'Renewed',
        }),
      );
      const arg = agr.create.mock.calls[0]?.[0] as {
        data: Record<string, unknown>;
      };
      expect(arg.data).toMatchObject({
        version: 4,
        replacementDays: 45,
        requireClientPaid: false,
        minSeatDays: 10,
        note: 'Renewed',
      });
    });

    it('turns a unique race into a refresh message', async () => {
      agr.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('dup', {
          code: 'P2002',
          clientVersion: 'x',
        }),
      );
      await expect(service.create(OWNER, VENDOR, dto())).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('rethrows other failures', async () => {
      agr.create.mockRejectedValue(new Error('boom'));
      await expect(service.create(OWNER, VENDOR, dto())).rejects.toThrow(
        'boom',
      );
    });
  });

  describe('void', () => {
    const current = (over: Record<string, unknown> = {}) => ({
      voidedAt: null,
      effectiveFrom: new Date('2026-12-01T00:00:00Z'),
      _count: { payouts: 0 },
      ...over,
    });

    it('is a 404 outside scope', async () => {
      vendor.findFirst.mockResolvedValue(null);
      await expect(
        service.void(MANAGER, VENDOR, id(50), { reason: 'x' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('is a 404 for a version of another vendor', async () => {
      await expect(
        service.void(OWNER, VENDOR, id(50), { reason: 'x' }),
      ).rejects.toThrow(/was not found/);
    });

    it('refuses a version already voided, started, or with payouts', async () => {
      agr.findFirst.mockResolvedValueOnce(
        current({ voidedAt: new Date('2026-11-01T00:00:00Z') }),
      );
      await expect(
        service.void(OWNER, VENDOR, id(50), { reason: 'x' }),
      ).rejects.toThrow(/already voided/);
      agr.findFirst.mockResolvedValueOnce(
        current({ effectiveFrom: new Date('2026-11-13T00:00:00Z') }),
      );
      await expect(
        service.void(OWNER, VENDOR, id(50), { reason: 'x' }),
      ).rejects.toThrow(/has not started yet/);
      agr.findFirst.mockResolvedValueOnce(current({ _count: { payouts: 2 } }));
      await expect(
        service.void(OWNER, VENDOR, id(50), { reason: 'x' }),
      ).rejects.toThrow(/payout was raised/);
    });

    it('is a conflict when voided meanwhile', async () => {
      agr.findFirst.mockResolvedValueOnce(current());
      agr.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        service.void(OWNER, VENDOR, id(50), { reason: 'x' }),
      ).rejects.toThrow(/just changed/);
    });

    it('voids and logs the reason', async () => {
      agr.findFirst.mockResolvedValueOnce(current()).mockResolvedValue(null);
      const out = await service.void(OWNER, VENDOR, id(50), {
        reason: 'Wrong rate',
      });
      expect(event.create).toHaveBeenCalledWith({
        data: {
          agreementId: id(50),
          kind: 'VOIDED',
          byId: OWNER.id,
          note: 'Wrong rate',
        },
      });
      expect(out.id).toBe(id(50));
    });
  });
});
