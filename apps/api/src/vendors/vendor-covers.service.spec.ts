import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { Role } from '@fa/shared';
import { notifyCover } from '../common/cover-notices.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { VendorCoversService } from './vendor-covers.service.js';

vi.mock('../common/cover-notices.js', () => ({
  notifyCover: vi.fn().mockResolvedValue(0),
}));

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const FROM = '00000000-0000-4000-8000-0000000000f1';
const TO = '00000000-0000-4000-8000-0000000000f2';
const VENDOR = '00000000-0000-4000-8000-0000000000a1';
const COVER = '00000000-0000-4000-8000-0000000000c1';
const as = (role: Role, id = ME) => ({ agencyId: AGENCY, id, role });

const day = (d: string) => new Date(`${d}T00:00:00.000Z`);
const NOW = new Date('2026-12-06T05:00:00.000Z'); // India 2026-12-06

type Person = {
  id: string;
  name: string;
  role: string;
  archivedAt: Date | null;
};
const person = (id: string, over: Partial<Person> = {}): Person => ({
  id,
  name: 'Deepa',
  role: 'RECRUITER',
  archivedAt: null,
  ...over,
});

type Moment = {
  endsOn: Date;
  createdById: string;
  fromUser: Person;
  toUser: Person;
  vendor: {
    id: string;
    name: string;
    recruiterId: string | null;
    archivedAt: Date | null;
  };
};
const moment = (over: Partial<Moment> = {}): Moment => ({
  endsOn: day('2026-12-12'),
  createdById: ME,
  fromUser: person(FROM),
  toUser: person(TO),
  vendor: {
    id: VENDOR,
    name: 'Deepa Staffing',
    recruiterId: FROM,
    archivedAt: null,
  },
  ...over,
});

function build(opts: { vendorFound?: boolean; coverUser?: boolean } = {}) {
  const state = { moment: moment(), status: 'PENDING' as string };
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: VENDOR }]),
    vendor: {
      findUniqueOrThrow: vi
        .fn()
        .mockResolvedValue({ recruiterId: FROM, archivedAt: null }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    vendorCover: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue({ id: COVER }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      update: vi.fn().mockResolvedValue({}),
      findUniqueOrThrow: vi.fn((args: { select: Record<string, unknown> }) =>
        Promise.resolve(
          args.select.status ? { status: state.status } : state.moment,
        ),
      ),
    },
    vendorRecruiterChange: { create: vi.fn().mockResolvedValue({}) },
  };
  const coverRow = {
    id: COVER,
    fromUser: { id: FROM, name: 'Deepa', role: 'RECRUITER' },
    toUser: { id: TO, name: 'Deepa', role: 'RECRUITER' },
    startsOn: day('2026-12-10'),
    endsOn: day('2026-12-12'),
    status: 'PENDING',
    createdBy: { id: ME, name: 'Deepa', role: 'MANAGER' },
    createdAt: new Date('2026-12-06T05:00:00.000Z'),
  };
  const prisma = {
    vendor: {
      findFirst: vi
        .fn()
        .mockResolvedValue(opts.vendorFound === false ? null : { id: VENDOR }),
    },
    user: {
      findFirst: vi
        .fn()
        .mockResolvedValue(opts.coverUser === false ? null : { id: TO }),
    },
    vendorCover: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      findFirst: vi.fn().mockResolvedValue({ id: COVER }),
      findUniqueOrThrow: vi.fn().mockResolvedValue(coverRow),
    },
    $transaction: vi.fn(async (arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (t: typeof tx) => Promise<unknown>)(tx)
        : Promise.all(arg as Promise<unknown>[]),
    ),
  };
  const service = new VendorCoversService(prisma as unknown as PrismaService);
  return { service, prisma, tx, state };
}

beforeEach(() => vi.mocked(notifyCover).mockClear());

