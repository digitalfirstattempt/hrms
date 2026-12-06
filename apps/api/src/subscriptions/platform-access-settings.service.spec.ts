import { describe, expect, it, vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import { PLATFORM_AGENCY_ID } from '@fa/shared';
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

const OPERATOR = {
  id: 'u1',
  role: 'BOSS' as const,
  agencyId: PLATFORM_AGENCY_ID,
  platformAdmin: true,
};

function makeWritable(
  rows: ({ graceDays: number; restrictedDays: number } | null)[],
) {
  const findUnique = vi.fn();
  for (const row of rows) findUnique.mockResolvedValueOnce(row);
  const upsert = vi.fn().mockResolvedValue({});
  const prisma = {
    platformAccessSetting: { findUnique, upsert },
  } as unknown as PrismaService;
  return {
    service: new PlatformAccessSettingsService(prisma),
    findUnique,
    upsert,
  };
}

describe('PlatformAccessSettingsService roles', () => {
  it.each([
    ['an Owner of another agency', { ...OPERATOR, agencyId: 'a2' }],
    [
      'a platform Owner without the admin flag',
      { ...OPERATOR, platformAdmin: false },
    ],
    ['a platform Manager', { ...OPERATOR, role: 'MANAGER' as const }],
  ])('refuses %s on read and update with no query', async (_n, caller) => {
    const { service, findUnique, upsert } = makeWritable([]);
    for (const call of [
      () => service.read(caller),
      () => service.update(caller, { graceDays: 1, restrictedDays: 1 }),
    ]) {
      const failure = await call().catch((e) => e);
      expect(failure).toBeInstanceOf(ForbiddenException);
      expect(failure.message).toBe('Only the platform owner can do this.');
    }
    expect(findUnique).not.toHaveBeenCalled();
    expect(upsert).not.toHaveBeenCalled();
  });
});

describe('PlatformAccessSettingsService.read', () => {
  it('answers the defaults with custom false when no row exists', async () => {
    const { service, findUnique } = makeWritable([null]);
    expect(await service.read(OPERATOR)).toEqual({
      graceDays: 7,
      restrictedDays: 23,
      custom: false,
    });
    expect(findUnique).toHaveBeenCalledWith({
      where: { agencyId: PLATFORM_AGENCY_ID },
      select: { graceDays: true, restrictedDays: true },
    });
  });

  it('answers the stored values with custom true', async () => {
    const { service } = makeWritable([{ graceDays: 30, restrictedDays: 5 }]);
    expect(await service.read(OPERATOR)).toEqual({
      graceDays: 30,
      restrictedDays: 5,
      custom: true,
    });
  });

  it('does not use the lengths cache', async () => {
    const { service, findUnique } = makeWritable([
      { graceDays: 1, restrictedDays: 1 },
      { graceDays: 2, restrictedDays: 2 },
    ]);
    await service.lengths();
    expect((await service.read(OPERATOR)).graceDays).toBe(2);
    expect(findUnique).toHaveBeenCalledTimes(2);
  });
});

describe('PlatformAccessSettingsService.update', () => {
  it('upserts the platform row with the caller as updater and answers what is stored', async () => {
    const { service, upsert } = makeWritable([
      { graceDays: 14, restrictedDays: 10 },
    ]);
    const out = await service.update(OPERATOR, {
      graceDays: 14,
      restrictedDays: 10,
    });
    expect(upsert).toHaveBeenCalledWith({
      where: { agencyId: PLATFORM_AGENCY_ID },
      create: {
        agencyId: PLATFORM_AGENCY_ID,
        graceDays: 14,
        restrictedDays: 10,
        updatedById: 'u1',
      },
      update: { graceDays: 14, restrictedDays: 10, updatedById: 'u1' },
    });
    expect(out).toEqual({ graceDays: 14, restrictedDays: 10, custom: true });
  });

  it('writes zero grace days as 0, not the default', async () => {
    const { service, upsert } = makeWritable([
      { graceDays: 0, restrictedDays: 0 },
    ]);
    const out = await service.update(OPERATOR, {
      graceDays: 0,
      restrictedDays: 0,
    });
    expect(upsert.mock.calls[0][0].update.graceDays).toBe(0);
    expect(out).toEqual({ graceDays: 0, restrictedDays: 0, custom: true });
  });

  it('clears the cache so lengths() reads the new values', async () => {
    const { service, findUnique } = makeWritable([
      { graceDays: 3, restrictedDays: 3 },
      { graceDays: 9, restrictedDays: 9 },
      { graceDays: 9, restrictedDays: 9 },
    ]);
    expect(await service.lengths()).toEqual({
      graceDays: 3,
      restrictedDays: 3,
    });
    await service.update(OPERATOR, { graceDays: 9, restrictedDays: 9 });
    expect(await service.lengths()).toEqual({
      graceDays: 9,
      restrictedDays: 9,
    });
    expect(findUnique).toHaveBeenCalledTimes(3);
  });
});

describe('PlatformAccessSettingsService.lengths cache', () => {
  it('reuses the value inside 30 seconds', async () => {
    vi.useFakeTimers();
    try {
      const { service, findUnique } = make({ graceDays: 3, restrictedDays: 2 });
      await service.lengths();
      vi.advanceTimersByTime(29_000);
      await service.lengths();
      expect(findUnique).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('re-reads at exactly 30 seconds', async () => {
    vi.useFakeTimers();
    try {
      const { service, findUnique } = make({ graceDays: 3, restrictedDays: 2 });
      await service.lengths();
      vi.advanceTimersByTime(30_000);
      await service.lengths();
      expect(findUnique).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('caches the defaults too when there is no row', async () => {
    const { service, findUnique } = make(null);
    await service.lengths();
    await service.lengths();
    expect(findUnique).toHaveBeenCalledTimes(1);
  });
});
