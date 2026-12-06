import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { Role } from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { CreateVendorAgreementDto } from './dto/vendor-agreement.dto.js';
import { VendorCommercialService } from './vendor-commercial.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const VENDOR = '00000000-0000-4000-8000-0000000000a1';
const AGREEMENT = '00000000-0000-4000-8000-0000000000d1';
const as = (role: Role) => ({ agencyId: AGENCY, id: ME, role });
const PERSON = { id: ME, name: 'Deepa', role: 'BOSS' as Role };

type Row = {
  id: string;
  version: number;
  effectiveFrom: Date;
  payoutKind: 'PERCENT_OF_CTC' | 'FLAT';
  payoutBasisPoints: number | null;
  payoutFlatPaise: number | null;
  payoutDays: number;
  replacementDays: number | null;
  requireClientPaid: boolean;
  minSeatDays: number | null;
  note: string | null;
  createdAt: Date;
  createdBy: typeof PERSON;
  voidedAt: Date | null;
  voidedBy: typeof PERSON | null;
  voidReason: string | null;
  pdfFileName: string | null;
  pdfSizeBytes: number | null;
  pdfUploadedAt: Date | null;
  _count: { payouts: number };
};

const day = (d: string) => new Date(`${d}T00:00:00.000Z`);
const row = (id: string, from: string, over: Partial<Row> = {}): Row => ({
  id,
  version: 1,
  effectiveFrom: day(from),
  payoutKind: 'PERCENT_OF_CTC',
  payoutBasisPoints: 833,
  payoutFlatPaise: null,
  payoutDays: 30,
  replacementDays: null,
  requireClientPaid: true,
  minSeatDays: null,
  note: null,
  createdAt: new Date('2026-10-01T04:00:00.000Z'),
  createdBy: PERSON,
  voidedAt: null,
  voidedBy: null,
  voidReason: null,
  pdfFileName: null,
  pdfSizeBytes: null,
  pdfUploadedAt: null,
  _count: { payouts: 0 },
  ...over,
});

const NOW = new Date('2026-12-06T05:00:00.000Z'); // India day 2026-12-06

function build(opts: { vendorFound?: boolean } = {}) {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: VENDOR }]),
    vendorCommercialAgreement: {
      findFirst: vi.fn().mockResolvedValue(null),
      aggregate: vi.fn().mockResolvedValue({ _max: { version: null } }),
      create: vi.fn().mockResolvedValue({ id: AGREEMENT }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    vendorAgreementEvent: { create: vi.fn().mockResolvedValue({}) },
  };
  const prisma = {
    vendor: {
      findFirst: vi
        .fn()
        .mockResolvedValue(opts.vendorFound === false ? null : { id: VENDOR }),
    },
    vendorCommercialAgreement: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      findFirst: vi.fn().mockResolvedValue(null),
      findFirstOrThrow: vi.fn().mockResolvedValue(row(AGREEMENT, '2026-12-20')),
    },
    $transaction: vi.fn(async (arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (t: typeof tx) => Promise<unknown>)(tx)
        : Promise.all(arg as Promise<unknown>[]),
    ),
  };
  const service = new VendorCommercialService(
    prisma as unknown as PrismaService,
  );
  return { service, prisma, tx };
}

