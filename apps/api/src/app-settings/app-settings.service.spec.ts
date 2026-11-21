import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { AppSettingKey, SettingDefinition } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AppSettingsService } from './app-settings.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const OWNER = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  role: 'BOSS',
} as const;
const MANAGER = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: 'a1b2c3d4-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  role: 'MANAGER',
} as const;

const DEFINITIONS: Record<string, SettingDefinition> = {
  'test.flag': {
    type: 'boolean',
    default: false,
    label: 'Flag',
    description: 'A flag.',
  },
  'test.days': {
    type: 'integer',
    default: 7,
    min: 1,
    max: 30,
    label: 'Days',
    description: 'Days.',
  },
  'test.mode': {
    type: 'choice',
    default: 'own',
    options: [
      { value: 'own', label: 'Own' },
      { value: 'team', label: 'Team' },
    ],
    label: 'Mode',
    description: 'A mode.',
  },
};

const WHEN = new Date('2026-10-17T06:00:00Z');
const row = (key: string, value: unknown) => ({
  key,
  value,
  updatedAt: WHEN,
  updatedBy: { id: OWNER.id, name: 'Deepa' },
});

/** A prisma whose transaction runs its callback on the same mocks, with `current` as the stored row. */
function setup(current: ReturnType<typeof row> | null = null) {
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    appSetting: {
      findUnique: vi.fn().mockResolvedValue(current),
      upsert: vi
        .fn()
        .mockImplementation(
          ({ create }: { create: { key: string; value: unknown } }) =>
            Promise.resolve(row(create.key, create.value)),
        ),
    },
    appSettingChange: { create: vi.fn().mockResolvedValue({}) },
  };
  const prisma = {
    appSetting: {
      findUnique: vi.fn().mockResolvedValue(current),
      findMany: vi.fn(),
    },
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const service = new AppSettingsService(
    prisma as unknown as PrismaService,
    DEFINITIONS,
  );
  return { service, prisma, tx };
}

// The registry has no keys of its own yet, so the keys here are the spec's.
const KEY = 'test.flag' as AppSettingKey;

describe('AppSettingsService.get', () => {
  it('answers the registry default when the key was never set', async () => {
    const { service } = setup(null);
    await expect(
      service.get('test.days' as AppSettingKey, AGENCY),
    ).resolves.toBe(7);
  });

  it('answers the stored value', async () => {
    const { service, prisma } = setup(row('test.flag', true));
    await expect(service.get(KEY, AGENCY)).resolves.toBe(true);
    expect(prisma.appSetting.findUnique).toHaveBeenCalledWith({
      where: { agencyId_key: { agencyId: AGENCY, key: 'test.flag' } },
      select: { value: true },
    });
  });

  it('answers the default when the stored value no longer fits its definition', async () => {
    const { service } = setup(row('test.mode', 'everyone'));
    await expect(
      service.get('test.mode' as AppSettingKey, AGENCY),
    ).resolves.toBe('own');
  });

  it('is a 404 for a key the registry does not have, without reading the database', async () => {
    const { service, prisma } = setup();
    await expect(
      service.get('nope.nothing' as AppSettingKey, AGENCY),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.get('constructor' as AppSettingKey, AGENCY),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.appSetting.findUnique).not.toHaveBeenCalled();
  });
});

describe('AppSettingsService.getAll', () => {
  it('lists every registered key in registry order, defaults for the unset ones', async () => {
    const { service, prisma } = setup();
    prisma.appSetting.findMany.mockResolvedValue([row('test.days', 14)]);
    await expect(service.getAll(OWNER)).resolves.toEqual([
      { key: 'test.flag', value: false, updatedAt: null, updatedBy: null },
      {
        key: 'test.days',
        value: 14,
        updatedAt: '2026-10-17T06:00:00.000Z',
        updatedBy: { id: OWNER.id, name: 'Deepa' },
      },
      { key: 'test.mode', value: 'own', updatedAt: null, updatedBy: null },
    ]);
    expect(prisma.appSetting.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          agencyId: AGENCY,
          key: { in: ['test.flag', 'test.days', 'test.mode'] },
        },
      }),
    );
  });

  it('shows the default, as never set, for a stored value that no longer fits', async () => {
    const { service, prisma } = setup();
    prisma.appSetting.findMany.mockResolvedValue([row('test.days', 99)]);
    const all = await service.getAll(OWNER);
    expect(all.find((s) => s.key === 'test.days')).toEqual({
      key: 'test.days',
      value: 7,
      updatedAt: null,
      updatedBy: null,
    });
  });
});

