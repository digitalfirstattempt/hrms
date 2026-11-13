import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';

const mocks = vi.hoisted(() => ({
  changeSeat: vi.fn(),
  listSeats: vi.fn(),
}));
vi.mock('../vendor-portal/vendor-portal-seats.service.js', () => mocks);
vi.mock('../auth/password.js', () => ({
  hashPassword: vi.fn().mockResolvedValue('hashed'),
}));

const { VendorSeatsService } = await import('./vendor-seats.service.js');

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const STAFF = {
  id: id(2),
  role: 'MANAGER' as const,
  agencyId: id(900),
  reportsToId: id(1),
} as never;
const VENDOR = id(10);
const SEAT = id(20);

describe('VendorSeatsService', () => {
  let vendor: { findFirst: ReturnType<typeof vi.fn> };
  let eventRepo: Record<string, ReturnType<typeof vi.fn>>;
  let service: InstanceType<typeof VendorSeatsService>;

  beforeEach(() => {
    mocks.changeSeat.mockReset().mockResolvedValue({ id: SEAT });
    mocks.listSeats.mockReset().mockResolvedValue({ items: [], total: 0 });
    vendor = { findFirst: vi.fn().mockResolvedValue({ id: VENDOR }) };
    eventRepo = {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    };
    const tx = { vendor };
    const prisma = {
      vendor,
      vendorSeatEvent: eventRepo,
      $transaction: vi.fn((arg: unknown) =>
        typeof arg === 'function'
          ? arg(tx)
          : Promise.all(arg as Promise<unknown>[]),
      ),
    };
    service = new VendorSeatsService(prisma as unknown as PrismaService);
  });

  it('lists seats of a vendor in scope', async () => {
    await service.list(STAFF, VENDOR, { page: 1, pageSize: 10 } as never);
    expect(mocks.listSeats).toHaveBeenCalled();
  });

  it('is a 404 outside scope', async () => {
    vendor.findFirst.mockResolvedValue(null);
    await expect(
      service.list(STAFF, VENDOR, {} as never),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.events(STAFF, VENDOR, {} as never),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.disable(STAFF, VENDOR, SEAT)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(mocks.changeSeat).not.toHaveBeenCalled();
  });

  describe('events', () => {
    const row = (over: Record<string, unknown> = {}) => ({
      id: id(30),
      seatId: SEAT,
      kind: 'DISABLED',
      createdAt: new Date('2026-11-01T00:00:00Z'),
      seat: { name: 'Deepa', email: 'seat@example.com' },
      actor: null,
      staffActor: { name: 'Deepa' },
      ...over,
    });

    it('names a staff actor and the seat by its name', async () => {
      eventRepo.findMany.mockResolvedValue([row()]);
      const page = await service.events(STAFF, VENDOR, {
        page: 1,
        pageSize: 10,
      } as never);
      expect(page.items[0]).toMatchObject({
        seatName: 'Deepa',
        actorKind: 'STAFF',
        actorName: 'Deepa',
      });
    });

    it('falls back to the seat email and the vendor login email', async () => {
      eventRepo.findMany.mockResolvedValue([
        row({
          seat: { name: null, email: 'seat@example.com' },
          staffActor: null,
          actor: { email: 'main@example.com' },
        }),
        row({ staffActor: null, actor: null }),
      ]);
      const page = await service.events(STAFF, VENDOR, {
        page: 1,
        pageSize: 10,
        seatId: SEAT,
      } as never);
      expect(page.items[0]).toMatchObject({
        seatName: 'seat@example.com',
        actorKind: 'VENDOR',
        actorName: 'main@example.com',
      });
      expect(page.items[1]?.actorName).toBe('');
      const arg = eventRepo.findMany.mock.calls[0]?.[0] as {
        where: { seatId: string };
      };
      expect(arg.where.seatId).toBe(SEAT);
    });
  });

  describe('changes', () => {
    it('resets a password with the hash and the staff actor', async () => {
      await service.resetPassword(STAFF, VENDOR, SEAT, {
        password: 'a-new-password',
      });
      const call = mocks.changeSeat.mock.calls[0] as unknown[];
      expect(call[1]).toEqual({ id: SEAT, vendorId: VENDOR });
      expect(call[2]).toEqual({ staffActorId: id(2) });
      expect(call[3]).toBe('PASSWORD_RESET');
      expect(call[4]).toEqual({ passwordHash: 'hashed' });
    });

    it('disables and enables', async () => {
      await service.disable(STAFF, VENDOR, SEAT);
      await service.enable(STAFF, VENDOR, SEAT);
      const kinds = mocks.changeSeat.mock.calls.map((c) => c[3]);
      expect(kinds).toEqual(['DISABLED', 'ENABLED']);
      const enableData = mocks.changeSeat.mock.calls[1]?.[4] as {
        disabledAt: null;
      };
      expect(enableData.disabledAt).toBeNull();
      // a write also needs the vendor not archived
      const where = vendor.findFirst.mock.calls[0]?.[0] as {
        where: { AND: unknown[] };
      };
      expect(where.where.AND).toContainEqual({ archivedAt: null });
    });
  });
});