describe('VendorCoversService.list', () => {
  const query = { page: 1, pageSize: 20 };

  it.each<Role>(['ACCOUNTS', 'RECRUITER', 'TL'])(
    '403s for %s before any lookup',
    async (role) => {
      const { service, prisma } = build();
      await expect(
        service.list(as(role), VENDOR, query),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.vendor.findFirst).not.toHaveBeenCalled();
    },
  );

  it('404s for a vendor outside the Manager’s scope and reads no covers', async () => {
    const { service, prisma } = build({ vendorFound: false });
    await expect(
      service.list(as('MANAGER'), VENDOR, query),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.vendor.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [{ id: VENDOR }, { agencyId: AGENCY }, { ownerId: ME }],
      },
      select: { id: true },
    });
    expect(prisma.vendorCover.findMany).not.toHaveBeenCalled();
  });

  it('scopes the Owner by agency', async () => {
    const { service, prisma } = build();
    await service.list(as('BOSS'), VENDOR, query);
    expect(prisma.vendor.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [{ id: VENDOR }, { agencyId: AGENCY }, { agencyId: AGENCY }],
      },
      select: { id: true },
    });
  });

  it('pages newest start first with an id tie-break and keeps the total past the end', async () => {
    const { service, prisma } = build();
    prisma.vendorCover.count.mockResolvedValue(4);
    const page = await service.list(as('BOSS'), VENDOR, {
      page: 5,
      pageSize: 10,
    });
    expect(prisma.vendorCover.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { vendorId: VENDOR },
        orderBy: [{ startsOn: 'desc' }, { id: 'desc' }],
        skip: 40,
        take: 10,
      }),
    );
    expect(prisma.vendorCover.count).toHaveBeenCalledWith({
      where: { vendorId: VENDOR },
    });
    expect(page).toEqual({ items: [], total: 4, page: 5, pageSize: 10 });
  });
});

