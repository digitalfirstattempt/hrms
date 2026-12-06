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

// ---- Added: lineup, changes history, prefix pair, per-key stored rows ----

const LINEUP_KEY = 'interviews.lineupKeepHistory';
const PREFIX = 'invoices.numberPrefix';
const STAFF_PREFIX = 'invoices.staffingNumberPrefix';

const EXTRA_DEFINITIONS: Record<string, SettingDefinition> = {
  ...DEFINITIONS,
  [LINEUP_KEY]: {
    type: 'boolean',
    default: true,
    label: 'Keep',
    description: 'Keep.',
  },
  [PREFIX]: {
    type: 'text',
    default: 'INV',
    maxLength: 10,
    multiline: false,
    label: 'Prefix',
    description: 'Prefix.',
  },
  [STAFF_PREFIX]: {
    type: 'text',
    default: 'STF',
    maxLength: 10,
    multiline: false,
    label: 'Staffing prefix',
    description: 'Staffing prefix.',
  },
};

/** Like `setup`, but a stored row is looked up by key, so two keys can hold different values. */
function setupByKey(stored: Record<string, unknown> = {}) {
  const lookup = ({
    where,
  }: {
    where: { agencyId_key: { key: string } };
  }): Promise<ReturnType<typeof row> | null> => {
    const key = where.agencyId_key.key;
    return Promise.resolve(key in stored ? row(key, stored[key]) : null);
  };
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    appSetting: {
      findUnique: vi.fn(lookup),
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
    appSetting: { findUnique: vi.fn(lookup), findMany: vi.fn() },
    appSettingChange: { findMany: vi.fn(), count: vi.fn() },
    $transaction: vi.fn(
      (arg: ((t: typeof tx) => unknown) | Promise<unknown>[]) =>
        typeof arg === 'function' ? arg(tx) : Promise.all(arg),
    ),
  };
  const service = new AppSettingsService(
    prisma as unknown as PrismaService,
    EXTRA_DEFINITIONS,
  );
  return { service, prisma, tx };
}

describe('AppSettingsService.getLineup', () => {
  it('returns only the Manager-editable keys, scoped to the agency', async () => {
    const { service, prisma } = setupByKey();
    prisma.appSetting.findMany.mockResolvedValue([]);
    await expect(service.getLineup(MANAGER)).resolves.toEqual([
      { key: LINEUP_KEY, value: true, updatedAt: null, updatedBy: null },
    ]);
    expect(prisma.appSetting.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { agencyId: AGENCY, key: { in: [LINEUP_KEY] } },
      }),
    );
  });

  it('shows the stored value with who set it', async () => {
    const { service, prisma } = setupByKey();
    prisma.appSetting.findMany.mockResolvedValue([row(LINEUP_KEY, false)]);
    const [item] = await service.getLineup(MANAGER);
    expect(item).toEqual({
      key: LINEUP_KEY,
      value: false,
      updatedAt: '2026-10-17T06:00:00.000Z',
      updatedBy: { id: OWNER.id, name: 'Deepa' },
    });
  });
});

