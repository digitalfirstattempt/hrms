import { NotFoundException } from '@nestjs/common';
import { vi } from 'vitest';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { openOfSeat } from '../vendors/vendor-caps.js';
import {
  changeSeat,
  listSeats,
  MAX_VENDOR_SEATS,
  SEAT_EMAIL_TAKEN,
  SEAT_LIMIT,
  SEAT_NOT_FOUND,
  toSeatResponse,
  VendorPortalSeatsService,
} from './vendor-portal-seats.service.js';

vi.mock('../auth/login-identity.js', () => ({
  isStaffEmail: vi.fn().mockResolvedValue(false),
  isVendorLoginEmail: vi.fn().mockResolvedValue(false),
}));
vi.mock('../auth/password.js', () => ({
  hashPassword: vi.fn().mockResolvedValue('HASH'),
}));
import { isStaffEmail, isVendorLoginEmail } from '../auth/login-identity.js';
import { hashPassword } from '../auth/password.js';

const main = { id: 'v1', userId: 'main1', isMain: true } as never;

function seatRow(over: Record<string, unknown> = {}) {
  return {
    id: 'seat1',
    name: 'Deepa',
    email: 'deepa@vendor.test',
    disabledAt: null as Date | null,
    maxOpenSubmissions: null as number | null,
    createdAt: new Date('2026-11-01T05:00:00Z'),
    _count: { candidatesSubmitted: 4 },
    ...over,
  };
}

function build() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: 'v1' }]),
    vendorUser: {
      count: vi.fn().mockResolvedValue(3),
      create: vi.fn().mockResolvedValue(seatRow()),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findFirstOrThrow: vi.fn().mockResolvedValue(seatRow()),
    },
    vendorSeatEvent: { create: vi.fn().mockResolvedValue({}) },
    submission: { count: vi.fn().mockResolvedValue(2) },
  };
  const prisma = {
    ...tx,
    vendorUser: { ...tx.vendorUser, findMany: vi.fn().mockResolvedValue([]) },
    $transaction: vi.fn((arg: unknown) =>
      typeof arg === 'function' ? (arg as (t: typeof tx) => unknown)(tx) : Promise.all(arg as Promise<unknown>[]),
    ),
  };
  return { svc: new VendorPortalSeatsService(prisma as unknown as PrismaService), tx, prisma };
}

beforeEach(() => {
  vi.mocked(isStaffEmail).mockResolvedValue(false);
  vi.mocked(isVendorLoginEmail).mockResolvedValue(false);
});

describe('toSeatResponse', () => {
  it('shows a seat with its name, state, submission counts and ISO creation time', () => {
    expect(toSeatResponse(seatRow({ maxOpenSubmissions: 5 }) as never, 2)).toEqual({
      id: 'seat1',
      name: 'Deepa',
      email: 'deepa@vendor.test',
      disabled: false,
      submissionsCount: 4,
      openSubmissions: 2,
      maxOpenSubmissions: 5,
      createdAt: '2026-11-01T05:00:00.000Z',
    });
  });

  it('shows a switched-off seat as disabled and a missing name as empty', () => {
    const out = toSeatResponse(seatRow({ disabledAt: new Date(), name: null }) as never, 0);
    expect(out).toMatchObject({ disabled: true, name: '' });
  });
});

describe('listSeats', () => {
  it("lists only the vendor's own non-main logins, newest first, with the open count of each", async () => {
    const { prisma, tx } = build();
    prisma.vendorUser.findMany.mockResolvedValue([seatRow(), seatRow({ id: 'seat2' })]);
    prisma.vendorUser.count.mockResolvedValue(2);
    tx.submission.count.mockResolvedValueOnce(3).mockResolvedValueOnce(0);
    const page = await listSeats(prisma as unknown as PrismaService, 'v1', { page: 1, pageSize: 20 } as never);
    expect(prisma.vendorUser.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { vendorId: 'v1', isMain: false },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      }),
    );
    expect(tx.submission.count).toHaveBeenCalledWith({ where: openOfSeat('v1', 'seat1') });
    expect(page.items.map((i) => i.openSubmissions)).toEqual([3, 0]);
    expect(page.total).toBe(2);
  });

  it('searches the name or the email without leaving the vendor', async () => {
    const { prisma } = build();
    await listSeats(prisma as unknown as PrismaService, 'v1', { page: 1, pageSize: 20, q: 'dee' } as never);
    const contains = { contains: 'dee', mode: 'insensitive' };
    expect(prisma.vendorUser.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { vendorId: 'v1', isMain: false, OR: [{ name: contains }, { email: contains }] },
      }),
    );
  });
});