describe('VendorCoversService.create', () => {
  const dto = (over: Record<string, string> = {}) => ({
    toUserId: TO,
    startsOn: '2026-12-10',
    endsOn: '2026-12-12',
    ...over,
  });

  it.each<Role>(['TL', 'RECRUITER', 'ACCOUNTS'])(
    '403s for %s before any lookup',
    async (role) => {
      const { service, prisma } = build();
      await expect(
        service.create(as(role), VENDOR, dto(), NOW),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.vendor.findFirst).not.toHaveBeenCalled();
      expect(prisma.user.findFirst).not.toHaveBeenCalled();
    },
  );

  it('404s for a vendor outside scope, archived vendors left out, and does not look up the cover', async () => {
    const { service, prisma } = build({ vendorFound: false });
    await expect(
      service.create(as('MANAGER'), VENDOR, dto(), NOW),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.vendor.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [
          { id: VENDOR },
          { archivedAt: null },
          { agencyId: AGENCY },
          { ownerId: ME },
        ],
      },
      select: { id: true },
    });
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
  });

  it('rejects a start day in the past by India day, not UTC day', async () => {
    const late = new Date('2026-12-06T20:00:00.000Z'); // India 2026-12-07
    const { service } = build();
    await expect(
      service.create(as('BOSS'), VENDOR, dto({ startsOn: '2026-12-06' }), late),
    ).rejects.toThrow('The cover cannot start in the past.');
    const ok = build();
    await ok.service.create(
      as('BOSS'),
      VENDOR,
      dto({ startsOn: '2026-12-07', endsOn: '2026-12-08' }),
      late,
    );
    expect(ok.tx.vendorCover.create).toHaveBeenCalledTimes(1);
  });

  it('rejects an end before the start and accepts a single-day cover', async () => {
    const { service, prisma, tx } = build();
    await expect(
      service.create(
        as('BOSS'),
        VENDOR,
        dto({ startsOn: '2026-12-10', endsOn: '2026-12-09' }),
        NOW,
      ),
    ).rejects.toThrow('The end date cannot be before the start date.');
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
    await service.create(
      as('BOSS'),
      VENDOR,
      dto({ startsOn: '2026-12-10', endsOn: '2026-12-10' }),
      NOW,
    );
    expect(tx.vendorCover.create).toHaveBeenCalledTimes(1);
  });

  it('refuses a cover who is not an active recruiter in scope, and opens no transaction', async () => {
    const { service, prisma } = build({ coverUser: false });
    const err = await service
      .create(as('MANAGER'), VENDOR, dto(), NOW)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as BadRequestException).message).toBe(
      'Choose an active recruiter in your team to cover this vendor.',
    );
    const where = prisma.user.findFirst.mock.calls[0]?.[0] as {
      where: { AND: unknown[] };
    };
    expect(where.where.AND).toEqual([
      { id: TO },
      expect.objectContaining({ OR: expect.any(Array) as unknown }),
      { agencyId: AGENCY },
      { role: 'RECRUITER', archivedAt: null },
    ]);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses a vendor with no mapped recruiter', async () => {
    const { service, tx } = build();
    tx.vendor.findUniqueOrThrow.mockResolvedValue({
      recruiterId: null,
      archivedAt: null,
    });
    await expect(
      service.create(as('BOSS'), VENDOR, dto(), NOW),
    ).rejects.toThrow('This vendor has no recruiter yet.');
    expect(tx.vendorCover.create).not.toHaveBeenCalled();
  });

  it('refuses covering with the vendor’s own recruiter', async () => {
    const { service, tx } = build();
    tx.vendor.findUniqueOrThrow.mockResolvedValue({
      recruiterId: TO,
      archivedAt: null,
    });
    await expect(
      service.create(as('BOSS'), VENDOR, dto(), NOW),
    ).rejects.toThrow(
      'Choose someone other than the recruiter this vendor is mapped to.',
    );
  });

  it('404s when the vendor was archived after the first check', async () => {
    const { service, tx } = build();
    tx.vendor.findUniqueOrThrow.mockResolvedValue({
      recruiterId: FROM,
      archivedAt: NOW,
    });
    await expect(
      service.create(as('BOSS'), VENDOR, dto(), NOW),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('404s when the lock finds no vendor', async () => {
    const { service, tx } = build();
    tx.$queryRaw.mockResolvedValue([]);
    await expect(
      service.create(as('BOSS'), VENDOR, dto(), NOW),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.vendorCover.create).not.toHaveBeenCalled();
  });

  it('refuses a second open cover with 409 and counts only PENDING and ACTIVE', async () => {
    const { service, tx } = build();
    tx.vendorCover.count.mockResolvedValue(1);
    await expect(
      service.create(as('BOSS'), VENDOR, dto(), NOW),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.vendorCover.count).toHaveBeenCalledWith({
      where: { vendorId: VENDOR, status: { in: ['PENDING', 'ACTIVE'] } },
    });
    expect(tx.vendorCover.create).not.toHaveBeenCalled();
  });

  it('a future cover is PENDING: from-user comes from the vendor, not the body, and nothing is handed over', async () => {
    const { service, tx } = build();
    const res = await service.create(
      as('MANAGER'),
      VENDOR,
      { ...dto(), fromUserId: 'ignored' } as ReturnType<typeof dto>,
      NOW,
    );
    expect(tx.vendorCover.create).toHaveBeenCalledWith({
      data: {
        vendorId: VENDOR,
        fromUserId: FROM,
        toUserId: TO,
        startsOn: day('2026-12-10'),
        endsOn: day('2026-12-12'),
        createdById: ME,
      },
      select: { id: true },
    });
    expect(tx.vendorCover.updateMany).not.toHaveBeenCalled();
    expect(tx.vendorRecruiterChange.create).not.toHaveBeenCalled();
    expect(notifyCover).not.toHaveBeenCalled();
    expect(res.id).toBe(COVER);
  });

  it('a cover starting today hands the vendor over inside the same transaction', async () => {
    const { service, tx, prisma } = build();
    await service.create(
      as('MANAGER'),
      VENDOR,
      dto({ startsOn: '2026-12-06' }),
      NOW,
    );
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.vendorCover.updateMany).toHaveBeenCalledWith({
      where: { id: COVER, status: 'PENDING' },
      data: { status: 'ACTIVE' },
    });
    expect(tx.vendor.updateMany).toHaveBeenCalledWith({
      where: { id: VENDOR, recruiterId: FROM },
      data: { recruiterId: TO },
    });
    expect(tx.vendorRecruiterChange.create).toHaveBeenCalledWith({
      data: {
        vendorId: VENDOR,
        fromRecruiterId: FROM,
        toRecruiterId: TO,
        changedById: ME,
      },
    });
    expect(notifyCover).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ id: COVER }),
      { kind: 'VENDOR_COVER', name: 'Deepa Staffing' },
      'started',
    );
  });
});

