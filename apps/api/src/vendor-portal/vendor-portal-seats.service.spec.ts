import { ConflictException, NotFoundException } from '@nestjs/common';
import { isStaffEmail, isVendorLoginEmail } from '../auth/login-identity.js';
import { hashPassword } from '../auth/password.js';
import type { VendorSession } from '../auth/vendor-session.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { openOfSeat } from '../vendors/vendor-caps.js';
import type { ListVendorSeatsQuery } from './dto/list-vendor-seats.query.js';
import {
  MAX_VENDOR_SEATS,
  SEAT_EMAIL_TAKEN,
  SEAT_LIMIT,
  SEAT_NOT_FOUND,
  VendorPortalSeatsService,
  changeSeat,
  listSeats,
  openCounts,
  toSeatResponse,
} from './vendor-portal-seats.service.js';

vi.mock('../auth/password.js', () => ({
  hashPassword: vi.fn((p: string) => Promise.resolve(`hash:${p}`)),
}));

vi.mock('../auth/login-identity.js', () => ({
  isStaffEmail: vi.fn(() => Promise.resolve(false)),
  isVendorLoginEmail: vi.fn(() => Promise.resolve(false)),
}));

const vendor: VendorSession = {
  id: 'vendor-1',
  agencyId: '00000000-0000-4000-8000-000000000001',
  agencyName: 'Kumar Staffing',
  code: 7,
  name: 'Deepa Staffing',
  contactName: 'Deepa',
  email: 'deepa@agency.example',
  ownerId: 'manager-1',
  verificationStatus: 'APPROVED',
  userId: 'login-1',
  isMain: true,
};

const VERSION = new Date('2026-11-20T10:00:00.000Z');

const seatRow = {
  id: 'seat-1',
  name: 'Deepa',
  email: 'deepa.seat@agency.example',
  disabledAt: null,
  maxOpenSubmissions: 5,
  createdAt: new Date('2026-11-01T10:00:00.000Z'),
  _count: { candidatesSubmitted: 2 },
};