const dto = (
  over: Partial<CreateVendorAgreementDto> = {},
): CreateVendorAgreementDto =>
  ({
    effectiveFrom: '2026-12-20',
    payoutKind: 'PERCENT_OF_CTC',
    payoutBasisPoints: 1250,
    payoutDays: 30,
    ...over,
  }) as CreateVendorAgreementDto;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe('VendorCommercialService.list', () => {
  const query = { page: 1, pageSize: 20 };

  it('404s for a vendor outside the caller’s scope and reads no versions', async () => {
    const { service, prisma } = build({ vendorFound: false });
    await expect(
      service.list(as('MANAGER'), VENDOR, query),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.vendorCommercialAgreement.findMany).not.toHaveBeenCalled();
  });

  it('looks the vendor up with the caller’s scope (Manager: own vendors), archived included', async () => {
    const { service, prisma } = build();
    await service.list(as('MANAGER'), VENDOR, query);
    expect(prisma.vendor.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: VENDOR }, { ownerId: ME }, {}] },
      select: { id: true },
    });
  });

  it('scopes the Owner by agency', async () => {
    const { service, prisma } = build();
    await service.list(as('BOSS'), VENDOR, query);
    expect(prisma.vendor.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: VENDOR }, { agencyId: AGENCY }, {}] },
      select: { id: true },
    });
  });

  it('pages newest start first and counts with the same where', async () => {
    const { service, prisma } = build();
    prisma.vendorCommercialAgreement.count.mockResolvedValue(25);
    const page = await service.list(as('BOSS'), VENDOR, {
      page: 3,
      pageSize: 10,
    });
    const args = prisma.vendorCommercialAgreement.findMany.mock
      .calls[0]?.[0] as Record<string, unknown>;
    expect(args).toMatchObject({
      where: { vendorId: VENDOR },
      skip: 20,
      take: 10,
      orderBy: [{ effectiveFrom: 'desc' }, { version: 'desc' }],
    });
    expect(prisma.vendorCommercialAgreement.count).toHaveBeenCalledWith({
      where: { vendorId: VENDOR },
    });
    expect(page).toEqual({ items: [], total: 25, page: 3, pageSize: 10 });
  });

  it('looks for the in-force version among non-voided versions starting on or before the India day', async () => {
    const { service, prisma } = build();
    await service.list(as('BOSS'), VENDOR, query);
    expect(prisma.vendorCommercialAgreement.findFirst).toHaveBeenCalledWith({
      where: {
        vendorId: VENDOR,
        voidedAt: null,
        effectiveFrom: { lte: day('2026-12-06') },
      },
      select: { id: true },
      orderBy: { effectiveFrom: 'desc' },
    });
  });

  it('derives IN_FORCE, UPCOMING, SUPERSEDED and VOIDED', async () => {
    const { service, prisma } = build();
    prisma.vendorCommercialAgreement.findMany.mockResolvedValue([
      row('up', '2026-12-20', { version: 4 }),
      row('now', '2026-11-01', { version: 3 }),
      row('old', '2026-06-01', { version: 2 }),
      row('void', '2026-12-25', {
        version: 5,
        voidedAt: new Date('2026-12-01T00:00:00.000Z'),
      }),
    ]);
    prisma.vendorCommercialAgreement.findFirst.mockResolvedValue({
      id: 'now',
    });
    const { items } = await service.list(as('BOSS'), VENDOR, query);
    expect(items.map((i) => [i.id, i.state])).toEqual([
      ['up', 'UPCOMING'],
      ['now', 'IN_FORCE'],
      ['old', 'SUPERSEDED'],
      ['void', 'VOIDED'],
    ]);
    expect(items[3]?.voidedAt).toBe('2026-12-01T00:00:00.000Z');
    expect(items[0]?.voidedAt).toBeNull();
  });

  it('treats a version starting today as started (not UPCOMING) and tomorrow’s as UPCOMING', async () => {
    const { service, prisma } = build();
    prisma.vendorCommercialAgreement.findMany.mockResolvedValue([
      row('tomorrow', '2026-12-07'),
      row('today', '2026-12-06'),
    ]);
    const { items } = await service.list(as('BOSS'), VENDOR, query);
    expect(items.map((i) => i.state)).toEqual(['UPCOMING', 'SUPERSEDED']);
  });

  it('uses the India day, not the UTC day, near midnight', async () => {
    vi.setSystemTime(new Date('2026-12-06T20:00:00.000Z')); // India 2026-12-07
    const { service, prisma } = build();
    prisma.vendorCommercialAgreement.findMany.mockResolvedValue([
      row('d7', '2026-12-07'),
      row('d8', '2026-12-08'),
    ]);
    const { items } = await service.list(as('BOSS'), VENDOR, query);
    expect(items.map((i) => [i.id, i.state, i.canVoid])).toEqual([
      ['d7', 'SUPERSEDED', false],
      ['d8', 'UPCOMING', true],
    ]);
    expect(prisma.vendorCommercialAgreement.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          effectiveFrom: { lte: day('2026-12-07') },
        }) as unknown,
      }),
    );
  });

  it('allows voiding only a live, not-started version with no payout', async () => {
    const { service, prisma } = build();
    prisma.vendorCommercialAgreement.findMany.mockResolvedValue([
      row('voided', '2026-12-20', { voidedAt: new Date('2026-12-01') }),
      row('started', '2026-11-01'),
      row('paid', '2026-12-20', { _count: { payouts: 1 } }),
      row('free', '2026-12-20'),
    ]);
    const { items } = await service.list(as('BOSS'), VENDOR, query);
    expect(items.map((i) => [i.id, i.canVoid])).toEqual([
      ['voided', false],
      ['started', false],
      ['paid', false],
      ['free', true],
    ]);
  });

  it('shows the pdf only when name, size and upload time are all set', async () => {
    const { service, prisma } = build();
    prisma.vendorCommercialAgreement.findMany.mockResolvedValue([
      row('a', '2026-12-20', { pdfFileName: 'a.pdf', pdfSizeBytes: null }),
      row('b', '2026-12-20', {
        pdfFileName: 'b.pdf',
        pdfSizeBytes: 0,
        pdfUploadedAt: new Date('2026-12-02T00:00:00.000Z'),
      }),
      row('c', '2026-12-20', {
        pdfFileName: 'c.pdf',
        pdfSizeBytes: 10,
        pdfUploadedAt: null,
      }),
    ]);
    const { items } = await service.list(as('BOSS'), VENDOR, query);
    expect(items[0]?.pdf).toBeNull();
    expect(items[1]?.pdf).toEqual({
      fileName: 'b.pdf',
      sizeBytes: 0,
      uploadedAt: '2026-12-02T00:00:00.000Z',
    });
    expect(items[2]?.pdf).toBeNull();
  });

  it('returns an empty page past the end with the total intact', async () => {
    const { service, prisma } = build();
    prisma.vendorCommercialAgreement.count.mockResolvedValue(3);
    const page = await service.list(as('BOSS'), VENDOR, {
      page: 9,
      pageSize: 20,
    });
    expect(page.items).toEqual([]);
    expect(page.total).toBe(3);
  });
});

