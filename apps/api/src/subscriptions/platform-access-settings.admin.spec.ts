import { ForbiddenException } from '@nestjs/common';
import { PLATFORM_AGENCY_ID } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { PlatformAccessSettingsService } from './platform-access-settings.service.js';

const OPERATOR = {
  id: 'op-1',
  role: 'BOSS' as const,
  agencyId: PLATFORM_AGENCY_ID,
  platformAdmin: true,
};
const NOT_OPERATOR = { ...OPERATOR, platformAdmin: false };

function setup(row: { graceDays: number; restrictedDays: number } | null) {
  const db = {
    platformAccessSetting: {
      findUnique: vi.fn().mockResolvedValue(row),
      upsert: vi.fn().mockResolvedValue({}),
    },
  };
  return {
    db,
    service: new PlatformAccessSettingsService(db as unknown as PrismaService),
  };
}

describe('PlatformAccessSettingsService read and update', () => {
  it('is 403 for anyone but a platform admin, before any query', async () => {
    const { db, service } = setup(null);
    await expect(service.read(NOT_OPERATOR)).rejects.toThrow(
      ForbiddenException,
    );
    await expect(
      service.update(NOT_OPERATOR, {
        graceDays: 1,
        restrictedDays: 1,
      } as never),
    ).rejects.toThrow(ForbiddenException);
    expect(db.platformAccessSetting.findUnique).not.toHaveBeenCalled();
    expect(db.platformAccessSetting.upsert).not.toHaveBeenCalled();
  });

  it('reads the shipped defaults as not custom when nothing is stored', async () => {
    const { service } = setup(null);
    await expect(service.read(OPERATOR)).resolves.toEqual({
      graceDays: 7,
      restrictedDays: 23,
      custom: false,
    });
  });

  it('reads a stored row as custom', async () => {
    const { service } = setup({ graceDays: 14, restrictedDays: 10 });
    await expect(service.read(OPERATOR)).resolves.toEqual({
      graceDays: 14,
      restrictedDays: 10,
      custom: true,
    });
  });

  it('writes the one platform row with the caller as updater, and the next read sees it at once', async () => {
    const { db, service } = setup({ graceDays: 14, restrictedDays: 10 });
    await service.lengths();
    db.platformAccessSetting.findUnique.mockResolvedValue({
      graceDays: 3,
      restrictedDays: 4,
    });
    const out = await service.update(OPERATOR, {
      graceDays: 3,
      restrictedDays: 4,
    } as never);
    expect(db.platformAccessSetting.upsert).toHaveBeenCalledWith({
      where: { agencyId: PLATFORM_AGENCY_ID },
      create: {
        agencyId: PLATFORM_AGENCY_ID,
        graceDays: 3,
        restrictedDays: 4,
        updatedById: 'op-1',
      },
      update: { graceDays: 3, restrictedDays: 4, updatedById: 'op-1' },
    });
    expect(out).toMatchObject({
      graceDays: 3,
      restrictedDays: 4,
      custom: true,
    });
    // the cache was cleared by the update: the next lengths() reads the new row, not the 30 s old one
    await expect(service.lengths()).resolves.toEqual({
      graceDays: 3,
      restrictedDays: 4,
    });
  });
});