describe('AppSettingsService.changes', () => {
  const query = { page: 2, pageSize: 10 };

  it('lists one setting history newest first for the Owner', async () => {
    const { service, prisma } = setupByKey();
    const at = new Date('2026-11-01T05:00:00Z');
    prisma.appSettingChange.findMany.mockResolvedValue([
      {
        id: 'c1',
        fromValue: 7,
        toValue: { on: true },
        createdAt: at,
        changedBy: { id: OWNER.id, name: 'Deepa' },
      },
      {
        id: 'c2',
        fromValue: null,
        toValue: 'team',
        createdAt: at,
        changedBy: { id: OWNER.id, name: 'Deepa' },
      },
    ]);
    prisma.appSettingChange.count.mockResolvedValue(12);
    const out = await service.changes(OWNER, 'test.days', query);
    expect(prisma.appSettingChange.findMany).toHaveBeenCalledWith({
      where: { agencyId: AGENCY, settingKey: 'test.days' },
      select: {
        id: true,
        fromValue: true,
        toValue: true,
        createdAt: true,
        changedBy: { select: { id: true, name: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: 10,
      take: 10,
    });
    expect(prisma.appSettingChange.count).toHaveBeenCalledWith({
      where: { agencyId: AGENCY, settingKey: 'test.days' },
    });
    expect(out.total).toBe(12);
    expect(out).toMatchObject({ page: 2, pageSize: 10 });
    // Objects and null are shown as JSON text; scalars pass through.
    expect(out.items[0]).toEqual({
      id: 'c1',
      fromValue: 7,
      toValue: '{"on":true}',
      changedBy: { id: OWNER.id, name: 'Deepa' },
      createdAt: at.toISOString(),
    });
    expect(out.items[1]?.fromValue).toBe('null');
    expect(out.items[1]?.toValue).toBe('team');
  });

  it('passes booleans through unchanged and returns an empty page', async () => {
    const { service, prisma } = setupByKey();
    prisma.appSettingChange.findMany.mockResolvedValueOnce([
      {
        id: 'c1',
        fromValue: false,
        toValue: true,
        createdAt: new Date('2026-11-01T05:00:00Z'),
        changedBy: { id: OWNER.id, name: 'Deepa' },
      },
    ]);
    prisma.appSettingChange.count.mockResolvedValue(1);
    const one = await service.changes(OWNER, 'test.flag', {
      page: 1,
      pageSize: 10,
    });
    expect(one.items[0]).toMatchObject({ fromValue: false, toValue: true });
    prisma.appSettingChange.findMany.mockResolvedValue([]);
    prisma.appSettingChange.count.mockResolvedValue(0);
    const none = await service.changes(OWNER, 'test.flag', {
      page: 1,
      pageSize: 10,
    });
    expect(none).toEqual({ items: [], total: 0, page: 1, pageSize: 10 });
  });

  it('refuses a Manager with 403 before any read', async () => {
    const { service, prisma } = setupByKey();
    await expect(service.changes(MANAGER, 'test.days', query)).rejects.toThrow(
      new ForbiddenException('You do not have permission to do this.'),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.appSettingChange.findMany).not.toHaveBeenCalled();
  });

  it('is a 404 for an unknown key (Owner), but a Manager gets 403 first', async () => {
    const { service, prisma } = setupByKey();
    await expect(service.changes(OWNER, 'nope.nothing', query)).rejects.toThrow(
      new NotFoundException('This setting does not exist.'),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
    await expect(
      service.changes(MANAGER, 'nope.nothing', query),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('AppSettingsService.set (more)', () => {
  it('accepts the exact bounds of an integer setting', async () => {
    const { service, tx } = setupByKey();
    await service.set(OWNER, 'test.days', 1);
    await service.set(OWNER, 'test.days', 30);
    const values = tx.appSetting.upsert.mock.calls.map(
      (c) => (c[0] as { update: { value: number } }).update.value,
    );
    expect(values).toEqual([1, 30]);
  });

  it('checks the value after the permission check', async () => {
    const { service, prisma } = setupByKey();
    await expect(service.set(MANAGER, LINEUP_KEY, 'yes')).rejects.toThrow(
      new BadRequestException('Choose on or off.'),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('the two invoice prefixes may not match, stored or default', async () => {
    const stored = setupByKey({ [STAFF_PREFIX]: 'XY' });
    await expect(stored.service.set(OWNER, PREFIX, 'XY')).rejects.toThrow(
      new BadRequestException(
        'The placement and staffing invoice prefixes must be different.',
      ),
    );
    expect(stored.tx.appSetting.upsert).not.toHaveBeenCalled();
    expect(stored.tx.appSettingChange.create).not.toHaveBeenCalled();

    // The other prefix is unset, so its default (STF) is the value in force.
    const unset = setupByKey();
    await expect(
      unset.service.set(OWNER, PREFIX, 'STF'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(unset.tx.appSetting.upsert).not.toHaveBeenCalled();

    // A different value succeeds, and the check works the other way round.
    const ok = setupByKey({ [STAFF_PREFIX]: 'XY' });
    await ok.service.set(OWNER, PREFIX, 'AB');
    expect(ok.tx.appSetting.upsert).toHaveBeenCalledOnce();
    const reverse = setupByKey({ [PREFIX]: 'AB' });
    await expect(
      reverse.service.set(OWNER, STAFF_PREFIX, 'AB'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('locks both prefix keys in sorted order and a plain key once', async () => {
    const pair = setupByKey();
    await pair.service.set(OWNER, STAFF_PREFIX, 'ZZ');
    const locks = pair.tx.$executeRaw.mock.calls.map((c) => c[1] as string);
    expect(locks).toEqual([
      `app_settings:${AGENCY}:${PREFIX}`,
      `app_settings:${AGENCY}:${STAFF_PREFIX}`,
    ]);
    const plain = setupByKey();
    await plain.service.set(OWNER, 'test.days', 9);
    expect(plain.tx.$executeRaw).toHaveBeenCalledOnce();
    expect(plain.tx.$executeRaw.mock.calls[0]?.[1]).toBe(
      `app_settings:${AGENCY}:test.days`,
    );
  });

  it('treats a stored value that no longer fits as the default in the change log', async () => {
    const { service, tx } = setupByKey({ 'test.days': 99 });
    await service.set(OWNER, 'test.days', 14);
    expect(tx.appSettingChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ fromValue: 7, toValue: 14 }),
    });
    const same = setupByKey({ 'test.days': 99 });
    await same.service.set(OWNER, 'test.days', 7);
    expect(same.tx.appSetting.upsert).not.toHaveBeenCalled();
    expect(same.tx.appSettingChange.create).not.toHaveBeenCalled();
  });
});

describe('AppSettingsService.get (more)', () => {
  it('warns once with the key for a stored value that no longer fits', async () => {
    const { service } = setupByKey({ 'test.mode': 'everyone' });
    const warn = vi
      .spyOn(
        (service as unknown as { log: { warn: (m: string) => void } }).log,
        'warn',
      )
      .mockImplementation(() => undefined);
    await expect(
      service.get('test.mode' as AppSettingKey, AGENCY),
    ).resolves.toBe('own');
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0][0]).toContain('test.mode');
  });

  it('does not warn for an unset key', async () => {
    const { service } = setupByKey();
    const warn = vi
      .spyOn(
        (service as unknown as { log: { warn: (m: string) => void } }).log,
        'warn',
      )
      .mockImplementation(() => undefined);
    await service.get('test.mode' as AppSettingKey, AGENCY);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('AppSettingsService (edges)', () => {
  it('changes shows an array and an object value as JSON text', async () => {
    const { service, prisma } = setupByKey();
    prisma.appSettingChange.findMany.mockResolvedValue([
      {
        id: 'c1',
        fromValue: { a: 1 },
        toValue: [1, 2],
        createdAt: new Date('2026-11-01T05:00:00Z'),
        changedBy: { id: OWNER.id, name: 'Deepa' },
      },
    ]);
    prisma.appSettingChange.count.mockResolvedValue(1);
    const out = await service.changes(OWNER, 'test.days', {
      page: 1,
      pageSize: 10,
    });
    expect(out.items[0]).toMatchObject({
      fromValue: '{"a":1}',
      toValue: '[1,2]',
    });
  });

  it('getLineup is empty when the registry has no line-up key, and still scopes the read', async () => {
    const { service, prisma } = setup();
    prisma.appSetting.findMany.mockResolvedValue([]);
    await expect(service.getLineup(MANAGER)).resolves.toEqual([]);
    expect(prisma.appSetting.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { agencyId: AGENCY, key: { in: [] } },
      }),
    );
  });

  it('a stored null answers the default from get and getAll, with no updatedAt', async () => {
    const { service, prisma } = setup(row('test.days', null));
    await expect(
      service.get('test.days' as AppSettingKey, AGENCY),
    ).resolves.toBe(7);
    prisma.appSetting.findMany.mockResolvedValue([row('test.days', null)]);
    const all = await service.getAll(OWNER);
    expect(all.find((r) => r.key === 'test.days')).toEqual({
      key: 'test.days',
      value: 7,
      updatedAt: null,
      updatedBy: null,
    });
  });

  it('setting the default over an invalid stored row writes nothing and answers the default as never set', async () => {
    const { service, tx } = setupByKey({ 'test.days': 99 });
    const out = await service.set(OWNER, 'test.days', 7);
    expect(out).toEqual({
      key: 'test.days',
      value: 7,
      updatedAt: null,
      updatedBy: null,
    });
    expect(tx.appSetting.upsert).not.toHaveBeenCalled();
    expect(tx.appSettingChange.create).not.toHaveBeenCalled();
  });
});