describe('VendorCommercialService.create', () => {
  it('404s for a vendor outside scope and writes nothing', async () => {
    const { service, prisma } = build({ vendorFound: false });
    await expect(
      service.create(as('MANAGER'), VENDOR, dto()),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('finds the vendor among live vendors only', async () => {
    const { service, prisma } = build();
    await service.create(as('MANAGER'), VENDOR, dto());
    expect(prisma.vendor.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [{ id: VENDOR }, { ownerId: ME }, { archivedAt: null }],
      },
      select: { id: true },
    });
  });

  it('rejects an impossible calendar day with 400 and writes nothing', async () => {
    const { service, prisma } = build();
    const err = await service
      .create(as('BOSS'), VENDOR, dto({ effectiveFrom: '2026-02-30' }))
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as BadRequestException).getResponse()).toMatchObject({
      message: ['Enter a real start day.'],
      fields: { effectiveFrom: ['Enter a real start day.'] },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects terms that do not hold together before it opens a transaction', async () => {
    const { service, prisma } = build();
    const err = await service
      .create(
        as('BOSS'),
        VENDOR,
        dto({ payoutBasisPoints: null, payoutFlatPaise: null }),
      )
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as BadRequestException).getResponse()).toMatchObject({
      fields: {
        payoutBasisPoints: ['Enter the percentage of CTC the vendor is paid.'],
      },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('numbers the first version 1, defaults requireClientPaid to true and stamps the caller', async () => {
    const { service, tx } = build();
    const res = await service.create(
      as('BOSS'),
      VENDOR,
      dto({
        payoutBasisPoints: undefined,
        payoutFlatPaise: 50000,
        payoutKind: 'FLAT',
      }),
    );
    expect(tx.vendorCommercialAgreement.create).toHaveBeenCalledWith({
      data: {
        vendorId: VENDOR,
        version: 1,
        effectiveFrom: day('2026-12-20'),
        payoutKind: 'FLAT',
        payoutBasisPoints: null,
        payoutFlatPaise: 50000,
        payoutDays: 30,
        replacementDays: null,
        requireClientPaid: true,
        minSeatDays: null,
        note: null,
        createdById: ME,
        events: { create: { kind: 'CREATED', byId: ME } },
      },
      select: { id: true },
    });
    expect(res.id).toBe(AGREEMENT);
  });

  it('keeps basis points and flat paise as the integers sent, and an explicit requireClientPaid false', async () => {
    const { service, tx } = build();
    await service.create(
      as('BOSS'),
      VENDOR,
      dto({
        payoutBasisPoints: 1250,
        requireClientPaid: false,
        replacementDays: 90,
        minSeatDays: 45,
        note: 'Renegotiated',
      }),
    );
    expect(
      tx.vendorCommercialAgreement.create.mock.calls[0]?.[0],
    ).toMatchObject({
      data: {
        payoutBasisPoints: 1250,
        requireClientPaid: false,
        replacementDays: 90,
        minSeatDays: 45,
        note: 'Renegotiated',
      },
    });
  });

  it('locks the vendor row first, excluding archived vendors', async () => {
    const { service, tx } = build();
    await service.create(as('BOSS'), VENDOR, dto());
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    const strings = tx.$queryRaw.mock.calls[0]?.[0] as string[];
    expect(strings.join('?')).toContain('"archivedAt" IS NULL FOR UPDATE');
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.vendorCommercialAgreement.findFirst.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('404s when the vendor was archived between the check and the lock', async () => {
    const { service, tx } = build();
    tx.$queryRaw.mockResolvedValue([]);
    await expect(
      service.create(as('BOSS'), VENDOR, dto()),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.vendorCommercialAgreement.create).not.toHaveBeenCalled();
  });

  it('rejects a start day equal to the latest non-voided start day, and names it', async () => {
    const { service, tx } = build();
    tx.vendorCommercialAgreement.findFirst.mockResolvedValue({
      effectiveFrom: day('2026-12-01'),
    });
    const err = await service
      .create(as('BOSS'), VENDOR, dto({ effectiveFrom: '2026-12-01' }))
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as BadRequestException).getResponse()).toMatchObject({
      message: [
        'The start day must be after the start day of the latest version (1 Dec 2026).',
      ],
      fields: {
        effectiveFrom: [
          'The start day must be after the start day of the latest version (1 Dec 2026).',
        ],
      },
    });
    expect(tx.vendorCommercialAgreement.create).not.toHaveBeenCalled();
    expect(tx.vendorCommercialAgreement.findFirst).toHaveBeenCalledWith({
      where: { vendorId: VENDOR, voidedAt: null },
      select: { effectiveFrom: true },
      orderBy: { effectiveFrom: 'desc' },
    });
  });

  it('rejects a start day before the latest and accepts the day after it', async () => {
    const { service, tx } = build();
    tx.vendorCommercialAgreement.findFirst.mockResolvedValue({
      effectiveFrom: day('2026-12-01'),
    });
    await expect(
      service.create(as('BOSS'), VENDOR, dto({ effectiveFrom: '2026-11-30' })),
    ).rejects.toBeInstanceOf(BadRequestException);
    await service.create(
      as('BOSS'),
      VENDOR,
      dto({ effectiveFrom: '2026-12-02' }),
    );
    expect(tx.vendorCommercialAgreement.create).toHaveBeenCalledTimes(1);
  });

  it('takes the next number from every version, voided ones included', async () => {
    const { service, tx } = build();
    tx.vendorCommercialAgreement.aggregate.mockResolvedValue({
      _max: { version: 4 },
    });
    await service.create(as('BOSS'), VENDOR, dto());
    expect(tx.vendorCommercialAgreement.aggregate).toHaveBeenCalledWith({
      where: { vendorId: VENDOR },
      _max: { version: true },
    });
    expect(
      tx.vendorCommercialAgreement.create.mock.calls[0]?.[0],
    ).toMatchObject({ data: { version: 5 } });
  });

  it('maps a unique-version race to 409', async () => {
    const { service, tx } = build();
    tx.vendorCommercialAgreement.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    const err = await service
      .create(as('BOSS'), VENDOR, dto())
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect((err as ConflictException).message).toBe(
      'This vendor agreement was just changed by someone else. Refresh and try again.',
    );
  });

  it('rethrows any other error unchanged', async () => {
    const { service, tx } = build();
    const boom = new Error('db down');
    tx.vendorCommercialAgreement.create.mockRejectedValue(boom);
    await expect(service.create(as('BOSS'), VENDOR, dto())).rejects.toBe(boom);
  });
});

describe('VendorCommercialService.void', () => {
  const body = { reason: 'Terms renegotiated' };
  const future = (over: Record<string, unknown> = {}) => ({
    voidedAt: null,
    effectiveFrom: day('2026-12-20'),
    _count: { payouts: 0 },
    ...over,
  });

  it('404s for a vendor outside scope before any lock', async () => {
    const { service, prisma } = build({ vendorFound: false });
    await expect(
      service.void(as('MANAGER'), VENDOR, AGREEMENT, body),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('404s for a version of another vendor (looked up by id and vendorId)', async () => {
    const { service, tx } = build();
    const err = await service
      .void(as('BOSS'), VENDOR, AGREEMENT, body)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NotFoundException);
    expect((err as NotFoundException).message).toBe(
      'This agreement version was not found.',
    );
    expect(tx.vendorCommercialAgreement.findFirst).toHaveBeenCalledWith({
      where: { id: AGREEMENT, vendorId: VENDOR },
      select: {
        voidedAt: true,
        effectiveFrom: true,
        _count: { select: { payouts: true } },
      },
    });
    expect(tx.vendorCommercialAgreement.updateMany).not.toHaveBeenCalled();
  });

  it('404s when the vendor was archived before the lock', async () => {
    const { service, tx } = build();
    tx.$queryRaw.mockResolvedValue([]);
    await expect(
      service.void(as('BOSS'), VENDOR, AGREEMENT, body),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.vendorCommercialAgreement.findFirst).not.toHaveBeenCalled();
  });

  it('reports an already voided version before the start-day check', async () => {
    const { service, tx } = build();
    tx.vendorCommercialAgreement.findFirst.mockResolvedValue(
      future({
        voidedAt: new Date('2026-12-01'),
        effectiveFrom: day('2026-01-01'),
      }),
    );
    await expect(
      service.void(as('BOSS'), VENDOR, AGREEMENT, body),
    ).rejects.toThrow('This version is already voided.');
  });

  it.each(['2026-12-06', '2026-11-01'])(
    'refuses a version that has started (start day %s)',
    async (from) => {
      const { service, tx } = build();
      tx.vendorCommercialAgreement.findFirst.mockResolvedValue(
        future({ effectiveFrom: day(from) }),
      );
      await expect(
        service.void(as('BOSS'), VENDOR, AGREEMENT, body),
      ).rejects.toThrow(
        'Only a version that has not started yet can be voided',
      );
      expect(tx.vendorCommercialAgreement.updateMany).not.toHaveBeenCalled();
    },
  );

  it('refuses a version that starts today in India even when UTC is still yesterday', async () => {
    vi.setSystemTime(new Date('2026-12-06T20:00:00.000Z')); // India 2026-12-07
    const { service, tx } = build();
    tx.vendorCommercialAgreement.findFirst.mockResolvedValue(
      future({ effectiveFrom: day('2026-12-07') }),
    );
    await expect(
      service.void(as('BOSS'), VENDOR, AGREEMENT, body),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('refuses a version with a payout under it', async () => {
    const { service, tx } = build();
    tx.vendorCommercialAgreement.findFirst.mockResolvedValue(
      future({ _count: { payouts: 1 } }),
    );
    await expect(
      service.void(as('BOSS'), VENDOR, AGREEMENT, body),
    ).rejects.toThrow(
      'A payout was raised under this version, so it cannot be voided.',
    );
    expect(tx.vendorCommercialAgreement.updateMany).not.toHaveBeenCalled();
  });

  it('voids tomorrow’s version with the reason, the caller and a VOIDED event', async () => {
    const { service, tx, prisma } = build();
    tx.vendorCommercialAgreement.findFirst.mockResolvedValue(
      future({ effectiveFrom: day('2026-12-07') }),
    );
    prisma.vendorCommercialAgreement.findFirstOrThrow.mockResolvedValue(
      row(AGREEMENT, '2026-12-07', {
        voidedAt: NOW,
        voidedBy: PERSON,
        voidReason: body.reason,
      }),
    );
    const res = await service.void(as('BOSS'), VENDOR, AGREEMENT, body);
    expect(tx.vendorCommercialAgreement.updateMany).toHaveBeenCalledWith({
      where: { id: AGREEMENT, voidedAt: null },
      data: { voidedAt: NOW, voidedById: ME, voidReason: body.reason },
    });
    expect(tx.vendorAgreementEvent.create).toHaveBeenCalledWith({
      data: {
        agreementId: AGREEMENT,
        kind: 'VOIDED',
        byId: ME,
        note: body.reason,
      },
    });
    expect(res.state).toBe('VOIDED');
    expect(res.canVoid).toBe(false);
    expect(
      prisma.vendorCommercialAgreement.findFirstOrThrow,
    ).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: AGREEMENT, vendorId: VENDOR } }),
    );
  });

  it('maps a lost update (count 0) to 409 and writes no event', async () => {
    const { service, tx } = build();
    tx.vendorCommercialAgreement.findFirst.mockResolvedValue(future());
    tx.vendorCommercialAgreement.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.void(as('BOSS'), VENDOR, AGREEMENT, body),
    ).rejects.toThrow('just changed by someone else');
    expect(tx.vendorAgreementEvent.create).not.toHaveBeenCalled();
  });
});