describe('VendorCoversService start (via create for today)', () => {
  const today = {
    toUserId: TO,
    startsOn: '2026-12-06',
    endsOn: '2026-12-08',
  };

  it.each([
    [
      'the vendor was archived',
      moment({
        vendor: { id: VENDOR, name: 'V', recruiterId: FROM, archivedAt: NOW },
      }),
    ],
    [
      'the vendor was re-mapped',
      moment({
        vendor: {
          id: VENDOR,
          name: 'V',
          recruiterId: 'someone',
          archivedAt: null,
        },
      }),
    ],
    [
      'the covering person was archived',
      moment({ toUser: person(TO, { archivedAt: NOW }) }),
    ],
    [
      'the covering person is no longer a recruiter',
      moment({ toUser: person(TO, { role: 'TL' }) }),
    ],
  ])('cancels the cover when %s', async (_why, m) => {
    const { service, tx, state } = build();
    state.moment = m;
    await service.create(as('BOSS'), VENDOR, today, NOW);
    expect(tx.vendorCover.update).toHaveBeenCalledWith({
      where: { id: COVER },
      data: { status: 'CANCELLED' },
    });
    expect(tx.vendor.updateMany).not.toHaveBeenCalled();
    expect(tx.vendorRecruiterChange.create).not.toHaveBeenCalled();
    expect(notifyCover).not.toHaveBeenCalled();
  });

  it('does nothing when another tick already started the cover', async () => {
    const { service, tx } = build();
    tx.vendorCover.updateMany.mockResolvedValue({ count: 0 });
    await service.create(as('BOSS'), VENDOR, today, NOW);
    expect(tx.vendorCover.findUniqueOrThrow).not.toHaveBeenCalled();
    expect(tx.vendor.updateMany).not.toHaveBeenCalled();
    expect(notifyCover).not.toHaveBeenCalled();
  });

  it('writes no change row when the guarded handover finds the recruiter changed', async () => {
    const { service, tx } = build();
    tx.vendor.updateMany.mockResolvedValue({ count: 0 });
    await service.create(as('BOSS'), VENDOR, today, NOW);
    expect(tx.vendorRecruiterChange.create).not.toHaveBeenCalled();
  });
});

