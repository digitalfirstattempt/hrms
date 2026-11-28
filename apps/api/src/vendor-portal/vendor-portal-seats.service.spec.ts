import { NotFoundException } from '@nestjs/common';
import type { VendorSession } from '../auth/vendor-session.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  SEAT_NOT_FOUND,
  VendorPortalSeatsService,
} from './vendor-portal-seats.service.js';

vi.mock('../auth/password.js', () => ({
  hashPassword: vi.fn((p: string) => Promise.resolve(`hash:${p}`)),
}));

const vendor: VendorSession = {
  id: 'vendor-1',
  agencyId: '00000000-0000-4000-8000-000000000001',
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