function setup(
  options: { lockedRows?: { updatedAt: Date }[]; count?: number } = {},
) {
  const tx = {
    $queryRaw: vi
      .fn()
      .mockResolvedValue(options.lockedRows ?? [{ updatedAt: VERSION }]),
    vendorUser: {
      updateMany: vi.fn().mockResolvedValue({ count: options.count ?? 1 }),
      findFirstOrThrow: vi.fn().mockResolvedValue(seatRow),
    },
    vendorSeatEvent: { create: vi.fn().mockResolvedValue({}) },
    submission: { count: vi.fn().mockResolvedValue(1) },
  };
  const prisma = {
    $transaction: vi.fn((fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  const service = new VendorPortalSeatsService(
    prisma as unknown as PrismaService,
  );
  return { service, tx };
}

const SEAT_WHERE = { id: 'seat-1', vendorId: 'vendor-1', isMain: false };

describe('VendorPortalSeatsService session version (T-2398)', () => {
  describe('setCap', () => {
    it('writes the cap with the locked updatedAt back, so the seat stays signed in', async () => {
      const { service, tx } = setup();
      const out = await service.setCap(vendor, 'seat-1', {
        maxOpenSubmissions: 5,
      });
      expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
      const sql = (tx.$queryRaw.mock.calls[0]![0] as string[]).join('?');
      expect(sql).toContain('FOR UPDATE');
      expect(sql).toContain('"vendorId"');
      expect(sql).toContain('"isMain" = false');
      expect(tx.$queryRaw.mock.calls[0]!.slice(1)).toEqual([
        'seat-1',
        'vendor-1',
      ]);
      expect(tx.vendorUser.updateMany).toHaveBeenCalledWith({
        where: SEAT_WHERE,
        data: { maxOpenSubmissions: 5, updatedAt: VERSION },
      });
      expect(tx.vendorSeatEvent.create).toHaveBeenCalledWith({
        data: { seatId: 'seat-1', kind: 'CAP_CHANGED', actorId: 'login-1' },
      });
      expect(out).toMatchObject({ id: 'seat-1', maxOpenSubmissions: 5 });
    });

    it('clears the cap with null and still keeps updatedAt', async () => {
      const { service, tx } = setup();
      await service.setCap(vendor, 'seat-1', { maxOpenSubmissions: null });
      expect(tx.vendorUser.updateMany.mock.calls[0]![0].data).toEqual({
        maxOpenSubmissions: null,
        updatedAt: VERSION,
      });
    });

    it('is 404 for a seat of another vendor or a main login, and writes nothing', async () => {
      const { service, tx } = setup({ lockedRows: [] });
      await expect(
        service.setCap(vendor, 'seat-9', { maxOpenSubmissions: 3 }),
      ).rejects.toThrow(new NotFoundException(SEAT_NOT_FOUND));
      expect(tx.vendorUser.updateMany).not.toHaveBeenCalled();
      expect(tx.vendorSeatEvent.create).not.toHaveBeenCalled();
    });
  });

  describe('changes that end the seat sessions', () => {
    it('disable moves updatedAt (no explicit value, no lock)', async () => {
      const { service, tx } = setup();
      await service.disable(vendor, 'seat-1');
      expect(tx.$queryRaw).not.toHaveBeenCalled();
      const data = tx.vendorUser.updateMany.mock.calls[0]![0].data;
      expect(data.disabledAt).toBeInstanceOf(Date);
      expect(data).not.toHaveProperty('updatedAt');
      expect(tx.vendorSeatEvent.create.mock.calls[0]![0].data.kind).toBe(
        'DISABLED',
      );
    });

    it('enable moves updatedAt', async () => {
      const { service, tx } = setup();
      await service.enable(vendor, 'seat-1');
      expect(tx.$queryRaw).not.toHaveBeenCalled();
      expect(tx.vendorUser.updateMany.mock.calls[0]![0].data).toEqual({
        disabledAt: null,
      });
    });

    it('password reset moves updatedAt and stores only the hash', async () => {
      const { service, tx } = setup();
      await service.resetPassword(vendor, 'seat-1', {
        password: 'Deepa-new-pass-1',
      });
      expect(tx.$queryRaw).not.toHaveBeenCalled();
      expect(tx.vendorUser.updateMany).toHaveBeenCalledWith({
        where: SEAT_WHERE,
        data: { passwordHash: 'hash:Deepa-new-pass-1' },
      });
      expect(tx.vendorSeatEvent.create.mock.calls[0]![0].data.kind).toBe(
        'PASSWORD_RESET',
      );
    });

    it('is 404 when the seat is not the vendor own non-main login', async () => {
      const { service, tx } = setup({ count: 0 });
      await expect(service.disable(vendor, 'seat-9')).rejects.toThrow(
        new NotFoundException(SEAT_NOT_FOUND),
      );
      expect(tx.vendorSeatEvent.create).not.toHaveBeenCalled();
    });
  });
});

describe('VendorPortalSeatsService.create (T-886)', () => {
  const dto = {
    email: 'deepa.new@agency.example',
    name: 'Deepa New',
    password: 'Deepa-pass-1',
  };

  function ready(over: { seats?: number; createError?: unknown } = {}) {
    const order: string[] = [];
    const tx = {
      $queryRaw: vi.fn(() => {
        order.push('lock');
        return Promise.resolve([]);
      }),
      vendorUser: {
        count: vi.fn(() => {
          order.push('count');
          return Promise.resolve(over.seats ?? 0);
        }),
        create: vi.fn(
          (_args: { data: { maxOpenSubmissions: number | null } }) => {
            order.push('create');
            return over.createError
              ? Promise.reject(over.createError)
              : Promise.resolve(seatRow);
          },
        ),
      },
      vendorSeatEvent: { create: vi.fn().mockResolvedValue({}) },
    };
    const prisma = {
      $transaction: vi.fn((fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
    };
    return {
      tx,
      prisma,
      order,
      service: new VendorPortalSeatsService(prisma as unknown as PrismaService),
    };
  }

  beforeEach(() => {
    vi.mocked(isStaffEmail).mockResolvedValue(false);
    vi.mocked(isVendorLoginEmail).mockResolvedValue(false);
    vi.mocked(hashPassword).mockClear();
  });

  it('refuses an email that is a staff login (409), before hashing or opening a transaction', async () => {
    const { prisma, service } = ready();
    vi.mocked(isStaffEmail).mockResolvedValue(true);
    await expect(service.create(vendor, dto)).rejects.toThrow(
      new ConflictException(SEAT_EMAIL_TAKEN),
    );
    expect(isVendorLoginEmail).not.toHaveBeenCalled();
    expect(hashPassword).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses an email that is another vendor login (409) and writes nothing', async () => {
    const { prisma, tx, service } = ready();
    vi.mocked(isVendorLoginEmail).mockResolvedValue(true);
    await expect(service.create(vendor, dto)).rejects.toThrow(
      new ConflictException(SEAT_EMAIL_TAKEN),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.vendorUser.create).not.toHaveBeenCalled();
  });

  it('checks the email against the dto email, through the database client', async () => {
    const { prisma, service } = ready();
    await service.create(vendor, dto);
    expect(isStaffEmail).toHaveBeenCalledWith(prisma, dto.email);
    expect(isVendorLoginEmail).toHaveBeenCalledWith(prisma, dto.email);
  });

  it('refuses the 26th seat (409) and counts only non-main logins of this vendor', async () => {
    const { tx, service } = ready({ seats: MAX_VENDOR_SEATS });
    await expect(service.create(vendor, dto)).rejects.toThrow(
      new ConflictException(SEAT_LIMIT),
    );
    expect(tx.vendorUser.count).toHaveBeenCalledWith({
      where: { vendorId: 'vendor-1', isMain: false },
    });
    expect(tx.vendorUser.create).not.toHaveBeenCalled();
    expect(tx.vendorSeatEvent.create).not.toHaveBeenCalled();
  });

  it('allows the 25th seat, one under the limit', async () => {
    const { tx, service } = ready({ seats: MAX_VENDOR_SEATS - 1 });
    await expect(service.create(vendor, dto)).resolves.toMatchObject({
      id: 'seat-1',
    });
    expect(tx.vendorUser.create).toHaveBeenCalledTimes(1);
  });

  it('locks the vendor row first, then counts, then creates', async () => {
    const { tx, order, service } = ready();
    await service.create(vendor, dto);
    expect(order).toEqual(['lock', 'count', 'create']);
    const sql = (tx.$queryRaw.mock.calls[0] as unknown as string[][])[0]!.join(
      '?',
    );
    expect(sql).toContain('"vendors"');
    expect(sql).toContain('FOR UPDATE');
  });

  it('stores the hash and never the password, a main-less seat made by the signed-in login, with no cap by default', async () => {
    const { tx, service } = ready();
    const out = await service.create(vendor, dto);
    const args = tx.vendorUser.create.mock.calls[0]![0];
    expect(args.data).toEqual({
      maxOpenSubmissions: null,
      vendorId: 'vendor-1',
      email: dto.email,
      name: dto.name,
      passwordHash: 'hash:Deepa-pass-1',
      isMain: false,
      createdByVendorUserId: 'login-1',
    });
    expect(JSON.stringify(args.data)).not.toContain(`"${dto.password}"`);
    expect(tx.vendorSeatEvent.create).toHaveBeenCalledWith({
      data: { seatId: 'seat-1', actorId: 'login-1', kind: 'CREATED' },
    });
    expect(out).toMatchObject({ openSubmissions: 0, disabled: false });
  });

  it('keeps a cap of 0 as 0, and a set cap as sent', async () => {
    const zero = ready();
    await zero.service.create(vendor, { ...dto, maxOpenSubmissions: 0 });
    expect(
      zero.tx.vendorUser.create.mock.calls[0]![0].data.maxOpenSubmissions,
    ).toBe(0);
    const five = ready();
    await five.service.create(vendor, { ...dto, maxOpenSubmissions: 5 });
    expect(
      five.tx.vendorUser.create.mock.calls[0]![0].data.maxOpenSubmissions,
    ).toBe(5);
  });

  it('turns a unique violation on the seat email into the same 409', async () => {
    const dup = new Prisma.PrismaClientKnownRequestError('dup', {
      code: 'P2002',
      clientVersion: '7.0.0',
    });
    const { tx, service } = ready({ createError: dup });
    await expect(service.create(vendor, dto)).rejects.toThrow(
      new ConflictException(SEAT_EMAIL_TAKEN),
    );
    expect(tx.vendorSeatEvent.create).not.toHaveBeenCalled();
  });

  it('rethrows any other error unchanged, and a Prisma error of another code too', async () => {
    const boom = new Error('connection lost');
    await expect(
      ready({ createError: boom }).service.create(vendor, dto),
    ).rejects.toBe(boom);
    const other = new Prisma.PrismaClientKnownRequestError('fk', {
      code: 'P2003',
      clientVersion: '7.0.0',
    });
    await expect(
      ready({ createError: other }).service.create(vendor, dto),
    ).rejects.toBe(other);
  });
});

describe('toSeatResponse and openCounts', () => {
  it('maps a null name to an empty string and a set disabledAt to disabled', () => {
    const off = toSeatResponse(
      {
        ...seatRow,
        name: null,
        disabledAt: new Date('2026-11-02T00:00:00.000Z'),
        maxOpenSubmissions: null,
        _count: { candidatesSubmitted: 4 },
      },
      2,
    );
    expect(off).toEqual({
      id: 'seat-1',
      name: '',
      email: seatRow.email,
      disabled: true,
      submissionsCount: 4,
      openSubmissions: 2,
      maxOpenSubmissions: null,
      createdAt: '2026-11-01T10:00:00.000Z',
    });
    expect(toSeatResponse(seatRow, 0).disabled).toBe(false);
  });

  it('keeps a zero cap as 0 and a null cap as null', () => {
    expect(
      toSeatResponse({ ...seatRow, maxOpenSubmissions: 0 }, 0)
        .maxOpenSubmissions,
    ).toBe(0);
    expect(
      toSeatResponse({ ...seatRow, maxOpenSubmissions: null }, 0)
        .maxOpenSubmissions,
    ).toBeNull();
  });

  it('asks nothing and returns an empty map for no seats', async () => {
    const count = vi.fn();
    const db = { submission: { count } } as unknown as PrismaService;
    const map = await openCounts(db, 'vendor-1', []);
    expect(map.size).toBe(0);
    expect(count).not.toHaveBeenCalled();
  });

  it('counts each seat on its own open rule', async () => {
    const count = vi.fn().mockResolvedValueOnce(3).mockResolvedValueOnce(0);
    const db = { submission: { count } } as unknown as PrismaService;
    const map = await openCounts(db, 'vendor-1', ['seat-1', 'seat-2']);
    expect(map.get('seat-1')).toBe(3);
    expect(map.get('seat-2')).toBe(0);
    expect(count).toHaveBeenNthCalledWith(1, {
      where: openOfSeat('vendor-1', 'seat-1'),
    });
    expect(count).toHaveBeenNthCalledWith(2, {
      where: openOfSeat('vendor-1', 'seat-2'),
    });
  });
});

describe('listSeats', () => {
  const query = (over: Partial<ListVendorSeatsQuery> = {}) =>
    Object.assign({ page: 1, pageSize: 20 }, over) as ListVendorSeatsQuery;

  function ready(rows: unknown[] = [seatRow], total = rows.length) {
    const prisma = {
      vendorUser: {
        findMany: vi.fn().mockResolvedValue(rows),
        count: vi.fn().mockResolvedValue(total),
      },
      submission: { count: vi.fn().mockResolvedValue(0) },
      $transaction: vi.fn((work: unknown[]) => Promise.all(work)),
    };
    return prisma;
  }

  it.each([undefined, ''])(
    'adds no search for q = %j, and lists only the vendor’s non-main logins',
    async (q) => {
      const prisma = ready();
      await listSeats(
        prisma as unknown as PrismaService,
        'vendor-1',
        query({ q }),
      );
      const expected = { vendorId: 'vendor-1', isMain: false };
      expect(prisma.vendorUser.findMany.mock.calls[0]![0].where).toEqual(
        expected,
      );
      expect(prisma.vendorUser.count).toHaveBeenCalledWith({ where: expected });
    },
  );

  it('searches the name and the email, case-insensitively, on the rows and the count', async () => {
    const prisma = ready();
    await listSeats(
      prisma as unknown as PrismaService,
      'vendor-1',
      query({ q: 'ann' }),
    );
    const where = {
      vendorId: 'vendor-1',
      isMain: false,
      OR: [
        { name: { contains: 'ann', mode: 'insensitive' } },
        { email: { contains: 'ann', mode: 'insensitive' } },
      ],
    };
    expect(prisma.vendorUser.findMany.mock.calls[0]![0].where).toEqual(where);
    expect(prisma.vendorUser.count).toHaveBeenCalledWith({ where });
  });

  it('pages newest first and gives zero open submissions to a seat the count map lacks', async () => {
    const prisma = ready([seatRow], 41);
    const res = await listSeats(
      prisma as unknown as PrismaService,
      'vendor-1',
      query({ page: 3, pageSize: 20 }),
    );
    const args = prisma.vendorUser.findMany.mock.calls[0]![0];
    expect(args).toMatchObject({
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: 40,
      take: 20,
    });
    expect(res).toMatchObject({ total: 41, page: 3, pageSize: 20 });
    expect(res.items[0]).toMatchObject({ id: 'seat-1', openSubmissions: 0 });
  });

  it('reads no open counts for an empty page', async () => {
    const prisma = ready([], 3);
    const res = await listSeats(
      prisma as unknown as PrismaService,
      'vendor-1',
      query({ page: 99 }),
    );
    expect(res).toMatchObject({ items: [], total: 3, page: 99 });
    expect(prisma.submission.count).not.toHaveBeenCalled();
  });

  it('is limited to the session vendor when called through the service', async () => {
    const prisma = ready([]);
    const service = new VendorPortalSeatsService(
      prisma as unknown as PrismaService,
    );
    await service.list(vendor, query());
    expect(prisma.vendorUser.findMany.mock.calls[0]![0].where).toMatchObject({
      vendorId: 'vendor-1',
      isMain: false,
    });
  });
});

describe('changeSeat', () => {
  function ready(over: { count?: number; lockedRows?: unknown[] } = {}) {
    const tx = {
      $queryRaw: vi
        .fn()
        .mockResolvedValue(over.lockedRows ?? [{ updatedAt: VERSION }]),
      vendorUser: {
        updateMany: vi.fn().mockResolvedValue({ count: over.count ?? 1 }),
        findFirstOrThrow: vi.fn().mockResolvedValue(seatRow),
      },
      vendorSeatEvent: { create: vi.fn().mockResolvedValue({}) },
      submission: { count: vi.fn().mockResolvedValue(2) },
    };
    return tx;
  }
  const seat = { id: 'seat-1', vendorId: 'vendor-1' };

  it('is a 404 for a seat that matches nothing, and writes no event', async () => {
    const tx = ready({ count: 0 });
    await expect(
      changeSeat(tx as never, seat, { actorId: 'login-1' }, 'ENABLED', {
        disabledAt: null,
      }),
    ).rejects.toThrow(new NotFoundException(SEAT_NOT_FOUND));
    // A main login or another vendor's seat never matches this where.
    expect(tx.vendorUser.updateMany.mock.calls[0]![0].where).toEqual({
      id: 'seat-1',
      vendorId: 'vendor-1',
      isMain: false,
    });
    expect(tx.vendorSeatEvent.create).not.toHaveBeenCalled();
    expect(tx.vendorUser.findFirstOrThrow).not.toHaveBeenCalled();
  });

  it('records a staff actor, and no vendor actor, for a change made from staff', async () => {
    const tx = ready();
    await changeSeat(
      tx as never,
      seat,
      { staffActorId: 'staff-1' },
      'DISABLED',
      { disabledAt: new Date() },
    );
    expect(tx.vendorSeatEvent.create).toHaveBeenCalledWith({
      data: { seatId: 'seat-1', kind: 'DISABLED', staffActorId: 'staff-1' },
    });
    expect(tx.vendorSeatEvent.create.mock.calls[0]![0].data).not.toHaveProperty(
      'actorId',
    );
  });

  it('locks and reads updatedAt only for a cap change', async () => {
    for (const kind of ['DISABLED', 'ENABLED', 'PASSWORD_RESET'] as const) {
      const tx = ready();
      await changeSeat(tx as never, seat, { actorId: 'l' }, kind, {});
      expect(tx.$queryRaw).not.toHaveBeenCalled();
      expect(tx.vendorUser.updateMany.mock.calls[0]![0].data).toEqual({});
    }
  });

  it('is a 404 for a cap change on a missing seat, before any write', async () => {
    const tx = ready({ lockedRows: [] });
    await expect(
      changeSeat(tx as never, seat, { actorId: 'l' }, 'CAP_CHANGED', {
        maxOpenSubmissions: 2,
      }),
    ).rejects.toThrow(new NotFoundException(SEAT_NOT_FOUND));
    expect(tx.vendorUser.updateMany).not.toHaveBeenCalled();
  });

  it('answers with the re-read seat and its open submissions', async () => {
    const tx = ready();
    const out = await changeSeat(
      tx as never,
      seat,
      { actorId: 'l' },
      'ENABLED',
      { disabledAt: null },
    );
    expect(out).toMatchObject({ id: 'seat-1', openSubmissions: 2 });
    expect(tx.vendorUser.findFirstOrThrow.mock.calls[0]![0].where).toEqual({
      id: 'seat-1',
      vendorId: 'vendor-1',
      isMain: false,
    });
  });
});