describe('VendorCoversService.processDue', () => {
  it('ends covers whose last day is before today and starts covers whose first day has come', async () => {
    const { service, prisma, tx, state } = build();
    prisma.vendorCover.findMany
      .mockResolvedValueOnce([{ id: 'e1', vendorId: VENDOR }])
      .mockResolvedValueOnce([
        { id: 's1', vendorId: VENDOR },
        { id: 's2', vendorId: VENDOR },
      ]);
    state.moment = moment();
    const n = await service.processDue(NOW);
    expect(n).toBe(3);
    expect(prisma.vendorCover.findMany).toHaveBeenNthCalledWith(1, {
      where: { status: 'ACTIVE', endsOn: { lt: day('2026-12-06') } },
      select: { id: true, vendorId: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 200,
    });
    expect(prisma.vendorCover.findMany).toHaveBeenNthCalledWith(2, {
      where: { status: 'PENDING', startsOn: { lte: day('2026-12-06') } },
      select: { id: true, vendorId: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 200,
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(3);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(3);
    const statuses = tx.vendorCover.updateMany.mock.calls.map(
      (c) => (c[0] as { data: { status: string } }).data.status,
    );
    expect(statuses).toEqual(['ENDED', 'ACTIVE', 'ACTIVE']);
  });

  it('a row that throws does not stop the rest of the tick', async () => {
    const { service, prisma, tx, state } = build();
    prisma.vendorCover.findMany
      .mockResolvedValueOnce([{ id: 'e1', vendorId: 'gone' }])
      .mockResolvedValueOnce([{ id: 's1', vendorId: VENDOR }]);
    state.moment = moment();
    tx.$queryRaw.mockResolvedValueOnce([]).mockResolvedValue([{ id: VENDOR }]);
    const n = await service.processDue(NOW);
    expect(n).toBe(1);
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(tx.vendorCover.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 's1', status: 'PENDING' } }),
    );
  });

  it('returns 0 and opens no transaction when nothing is due', async () => {
    const { service, prisma } = build();
    expect(await service.processDue(NOW)).toBe(0);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('uses the India day for the cut-off', async () => {
    const { service, prisma } = build();
    await service.processDue(new Date('2026-12-06T20:00:00.000Z'));
    expect(prisma.vendorCover.findMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: { status: 'ACTIVE', endsOn: { lt: day('2026-12-07') } },
      }),
    );
  });
});

describe('VendorCoversService end (via processDue)', () => {
  async function runEnd(m: Moment) {
    const ctx = build();
    ctx.prisma.vendorCover.findMany
      .mockResolvedValueOnce([{ id: COVER, vendorId: VENDOR }])
      .mockResolvedValueOnce([]);
    ctx.state.moment = m;
    await ctx.service.processDue(NOW);
    return ctx;
  }

  it('hands the vendor back when the covering recruiter still holds it', async () => {
    const { tx } = await runEnd(
      moment({
        vendor: { id: VENDOR, name: 'V', recruiterId: TO, archivedAt: null },
      }),
    );
    expect(tx.vendor.updateMany).toHaveBeenCalledWith({
      where: { id: VENDOR, recruiterId: TO },
      data: { recruiterId: FROM },
    });
    expect(tx.vendorRecruiterChange.create).toHaveBeenCalledWith({
      data: {
        vendorId: VENDOR,
        fromRecruiterId: TO,
        toRecruiterId: FROM,
        changedById: ME,
      },
    });
    expect(notifyCover).toHaveBeenCalledWith(
      tx,
      expect.anything(),
      { kind: 'VENDOR_COVER', name: 'V' },
      'ended',
    );
  });

  it('does not hand back to an archived original recruiter, but still tells both', async () => {
    const { tx } = await runEnd(
      moment({
        fromUser: person(FROM, { archivedAt: NOW }),
        vendor: { id: VENDOR, name: 'V', recruiterId: TO, archivedAt: null },
      }),
    );
    expect(tx.vendor.updateMany).not.toHaveBeenCalled();
    expect(notifyCover).toHaveBeenCalledTimes(1);
  });

  it('does not hand back to an original who is no longer a recruiter', async () => {
    const { tx } = await runEnd(
      moment({
        fromUser: person(FROM, { role: 'MANAGER' }),
        vendor: { id: VENDOR, name: 'V', recruiterId: TO, archivedAt: null },
      }),
    );
    expect(tx.vendor.updateMany).not.toHaveBeenCalled();
  });

  it('leaves a vendor that was re-mapped by someone else alone', async () => {
    const { tx } = await runEnd(
      moment({
        vendor: {
          id: VENDOR,
          name: 'V',
          recruiterId: 'other',
          archivedAt: null,
        },
      }),
    );
    expect(tx.vendor.updateMany).not.toHaveBeenCalled();
    expect(notifyCover).toHaveBeenCalledTimes(1);
  });

  it('writes no change row when the guarded update finds the recruiter changed', async () => {
    const ctx = build();
    ctx.prisma.vendorCover.findMany
      .mockResolvedValueOnce([{ id: COVER, vendorId: VENDOR }])
      .mockResolvedValueOnce([]);
    ctx.state.moment = moment({
      vendor: { id: VENDOR, name: 'V', recruiterId: TO, archivedAt: null },
    });
    ctx.tx.vendor.updateMany.mockResolvedValue({ count: 0 });
    await ctx.service.processDue(NOW);
    expect(ctx.tx.vendorRecruiterChange.create).not.toHaveBeenCalled();
  });

  it('does nothing when another tick already ended the cover', async () => {
    const ctx = build();
    ctx.prisma.vendorCover.findMany
      .mockResolvedValueOnce([{ id: COVER, vendorId: VENDOR }])
      .mockResolvedValueOnce([]);
    ctx.tx.vendorCover.updateMany.mockResolvedValue({ count: 0 });
    await ctx.service.processDue(NOW);
    expect(notifyCover).not.toHaveBeenCalled();
    expect(ctx.tx.vendor.updateMany).not.toHaveBeenCalled();
  });
});

describe('VendorCoversService.cancel', () => {
  it('403s for Accounts and Team Lead', async () => {
    for (const role of ['ACCOUNTS', 'TL'] as const) {
      const { service, prisma } = build();
      await expect(
        service.cancel(as(role), VENDOR, COVER),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.vendorCover.findFirst).not.toHaveBeenCalled();
    }
  });

  it('lets the Owner end any cover of the agency (no involvement filter)', async () => {
    const { service, prisma, state } = build();
    state.status = 'PENDING';
    await service.cancel(as('BOSS'), VENDOR, COVER);
    expect(prisma.vendorCover.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [
          { id: COVER, vendorId: VENDOR, vendor: { agencyId: AGENCY } },
          {},
        ],
      },
      select: { id: true },
    });
  });

  it('limits a Manager or Recruiter to covers they are on or set up', async () => {
    for (const role of ['MANAGER', 'RECRUITER'] as const) {
      const { service, prisma } = build();
      await service.cancel(as(role), VENDOR, COVER);
      expect(prisma.vendorCover.findFirst).toHaveBeenCalledWith({
        where: {
          AND: [
            { id: COVER, vendorId: VENDOR, vendor: { agencyId: AGENCY } },
            {
              OR: [{ fromUserId: ME }, { toUserId: ME }, { createdById: ME }],
            },
          ],
        },
        select: { id: true },
      });
    }
  });

  it('404s for an uninvolved recruiter or another agency’s cover', async () => {
    const { service, prisma } = build();
    prisma.vendorCover.findFirst.mockResolvedValue(null);
    const err = await service
      .cancel(as('RECRUITER'), VENDOR, COVER)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NotFoundException);
    expect((err as NotFoundException).message).toBe(
      'This cover was not found.',
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('cancels a PENDING cover with a guarded update and hands nothing over', async () => {
    const { service, tx, state } = build();
    state.status = 'PENDING';
    await service.cancel(as('BOSS'), VENDOR, COVER);
    expect(tx.vendorCover.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.vendorCover.updateMany).toHaveBeenCalledWith({
      where: { id: COVER, status: 'PENDING' },
      data: { status: 'CANCELLED' },
    });
    expect(tx.vendor.updateMany).not.toHaveBeenCalled();
    expect(notifyCover).not.toHaveBeenCalled();
  });

  it('ends an ACTIVE cover as CANCELLED and hands the vendor back', async () => {
    const { service, tx, state } = build();
    state.status = 'ACTIVE';
    state.moment = moment({
      vendor: { id: VENDOR, name: 'V', recruiterId: TO, archivedAt: null },
    });
    await service.cancel(as('BOSS'), VENDOR, COVER);
    expect(tx.vendorCover.updateMany).toHaveBeenCalledWith({
      where: { id: COVER, status: 'ACTIVE' },
      data: { status: 'CANCELLED' },
    });
    expect(tx.vendor.updateMany).toHaveBeenCalledWith({
      where: { id: VENDOR, recruiterId: TO },
      data: { recruiterId: FROM },
    });
    expect(notifyCover).toHaveBeenCalledWith(
      tx,
      expect.anything(),
      expect.anything(),
      'ended',
    );
  });

  it.each(['ENDED', 'CANCELLED'])('409s for a %s cover', async (status) => {
    const { service, tx, state } = build();
    state.status = status;
    await expect(service.cancel(as('BOSS'), VENDOR, COVER)).rejects.toThrow(
      'This cover has already finished.',
    );
    expect(tx.vendorCover.updateMany).not.toHaveBeenCalled();
  });

  it('locks the vendor row before it reads the status', async () => {
    const { service, tx } = build();
    await service.cancel(as('BOSS'), VENDOR, COVER);
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.vendorCover.findUniqueOrThrow.mock.invocationCallOrder[0] ?? 0,
    );
  });
});

