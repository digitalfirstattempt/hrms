import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  NOTIFICATION_KIND_LABEL,
  NOTIFICATION_KINDS,
  PLATFORM_AGENCY_ID,
  isRequiredNotificationKind,
} from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { PlatformNotificationEventsService } from './platform-notification-events.service.js';

const ADMIN = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  role: 'BOSS' as const,
  agencyId: PLATFORM_AGENCY_ID,
  platformAdmin: true,
};
const AGENCY_OWNER = { ...ADMIN, platformAdmin: false };
const OTHER_AGENCY_OWNER = {
  ...ADMIN,
  agencyId: '00000000-0000-4000-8000-0000000000aa',
};
const MANAGER = { ...ADMIN, role: 'MANAGER' as const };

const REQUIRED = NOTIFICATION_KINDS.find((k) => isRequiredNotificationKind(k));
const OPTIONAL = NOTIFICATION_KINDS.filter(
  (k) => !isRequiredNotificationKind(k),
);
const [OPTIONAL_A, OPTIONAL_B] = OPTIONAL;

function setup(
  rows: { kind: (typeof NOTIFICATION_KINDS)[number]; enabled: boolean }[] = [],
) {
  const platformNotificationEvent = {
    findMany: vi.fn().mockResolvedValue(rows),
    upsert: vi.fn().mockResolvedValue({}),
  };
  const prisma = { platformNotificationEvent };
  return {
    service: new PlatformNotificationEventsService(
      prisma as unknown as PrismaService,
    ),
    platformNotificationEvent,
  };
}

describe('the test data', () => {
  it('has a required kind and two optional ones to work with', () => {
    expect(REQUIRED).toBeDefined();
    expect(OPTIONAL_A).toBeDefined();
    expect(OPTIONAL_B).toBeDefined();
  });
});

describe('PlatformNotificationEventsService.list', () => {
  it.each([
    ['an agency Owner who is not a platform admin', AGENCY_OWNER],
    ['a platform admin flag on a Manager', MANAGER],
    ['a platform admin flag outside the platform agency', OTHER_AGENCY_OWNER],
  ])('refuses %s with 403 before any query', async (_who, caller) => {
    const { service, platformNotificationEvent } = setup();
    await expect(service.list(caller)).rejects.toThrow(
      new ForbiddenException('You do not have permission to do this.'),
    );
    expect(platformNotificationEvent.findMany).not.toHaveBeenCalled();
  });

  it('shows every kind on, with its label and required flag, when no row exists', async () => {
    const { service, platformNotificationEvent } = setup();
    const { items } = await service.list(ADMIN);
    expect(platformNotificationEvent.findMany).toHaveBeenCalledWith({
      select: { kind: true, enabled: true },
    });
    expect(items).toHaveLength(NOTIFICATION_KINDS.length);
    expect(items.map((i) => i.kind)).toEqual([...NOTIFICATION_KINDS]);
    for (const item of items) {
      expect(item.enabled).toBe(true);
      expect(item.label).toBe(NOTIFICATION_KIND_LABEL[item.kind]);
      expect(item.required).toBe(isRequiredNotificationKind(item.kind));
    }
  });

  it('shows a kind off only when its row is disabled', async () => {
    const { service } = setup([
      { kind: OPTIONAL_A, enabled: false },
      { kind: OPTIONAL_B, enabled: true },
    ]);
    const { items } = await service.list(ADMIN);
    const byKind = new Map(items.map((i) => [i.kind, i]));
    expect(byKind.get(OPTIONAL_A)?.enabled).toBe(false);
    expect(byKind.get(OPTIONAL_B)?.enabled).toBe(true);
    expect(items.filter((i) => !i.enabled)).toHaveLength(1);
  });

  it('reports a stored switch as it is, with the required flag beside it', async () => {
    const { service } = setup([{ kind: REQUIRED!, enabled: false }]);
    const { items } = await service.list(ADMIN);
    expect(items.find((i) => i.kind === REQUIRED)).toMatchObject({
      enabled: false,
      required: true,
    });
  });
});