describe('AppSettingsService.set', () => {
  it('refuses anyone but the Owner and writes nothing', async () => {
    const { service, prisma } = setup();
    await expect(
      service.set(MANAGER, 'test.flag', true),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('lets a Manager change a line-up key (T-2309)', async () => {
    const { service } = setup(row('interviews.lineupKeepHistory', true));
    DEFINITIONS['interviews.lineupKeepHistory'] = {
      type: 'boolean',
      default: true,
      label: 'Keep',
      description: 'Keep.',
    };
    await expect(
      service.set(MANAGER, 'interviews.lineupKeepHistory', false),
    ).resolves.toBeDefined();
    delete DEFINITIONS['interviews.lineupKeepHistory'];
  });

  it('refuses a Manager on any other key with 403, even an unknown one', async () => {
    const { service, prisma } = setup();
    await expect(
      service.set(MANAGER, 'nope.nothing', true),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('is a 404 for an unknown key and writes nothing', async () => {
    const { service, prisma } = setup();
    await expect(
      service.set(OWNER, 'nope.nothing', true),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.set(OWNER, '__proto__', true)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([
    ['test.flag', 'yes', 'Choose on or off.'],
    ['test.days', 0, 'Enter a whole number from 1 to 30.'],
    ['test.days', 31, 'Enter a whole number from 1 to 30.'],
    ['test.days', 2.5, 'Enter a whole number from 1 to 30.'],
    ['test.mode', 'everyone', 'Choose one of: Own, Team.'],
    ['test.flag', { on: true }, 'Choose on or off.'],
    ['test.flag', null, 'Choose on or off.'],
  ])('is a 400 for %s = %j and writes nothing', async (key, value, message) => {
    const { service, prisma } = setup();
    await expect(service.set(OWNER, key, value)).rejects.toThrow(
      new BadRequestException(message),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('writes the setting and one change row in one transaction, from the default', async () => {
    const { service, prisma, tx } = setup(null);
    const result = await service.set(OWNER, 'test.days', 14);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(tx.appSetting.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { agencyId_key: { agencyId: AGENCY, key: 'test.days' } },
        create: {
          agencyId: AGENCY,
          key: 'test.days',
          value: 14,
          updatedById: OWNER.id,
        },
        update: { value: 14, updatedById: OWNER.id },
      }),
    );
    expect(tx.appSettingChange.create).toHaveBeenCalledTimes(1);
    expect(tx.appSettingChange.create).toHaveBeenCalledWith({
      data: {
        settingKey: 'test.days',
        fromValue: 7,
        toValue: 14,
        agencyId: OWNER.agencyId,
        changedById: OWNER.id,
      },
    });
    expect(result).toEqual({
      key: 'test.days',
      value: 14,
      updatedAt: '2026-10-17T06:00:00.000Z',
      updatedBy: { id: OWNER.id, name: 'Deepa' },
    });
  });

  it('logs the stored value as from when the key was set before', async () => {
    const { service, tx } = setup(row('test.mode', 'team'));
    await service.set(OWNER, 'test.mode', 'own');
    expect(tx.appSettingChange.create).toHaveBeenCalledWith({
      data: {
        settingKey: 'test.mode',
        fromValue: 'team',
        toValue: 'own',
        agencyId: OWNER.agencyId,
        changedById: OWNER.id,
      },
    });
  });

  it('writes nothing when the value is already the one in force, stored or default', async () => {
    const stored = setup(row('test.flag', true));
    const same = await stored.service.set(OWNER, 'test.flag', true);
    expect(same.value).toBe(true);
    expect(stored.tx.appSetting.upsert).not.toHaveBeenCalled();
    expect(stored.tx.appSettingChange.create).not.toHaveBeenCalled();

    const unset = setup(null);
    await expect(unset.service.set(OWNER, 'test.flag', false)).resolves.toEqual(
      {
        key: 'test.flag',
        value: false,
        updatedAt: null,
        updatedBy: null,
      },
    );
    expect(unset.tx.appSetting.upsert).not.toHaveBeenCalled();
    expect(unset.tx.appSettingChange.create).not.toHaveBeenCalled();
  });
});