describe('VendorCoversService.endAllForArchive', () => {
  it('does nothing when the vendor has no live cover, reading only pending and active ones', async () => {
    const { service, tx } = build();
    await service.endAllForArchive(tx as never, VENDOR);
    expect(tx.vendorCover.findMany).toHaveBeenCalledWith({
      where: { vendorId: VENDOR, status: { in: ['PENDING', 'ACTIVE'] } },
      select: { id: true, status: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    expect(tx.vendorCover.updateMany).not.toHaveBeenCalled();
    expect(notifyCover).not.toHaveBeenCalled();
  });

  it('cancels a PENDING cover with a guarded update, no hand-back and no notice', async () => {
    const { service, tx } = build();
    tx.vendorCover.findMany.mockResolvedValue([
      { id: COVER, status: 'PENDING' },
    ]);
    await service.endAllForArchive(tx as never, VENDOR);
    expect(tx.vendorCover.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.vendorCover.updateMany).toHaveBeenCalledWith({
      where: { id: COVER, status: 'PENDING' },
      data: { status: 'CANCELLED' },
    });
    expect(tx.vendor.updateMany).not.toHaveBeenCalled();
    expect(notifyCover).not.toHaveBeenCalled();
  });

  it('ends an ACTIVE cover as CANCELLED, hands the vendor back and tells both people', async () => {
    const { service, tx, state } = build();
    state.moment = moment({
      vendor: {
        id: VENDOR,
        name: 'V',
        recruiterId: TO,
        archivedAt: new Date(),
      },
    });
    tx.vendorCover.findMany.mockResolvedValue([
      { id: COVER, status: 'ACTIVE' },
    ]);
    await service.endAllForArchive(tx as never, VENDOR);
    expect(tx.vendorCover.updateMany).toHaveBeenCalledWith({
      where: { id: COVER, status: 'ACTIVE' },
      data: { status: 'CANCELLED' },
    });
    expect(tx.vendor.updateMany).toHaveBeenCalledWith({
      where: { id: VENDOR, recruiterId: TO },
      data: { recruiterId: FROM },
    });
    expect(notifyCover).toHaveBeenCalledWith(
      tx,
      expect.anything(),
      expect.anything(),
      'ended',
    );
  });

  it('handles an active and a pending cover together', async () => {
    const { service, tx, state } = build();
    state.moment = moment({
      vendor: { id: VENDOR, name: 'V', recruiterId: TO, archivedAt: null },
    });
    tx.vendorCover.findMany.mockResolvedValue([
      { id: COVER, status: 'ACTIVE' },
      { id: 'cover-2', status: 'PENDING' },
    ]);
    await service.endAllForArchive(tx as never, VENDOR);
    expect(tx.vendorCover.updateMany).toHaveBeenCalledWith({
      where: { id: COVER, status: 'ACTIVE' },
      data: { status: 'CANCELLED' },
    });
    expect(tx.vendorCover.updateMany).toHaveBeenCalledWith({
      where: { id: 'cover-2', status: 'PENDING' },
      data: { status: 'CANCELLED' },
    });
  });
});
