import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ROLES, type Role } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  assertCanCover,
  MAX_COVER_DAYS,
  RequirementCoversService,
} from './requirement-covers.service.js';

describe('assertCanCover (T-1731, Excel FLOW-052)', () => {
  it.each<Role>(['BOSS', 'MANAGER'])('lets %s through', (role) => {
    expect(() => assertCanCover({ role })).not.toThrow();
  });

  it.each(ROLES.filter((r) => r !== 'BOSS' && r !== 'MANAGER'))(
    'refuses %s with 403',
    (role) => {
      expect(() => assertCanCover({ role })).toThrow(ForbiddenException);
    },
  );
});

describe('RequirementCoversService create and cancel (T-1731 fix)', () => {
  const caller = (role: Role) => ({
    id: 'u1',
    role,
    reportsToId: null,
    agencyId: 'a1',
  });
  const dto = {
    fromUserId: 'f',
    toUserId: 't',
    startsOn: '2030-01-01',
    endsOn: '2030-01-02',
  };

  it.each<Role>(['TL', 'RECRUITER', 'ACCOUNTS'])(
    '%s is refused on create and cancel before any query runs',
    async (role) => {
      const findFirst = vi.fn();
      const svc = new RequirementCoversService({
        requirement: { findFirst },
      } as unknown as PrismaService);
      await expect(svc.create(caller(role), 'r1', dto)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(svc.cancel(caller(role), 'r1', 'c1')).rejects.toThrow(
        ForbiddenException,
      );
      expect(findFirst).not.toHaveBeenCalled();
    },
  );

  it.each<Role>(['BOSS', 'MANAGER'])(
    '%s passes the role check on cancel and reaches the requirement lookup',
    async (role) => {
      const findFirst = vi.fn().mockResolvedValue(null);
      const svc = new RequirementCoversService({
        requirement: { findFirst },
      } as unknown as PrismaService);
      await expect(svc.cancel(caller(role), 'r1', 'c1')).rejects.toThrow(
        NotFoundException,
      );
      expect(findFirst).toHaveBeenCalledTimes(1);
    },
  );

  it('a Manager create past the cap is refused with the cap in the message (D-1731)', async () => {
    const svc = new RequirementCoversService({
      requirement: { findFirst: vi.fn().mockResolvedValue({ id: 'r1' }) },
    } as unknown as PrismaService);
    await expect(
      svc.create(
        caller('MANAGER'),
        'r1',
        { ...dto, startsOn: '2030-01-01', endsOn: '2030-12-31' },
        new Date('2029-12-01T00:00:00Z'),
      ),
    ).rejects.toThrow(`at most ${MAX_COVER_DAYS} days`);
  });
});
