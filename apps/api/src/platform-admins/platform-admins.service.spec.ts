import { ConflictException, ForbiddenException } from '@nestjs/common';
import { PLATFORM_AGENCY_ID } from '@fa/shared';
import { PlatformAdminsService } from './platform-admins.service.js';

const caller = {
  id: 'c1',
  role: 'BOSS' as const,
  agencyId: PLATFORM_AGENCY_ID,
  platformAdmin: true,
};

/** A prisma stand-in: `adminRows` is what the locked `platformAdmin = true` read returns. */
function serviceWith(adminRows: number, target: Record<string, unknown>) {
  const update = vi.fn();
  const create = vi.fn();
  const tx = {
    $queryRaw: vi
      .fn()
      .mockResolvedValue(
        Array.from({ length: adminRows }, (_, i) => ({ id: `a${i}` })),
      ),
    user: { findFirst: vi.fn().mockResolvedValue(target), update },
    platformAdminChange: { create },
  };
  const prisma = { $transaction: (fn: (t: typeof tx) => unknown) => fn(tx) };
  return {
    service: new PlatformAdminsService(prisma as never),
    update,
    create,
  };
}

const admin = {
  id: 'c1',
  name: 'Deepa',
  email: 'd@example.test',
  role: 'BOSS',
  archivedAt: null,
  platformAdmin: true,
};

describe('PlatformAdminsService', () => {
  it('refuses removing the last platform admin and writes nothing', async () => {
    const { service, update, create } = serviceWith(1, admin);
    await expect(
      service.set(caller, 'c1', { platformAdmin: false }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(update).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('removes an admin while another remains and logs it', async () => {
    const { service, update, create } = serviceWith(2, admin);
    await service.set(caller, 'c1', { platformAdmin: false, note: 'left' });
    expect(update).toHaveBeenCalledWith({
      where: { id: 'c1' },
      data: { platformAdmin: false },
    });
    expect(create).toHaveBeenCalledWith({
      data: { userId: 'c1', actorId: 'c1', granted: false, note: 'left' },
    });
  });

  it('refuses a caller who is not a platform admin before any query', async () => {
    const { service } = serviceWith(2, admin);
    await expect(
      service.set({ ...caller, platformAdmin: false }, 'c1', {
        platformAdmin: false,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