describe('PlatformNotificationEventsService.set', () => {
  it('switches an optional kind off with an upsert keyed by kind and stamped with the caller', async () => {
    const { service, platformNotificationEvent } = setup();
    const res = await service.set(ADMIN, OPTIONAL_A, { enabled: false });
    expect(platformNotificationEvent.upsert).toHaveBeenCalledWith({
      where: { kind: OPTIONAL_A },
      create: { kind: OPTIONAL_A, enabled: false, updatedById: ADMIN.id },
      update: { enabled: false, updatedById: ADMIN.id },
    });
    expect(res).toEqual({
      kind: OPTIONAL_A,
      label: NOTIFICATION_KIND_LABEL[OPTIONAL_A],
      enabled: false,
      required: false,
    });
  });

  it('switches an optional kind back on', async () => {
    const { service, platformNotificationEvent } = setup();
    const res = await service.set(ADMIN, OPTIONAL_A, { enabled: true });
    expect(platformNotificationEvent.upsert).toHaveBeenCalledWith({
      where: { kind: OPTIONAL_A },
      create: { kind: OPTIONAL_A, enabled: true, updatedById: ADMIN.id },
      update: { enabled: true, updatedById: ADMIN.id },
    });
    expect(res.enabled).toBe(true);
  });

  it('refuses to switch a required kind off (400) and writes nothing', async () => {
    const { service, platformNotificationEvent } = setup();
    await expect(
      service.set(ADMIN, REQUIRED!, { enabled: false }),
    ).rejects.toThrow(
      new BadRequestException(
        'This notification is required and cannot be switched off.',
      ),
    );
    expect(platformNotificationEvent.upsert).not.toHaveBeenCalled();
  });

  it('lets a required kind be switched on', async () => {
    const { service, platformNotificationEvent } = setup();
    const res = await service.set(ADMIN, REQUIRED!, { enabled: true });
    expect(platformNotificationEvent.upsert).toHaveBeenCalledTimes(1);
    expect(res).toMatchObject({
      kind: REQUIRED,
      enabled: true,
      required: true,
    });
  });

  it('retries the upsert once when a concurrent first write wins the unique kind (P2002)', async () => {
    const { service, platformNotificationEvent } = setup();
    platformNotificationEvent.upsert.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Unique', {
        code: 'P2002',
        clientVersion: '7.10.0',
      }),
    );
    const res = await service.set(ADMIN, OPTIONAL_A, { enabled: false });
    expect(platformNotificationEvent.upsert).toHaveBeenCalledTimes(2);
    expect(res.enabled).toBe(false);
  });

  it('gives up when the retry also fails', async () => {
    const { service, platformNotificationEvent } = setup();
    const err = new Prisma.PrismaClientKnownRequestError('Unique', {
      code: 'P2002',
      clientVersion: '7.10.0',
    });
    platformNotificationEvent.upsert.mockRejectedValue(err);
    await expect(
      service.set(ADMIN, OPTIONAL_A, { enabled: false }),
    ).rejects.toBe(err);
    expect(platformNotificationEvent.upsert).toHaveBeenCalledTimes(2);
  });

  it('rethrows any other database error without retrying', async () => {
    const { service, platformNotificationEvent } = setup();
    const err = new Error('connection lost');
    platformNotificationEvent.upsert.mockRejectedValue(err);
    await expect(
      service.set(ADMIN, OPTIONAL_A, { enabled: false }),
    ).rejects.toBe(err);
    expect(platformNotificationEvent.upsert).toHaveBeenCalledTimes(1);
  });

  it('refuses a caller who is not a platform admin before the required check (403, not 400)', async () => {
    const { service, platformNotificationEvent } = setup();
    await expect(
      service.set(AGENCY_OWNER, REQUIRED!, { enabled: false }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.set(AGENCY_OWNER, OPTIONAL_A, { enabled: true }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.set(OTHER_AGENCY_OWNER, OPTIONAL_A, { enabled: true }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(platformNotificationEvent.upsert).not.toHaveBeenCalled();
  });
});
