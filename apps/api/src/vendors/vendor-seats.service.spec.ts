import { NotFoundException } from '@nestjs/common';
import { vendorScope } from '../common/data-scope.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ListVendorSeatEventsQuery } from './dto/list-vendor-seat-events.query.js';
import type { ListVendorSeatsQuery } from '../vendor-portal/dto/list-vendor-seats.query.js';
import { VendorSeatsService } from './vendor-seats.service.js';

const seats = vi.hoisted(() => ({
  listSeats: vi.fn(),
  changeSeat: vi.fn(),
  hashPassword: vi.fn(),
}));
vi.mock('../vendor-portal/vendor-portal-seats.service.js', () => ({
  listSeats: seats.listSeats,
  changeSeat: seats.changeSeat,
}));
vi.mock('../auth/password.js', () => ({ hashPassword: seats.hashPassword }));

const AGENCY = '00000000-0000-4000-8000-000000000001';
const manager = {
  agencyId: AGENCY,
  id: 'mgr-1',
  role: 'MANAGER' as const,
} as unknown as SessionUser;
const boss = {
  agencyId: AGENCY,
  id: 'boss-1',
  role: 'BOSS' as const,
} as unknown as SessionUser;

const NOT_FOUND = 'This vendor was not found.';

// T-1140, F-153, D-430 to D-432: staff view of a vendor's recruiter seats.
describe('VendorSeatsService', () => {
  const vendor = { findFirst: vi.fn() };
  const vendorSeatEvent = { findMany: vi.fn(), count: vi.fn() };
  const tx = { vendor, vendorSeatEvent };
  const prisma = {
    ...tx,
    $transaction: vi.fn((arg: unknown[] | ((t: typeof tx) => unknown)) =>
      typeof arg === 'function' ? arg(tx) : Promise.all(arg),
    ),
  };
  let service: VendorSeatsService;

  beforeEach(() => {
    vi.clearAllMocks();
    vendor.findFirst.mockResolvedValue({ id: 'v-1' });
    seats.hashPassword.mockResolvedValue('hash-x');
    seats.changeSeat.mockResolvedValue({ id: 'seat-1' });
    service = new VendorSeatsService(prisma as unknown as PrismaService);
  });

  describe('list', () => {
    it('returns the seats of a vendor in scope, read through the portal helper', async () => {
      const page = { items: [], total: 0, page: 1, pageSize: 20 };
      seats.listSeats.mockResolvedValue(page);
      const query = { page: 1, pageSize: 20 } as ListVendorSeatsQuery;
      expect(await service.list(manager, 'v-1', query)).toBe(page);
      expect(seats.listSeats).toHaveBeenCalledWith(prisma, 'v-1', query);
    });

    it('reads an archived vendor (no archivedAt term), in the caller scope', async () => {
      seats.listSeats.mockResolvedValue({});
      await service.list(manager, 'v-1', {} as ListVendorSeatsQuery);
      expect(vendor.findFirst).toHaveBeenCalledWith({
        where: { AND: [{ id: 'v-1' }, vendorScope(manager)] },
        select: { id: true },
      });
    });

    it('a vendor outside the caller scope is 404 and no seat is read', async () => {
      vendor.findFirst.mockResolvedValue(null);
      await expect(
        service.list(manager, 'v-9', {} as ListVendorSeatsQuery),
      ).rejects.toThrow(new NotFoundException(NOT_FOUND));
      expect(seats.listSeats).not.toHaveBeenCalled();
    });
  });

  describe('events', () => {
    const query = (extra: Partial<ListVendorSeatEventsQuery> = {}) =>
      ({ page: 1, pageSize: 20, ...extra }) as ListVendorSeatEventsQuery;

    it('a vendor outside the caller scope is 404 and no event is read', async () => {
      vendor.findFirst.mockResolvedValue(null);
      await expect(service.events(manager, 'v-9', query())).rejects.toThrow(
        new NotFoundException(NOT_FOUND),
      );
      expect(vendorSeatEvent.findMany).not.toHaveBeenCalled();
      expect(vendorSeatEvent.count).not.toHaveBeenCalled();
    });

    it('limits events to the non-main logins of this vendor, newest first, with one where for page and count', async () => {
      vendorSeatEvent.findMany.mockResolvedValue([]);
      vendorSeatEvent.count.mockResolvedValue(0);
      await service.events(manager, 'v-1', query({ page: 3, pageSize: 10 }));
      const args = vendorSeatEvent.findMany.mock.calls[0][0];
      expect(args.where).toEqual({ seat: { vendorId: 'v-1', isMain: false } });
      expect(args.where).not.toHaveProperty('seatId');
      expect(args.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'asc' }]);
      expect(args.skip).toBe(20);
      expect(args.take).toBe(10);
      expect(vendorSeatEvent.count).toHaveBeenCalledWith({ where: args.where });
    });

    it('narrows to one seat when a seat id is given', async () => {
      vendorSeatEvent.findMany.mockResolvedValue([]);
      vendorSeatEvent.count.mockResolvedValue(0);
      await service.events(manager, 'v-1', query({ seatId: 'seat-9' }));
      expect(vendorSeatEvent.findMany.mock.calls[0][0].where).toEqual({
        seat: { vendorId: 'v-1', isMain: false },
        seatId: 'seat-9',
      });
    });

    it('names the seat by name then email, and the actor as staff, vendor login or empty', async () => {
      const at = new Date('2026-12-06T06:30:00.000Z');
      vendorSeatEvent.findMany.mockResolvedValue([
        {
          id: 'e-1',
          seatId: 's-1',
          kind: 'DISABLED',
          createdAt: at,
          seat: { name: null, email: 'x@v.example' },
          actor: null,
          staffActor: { name: 'Deepa' },
        },
        {
          id: 'e-2',
          seatId: 's-2',
          kind: 'ENABLED',
          createdAt: at,
          seat: { name: 'Front desk', email: 'y@v.example' },
          actor: { email: 'main@v.example' },
          staffActor: null,
        },
        {
          id: 'e-3',
          seatId: 's-3',
          kind: 'PASSWORD_RESET',
          createdAt: at,
          seat: { name: 'Ops', email: 'z@v.example' },
          actor: null,
          staffActor: null,
        },
      ]);
      vendorSeatEvent.count.mockResolvedValue(3);
      const res = await service.events(manager, 'v-1', query());
      expect(res.items).toEqual([
        {
          id: 'e-1',
          seatId: 's-1',
          seatName: 'x@v.example',
          kind: 'DISABLED',
          actorKind: 'STAFF',
          actorName: 'Deepa',
          createdAt: '2026-12-06T06:30:00.000Z',
        },
        {
          id: 'e-2',
          seatId: 's-2',
          seatName: 'Front desk',
          kind: 'ENABLED',
          actorKind: 'VENDOR',
          actorName: 'main@v.example',
          createdAt: '2026-12-06T06:30:00.000Z',
        },
        {
          id: 'e-3',
          seatId: 's-3',
          seatName: 'Ops',
          kind: 'PASSWORD_RESET',
          actorKind: 'VENDOR',
          actorName: '',
          createdAt: '2026-12-06T06:30:00.000Z',
        },
      ]);
      expect(res).toMatchObject({ total: 3, page: 1, pageSize: 20 });
    });

    it('a page past the end is empty and keeps the real total', async () => {
      vendorSeatEvent.findMany.mockResolvedValue([]);
      vendorSeatEvent.count.mockResolvedValue(3);
      const res = await service.events(boss, 'v-1', query({ page: 50 }));
      expect(res).toEqual({ items: [], total: 3, page: 50, pageSize: 20 });
    });
  });

  describe('writes', () => {
    it('disable runs changeSeat in a transaction with the staff actor and a disabledAt time', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-06T06:30:00.000Z'));
      try {
        const res = await service.disable(manager, 'v-1', 'seat-1');
        expect(res).toEqual({ id: 'seat-1' });
        expect(seats.changeSeat).toHaveBeenCalledWith(
          tx,
          { id: 'seat-1', vendorId: 'v-1' },
          { staffActorId: manager.id },
          'DISABLED',
          { disabledAt: new Date('2026-12-06T06:30:00.000Z') },
        );
      } finally {
        vi.useRealTimers();
      }
    });

    it('enable clears disabledAt', async () => {
      await service.enable(manager, 'v-1', 'seat-1');
      expect(seats.changeSeat).toHaveBeenCalledWith(
        tx,
        { id: 'seat-1', vendorId: 'v-1' },
        { staffActorId: manager.id },
        'ENABLED',
        { disabledAt: null },
      );
    });

    it('resetPassword stores the hash and never the plain password', async () => {
      await service.resetPassword(manager, 'v-1', 'seat-1', {
        password: 'plain-secret-1',
      });
      expect(seats.hashPassword).toHaveBeenCalledWith('plain-secret-1');
      expect(seats.changeSeat).toHaveBeenCalledWith(
        tx,
        { id: 'seat-1', vendorId: 'v-1' },
        { staffActorId: manager.id },
        'PASSWORD_RESET',
        { passwordHash: 'hash-x' },
      );
      expect(JSON.stringify(seats.changeSeat.mock.calls[0])).not.toContain(
        'plain-secret-1',
      );
    });

    it.each([
      ['disable', () => service.disable(manager, 'v-9', 'seat-1')],
      ['enable', () => service.enable(manager, 'v-9', 'seat-1')],
      [
        'resetPassword',
        () =>
          service.resetPassword(manager, 'v-9', 'seat-1', {
            password: 'x'.repeat(10),
          }),
      ],
    ])(
      '%s on an out-of-scope or archived vendor is 404 and changes no seat',
      async (_name, run) => {
        vendor.findFirst.mockResolvedValue(null);
        await expect(run()).rejects.toThrow(new NotFoundException(NOT_FOUND));
        expect(vendor.findFirst).toHaveBeenCalledWith({
          where: {
            AND: [{ id: 'v-9' }, vendorScope(manager), { archivedAt: null }],
          },
          select: { id: true },
        });
        expect(seats.changeSeat).not.toHaveBeenCalled();
      },
    );

    it('resetPassword on an out-of-scope vendor never calls the hasher', async () => {
      vendor.findFirst.mockResolvedValue(null);
      await expect(
        service.resetPassword(manager, 'v-9', 'seat-1', {
          password: 'x'.repeat(10),
        }),
      ).rejects.toThrow(new NotFoundException(NOT_FOUND));
      expect(seats.hashPassword).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('the scope check runs inside the transaction before the seat is changed', async () => {
      await service.enable(boss, 'v-1', 'seat-1');
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(vendor.findFirst.mock.invocationCallOrder[0]).toBeLessThan(
        seats.changeSeat.mock.invocationCallOrder[0],
      );
      expect(vendor.findFirst.mock.calls[0][0].where).toEqual({
        AND: [{ id: 'v-1' }, { agencyId: AGENCY }, { archivedAt: null }],
      });
    });

    it('a seat the vendor does not own surfaces the 404 from changeSeat unchanged', async () => {
      seats.changeSeat.mockRejectedValue(
        new NotFoundException('This seat was not found.'),
      );
      await expect(
        service.disable(manager, 'v-1', 'seat-of-another-vendor'),
      ).rejects.toThrow('This seat was not found.');
    });
  });
});
