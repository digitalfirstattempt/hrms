import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import { PlatformAccessSettingsService } from './platform-access-settings.service.js';

function make(row: { graceDays: number; restrictedDays: number } | null) {
  const findUnique = vi.fn().mockResolvedValue(row);
  const prisma = {
    platformAccessSetting: { findUnique, upsert: vi.fn() },
  } as unknown as PrismaService;
  return { service: new PlatformAccessSettingsService(prisma), findUnique };
}

describe('PlatformAccessSettingsService.lengths (T-1591)', () => {
  it('falls back to the shipped defaults with no row', async () => {
    const { service } = make(null);
    expect(await service.lengths()).toEqual({
      graceDays: 7,
      restrictedDays: 23,
    });
  });

  it('reads the stored row and caches it on the real clock', async () => {
    const { service, findUnique } = make({ graceDays: 30, restrictedDays: 5 });
    expect(await service.lengths()).toEqual({
      graceDays: 30,
      restrictedDays: 5,
    });
    await service.lengths();
    expect(findUnique).toHaveBeenCalledTimes(1);
  });

  it('re-reads after the cache time passes', async () => {
    vi.useFakeTimers();
    try {
      const { service, findUnique } = make({ graceDays: 3, restrictedDays: 2 });
      await service.lengths();
      vi.advanceTimersByTime(31_000);
      await service.lengths();
      expect(findUnique).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