describe('VendorPortalSeatsService.create', () => {
  const dto = { name: 'Deepa', email: 'deepa@vendor.test', password: 'secret-pass-1' } as never;

  it.each([
    ['a staff email', isStaffEmail],
    ['a vendor login email', isVendorLoginEmail],
  ])('refuses %s with 409 before hashing anything', async (_n, fn) => {
    const { svc } = build();
    vi.mocked(fn).mockResolvedValue(true);
    vi.mocked(hashPassword).mockClear();
    await expect(svc.create(main, dto)).rejects.toThrow(SEAT_EMAIL_TAKEN);
    expect(hashPassword).not.toHaveBeenCalled();
  });

  it('refuses the 26th seat under the vendor row lock', async () => {
    const { svc, tx } = build();
    tx.vendorUser.count.mockResolvedValue(MAX_VENDOR_SEATS);
    await expect(svc.create(main, dto)).rejects.toThrow(SEAT_LIMIT);
    expect(tx.$queryRaw).toHaveBeenCalledOnce();
    expect(tx.vendorUser.count).toHaveBeenCalledWith({ where: { vendorId: 'v1', isMain: false } });
    expect(tx.vendorUser.create).not.toHaveBeenCalled();
  });

  it('creates a non-main seat of the session vendor, with the hash and the maker, and logs CREATED', async () => {
    const { svc, tx } = build();
    const out = await svc.create(main, { ...(dto as object), maxOpenSubmissions: 5 } as never);
    expect(tx.vendorUser.create).toHaveBeenCalledWith({
      data: {
        maxOpenSubmissions: 5,
        vendorId: 'v1',
        email: 'deepa@vendor.test',
        name: 'Deepa',
        passwordHash: 'HASH',
        isMain: false,
        createdByVendorUserId: 'main1',
      },
      select: expect.anything(),
    });
    expect(tx.vendorSeatEvent.create).toHaveBeenCalledWith({
      data: { seatId: 'seat1', actorId: 'main1', kind: 'CREATED' },
    });
    expect(out).toMatchObject({ id: 'seat1', openSubmissions: 0 });
  });

  it('stores no cap when none is given', async () => {
    const { svc, tx } = build();
    await svc.create(main, dto);
    expect(tx.vendorUser.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ maxOpenSubmissions: null }) }),
    );
  });

  it('turns a lost race on the unique email into the same 409 and rethrows other errors', async () => {
    const { svc, tx } = build();
    tx.vendorUser.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' }),
    );
    await expect(svc.create(main, dto)).rejects.toThrow(SEAT_EMAIL_TAKEN);
    tx.vendorUser.create.mockRejectedValueOnce(new Error('boom'));
    await expect(svc.create(main, dto)).rejects.toThrow('boom');
  });
});

describe('seat changes by the main login', () => {
  it('resets the password with a fresh hash and logs PASSWORD_RESET', async () => {
    const { svc, tx } = build();
    await svc.resetPassword(main, 'seat1', { password: 'new-pass-123' } as never);
    expect(tx.vendorUser.updateMany).toHaveBeenCalledWith({
      where: { id: 'seat1', vendorId: 'v1', isMain: false },
      data: { passwordHash: 'HASH' },
    });
    expect(tx.vendorSeatEvent.create).toHaveBeenCalledWith({
      data: { seatId: 'seat1', kind: 'PASSWORD_RESET', actorId: 'main1' },
    });
  });

  it('switches a seat off and on, and sets or clears the cap, each with its own event', async () => {
    const { svc, tx } = build();
    await svc.disable(main, 'seat1');
    expect(tx.vendorUser.updateMany).toHaveBeenLastCalledWith({
      where: { id: 'seat1', vendorId: 'v1', isMain: false },
      data: { disabledAt: expect.any(Date) },
    });
    await svc.enable(main, 'seat1');
    expect(tx.vendorUser.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({ data: { disabledAt: null } }));
    await svc.setCap(main, 'seat1', { maxOpenSubmissions: 7 } as never);
    expect(tx.vendorUser.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({ data: { maxOpenSubmissions: 7 } }));
    await svc.setCap(main, 'seat1', { maxOpenSubmissions: null } as never);
    expect(tx.vendorSeatEvent.create.mock.calls.map((c) => (c[0] as { data: { kind: string } }).data.kind)).toEqual([
      'DISABLED',
      'ENABLED',
      'CAP_CHANGED',
      'CAP_CHANGED',
    ]);
  });

  it('answers 404 and writes no event for a seat of another vendor or the main login', async () => {
    const { svc, tx } = build();
    tx.vendorUser.updateMany.mockResolvedValue({ count: 0 });
    await expect(svc.disable(main, 'other-seat')).rejects.toThrow(SEAT_NOT_FOUND);
    expect(tx.vendorSeatEvent.create).not.toHaveBeenCalled();
    expect(tx.vendorUser.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'other-seat', vendorId: 'v1', isMain: false } }),
    );
  });
});

describe('changeSeat by a staff user', () => {
  it('logs the staff actor instead of a vendor login and reports the seat open count', async () => {
    const { tx } = build();
    tx.submission.count.mockResolvedValue(6);
    const out = await changeSeat(tx as never, { id: 'seat1', vendorId: 'v1' }, { staffActorId: 'staff1' }, 'DISABLED', {
      disabledAt: new Date(),
    });
    expect(tx.vendorSeatEvent.create).toHaveBeenCalledWith({
      data: { seatId: 'seat1', kind: 'DISABLED', staffActorId: 'staff1' },
    });
    expect(out.openSubmissions).toBe(6);
  });

  it('answers 404 for a seat outside the vendor', async () => {
    const { tx } = build();
    tx.vendorUser.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      changeSeat(tx as never, { id: 'x', vendorId: 'v1' }, { staffActorId: 's' }, 'ENABLED', {}),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
