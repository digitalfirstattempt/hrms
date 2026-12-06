import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  MANAGEMENT_ROLES,
  VENDOR_PUBLIC_REGISTRATION_PATH,
  VENDOR_REGISTRATION_LINK_DAYS,
} from '@fa/shared';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import { hashOnboardingToken } from '../client-onboarding/onboarding-token.js';
import { BOOTSTRAP_AGENCY_ID } from '../common/agency.js';
import { vendorRegistrationLinkScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  linkState,
  VendorRegistrationLinksService,
} from './vendor-registration-links.service.js';

const NOW = new Date('2026-12-06T00:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;
const OWNER = {
  id: 'boss-1',
  role: 'BOSS' as const,
  agencyId: BOOTSTRAP_AGENCY_ID,
};
const MANAGER = { ...OWNER, id: 'mgr-1', role: 'MANAGER' as const };
const TL = { ...OWNER, id: 'tl-1', role: 'TL' as const };
const LINK = '8f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';

const person = (id: string) => ({ id, name: 'Deepa', role: 'MANAGER' });
function row(over: Partial<Record<string, unknown>> = {}) {
  return {
    id: LINK,
    label: 'Pune expo',
    expiresAt: new Date(NOW.getTime() + 5 * DAY_MS),
    revokedAt: null,
    createdAt: new Date('2026-12-01T04:30:00.000Z'),
    createdBy: person('boss-1'),
    owner: person('mgr-1'),
    _count: { vendors: 3 },
    ...over,
  };
}

function setup() {
  const db = {
    agency: {
      findUniqueOrThrow: vi
        .fn()
        .mockResolvedValue({ vendorRegistrationTokenHash: null }),
      update: vi.fn().mockResolvedValue({}),
    },
    user: { findFirst: vi.fn().mockResolvedValue({ id: 'mgr-1' }) },
    vendorRegistrationLink: {
      create: vi.fn().mockResolvedValue(row()),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      findFirst: vi.fn().mockResolvedValue({ id: LINK }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: vi.fn().mockResolvedValue(row()),
    },
    $transaction: vi.fn((arg: unknown) => Promise.all(arg as unknown[])),
  };
  const settings = { get: vi.fn().mockResolvedValue(true) };
  const service = new VendorRegistrationLinksService(
    db as unknown as PrismaService,
    settings as unknown as AppSettingsService,
  );
  return { db, settings, service };
}

describe('linkState', () => {
  it('lets a revoked link win over its expiry', () => {
    expect(
      linkState(
        { revokedAt: NOW, expiresAt: new Date(NOW.getTime() - DAY_MS) },
        NOW,
      ),
    ).toBe('REVOKED');
  });

  it('is expired at the exact expiry instant and open one millisecond before', () => {
    expect(linkState({ revokedAt: null, expiresAt: NOW }, NOW)).toBe('EXPIRED');
    expect(
      linkState(
        { revokedAt: null, expiresAt: new Date(NOW.getTime() + 1) },
        NOW,
      ),
    ).toBe('OPEN');
  });
});

describe('VendorRegistrationLinksService.publicPage', () => {
  it('reports no link while no hash is stored, never the token', async () => {
    const { db, settings, service } = setup();
    expect(await service.publicPage(OWNER)).toEqual({
      enabled: true,
      hasLink: false,
    });
    expect(db.agency.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: BOOTSTRAP_AGENCY_ID },
      select: { vendorRegistrationTokenHash: true },
    });
    expect(settings.get).toHaveBeenCalledWith(
      'vendors.publicRegistration',
      BOOTSTRAP_AGENCY_ID,
    );
  });

  it('reports a link once a hash is stored, and the setting as it is', async () => {
    const { db, settings, service } = setup();
    db.agency.findUniqueOrThrow.mockResolvedValue({
      vendorRegistrationTokenHash: 'abc',
    });
    settings.get.mockResolvedValue(false);
    expect(await service.publicPage(OWNER)).toEqual({
      enabled: false,
      hasLink: true,
    });
  });
});

describe('VendorRegistrationLinksService.makePublicPageLink', () => {
  it.each([['MANAGER' as const], ['TL' as const]])(
    'is refused for %s and changes nothing',
    async (role) => {
      const { db, service } = setup();
      await expect(
        service.makePublicPageLink({ ...OWNER, role }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        service.makePublicPageLink({ ...OWNER, role }),
      ).rejects.toThrow('Only the Owner can make the public page link.');
      expect(db.agency.update).not.toHaveBeenCalled();
    },
  );

  it('stores only the hash of a fresh token and shows the token once', async () => {
    const { db, service } = setup();
    const out = await service.makePublicPageLink(OWNER);
    const data = db.agency.update.mock.calls[0]?.[0];
    expect(data.where).toEqual({ id: BOOTSTRAP_AGENCY_ID });
    expect(out.hasLink).toBe(true);
    expect(out.enabled).toBe(true);
    expect(out.path).toBe(`${VENDOR_PUBLIC_REGISTRATION_PATH}/${out.token}`);
    expect(data.data).toEqual({
      vendorRegistrationTokenHash: hashOnboardingToken(out.token),
    });
    expect(JSON.stringify(data)).not.toContain(out.token);
  });

  it('makes a different token each time', async () => {
    const { service } = setup();
    const a = await service.makePublicPageLink(OWNER);
    const b = await service.makePublicPageLink(OWNER);
    expect(a.token).not.toBe(b.token);
  });
});

describe('VendorRegistrationLinksService.create', () => {
  it('refuses a Manager who names another manager as owner, before any lookup', async () => {
    const { db, service } = setup();
    await expect(
      service.create(MANAGER, { ownerId: 'mgr-2' }, NOW),
    ).rejects.toThrow('Only the Owner can give a link to another manager.');
    expect(db.user.findFirst).not.toHaveBeenCalled();
    expect(db.vendorRegistrationLink.create).not.toHaveBeenCalled();
  });

  it('lets a Manager name themselves, looked up as an active manager of their agency', async () => {
    const { db, service } = setup();
    await service.create(MANAGER, { ownerId: MANAGER.id }, NOW);
    expect(db.user.findFirst).toHaveBeenCalledWith({
      where: {
        id: MANAGER.id,
        agencyId: BOOTSTRAP_AGENCY_ID,
        role: { in: [...MANAGEMENT_ROLES] },
        archivedAt: null,
      },
      select: { id: true },
    });
    expect(db.vendorRegistrationLink.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ ownerId: MANAGER.id }),
      }),
    );
  });

  it('gives a Manager their own link when no owner is named', async () => {
    const { db, service } = setup();
    await service.create(MANAGER, {}, NOW);
    expect(db.user.findFirst.mock.calls[0]?.[0].where.id).toBe(MANAGER.id);
  });

  it('defaults the owner of an Owner link to the Owner', async () => {
    const { db, service } = setup();
    await service.create(OWNER, {}, NOW);
    expect(db.user.findFirst.mock.calls[0]?.[0].where.id).toBe(OWNER.id);
    expect(
      db.vendorRegistrationLink.create.mock.calls[0]?.[0].data.ownerId,
    ).toBe(OWNER.id);
  });

  it('lets the Owner name a manager', async () => {
    const { db, service } = setup();
    await service.create(OWNER, { ownerId: 'mgr-1' }, NOW);
    expect(db.user.findFirst.mock.calls[0]?.[0].where.id).toBe('mgr-1');
    expect(
      db.vendorRegistrationLink.create.mock.calls[0]?.[0].data.ownerId,
    ).toBe('mgr-1');
  });

  it('is a 400 when the named owner is archived, in another agency or not a manager', async () => {
    const { db, service } = setup();
    db.user.findFirst.mockResolvedValue(null);
    await expect(
      service.create(OWNER, { ownerId: 'gone' }, NOW),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.create(OWNER, { ownerId: 'gone' }, NOW),
    ).rejects.toThrow(
      'Choose an active manager or the Owner to manage these vendors.',
    );
    expect(db.vendorRegistrationLink.create).not.toHaveBeenCalled();
  });

  it('is a 400 for a TL, who is not in the management roles', async () => {
    const { db, service } = setup();
    db.user.findFirst.mockResolvedValue(null);
    await expect(service.create(TL, {}, NOW)).rejects.toThrow(
      BadRequestException,
    );
    expect(db.vendorRegistrationLink.create).not.toHaveBeenCalled();
  });

  it('keeps the link open for the default number of days when none is given', async () => {
    const { db, service } = setup();
    await service.create(OWNER, {}, NOW);
    expect(
      db.vendorRegistrationLink.create.mock.calls[0]?.[0].data.expiresAt,
    ).toEqual(new Date(NOW.getTime() + VENDOR_REGISTRATION_LINK_DAYS * DAY_MS));
  });

  it('keeps the link open for exactly the days asked, and stores the hash with a null label', async () => {
    const { db, service } = setup();
    const out = await service.create(OWNER, { days: 1 }, NOW);
    const arg = db.vendorRegistrationLink.create.mock.calls[0]?.[0];
    expect(arg.data).toEqual({
      agencyId: BOOTSTRAP_AGENCY_ID,
      tokenHash: hashOnboardingToken(out.token),
      label: null,
      ownerId: OWNER.id,
      createdById: OWNER.id,
      expiresAt: new Date(NOW.getTime() + DAY_MS),
    });
    expect(JSON.stringify(arg.data)).not.toContain(out.token);
  });

  it('returns the token once with the state, dates as ISO and the vendor count', async () => {
    const { service } = setup();
    const out = await service.create(OWNER, { label: 'Pune expo' }, NOW);
    expect(out.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(out).toMatchObject({
      id: LINK,
      label: 'Pune expo',
      state: 'OPEN',
      expiresAt: '2026-12-11T00:00:00.000Z',
      createdAt: '2026-12-01T04:30:00.000Z',
      vendorsCount: 3,
    });
  });
});

describe('VendorRegistrationLinksService.list', () => {
  const query = { page: 1, pageSize: 10 };

  it('uses the scope only when no state or search is asked, newest first', async () => {
    const { db, service } = setup();
    await service.list(OWNER, query, NOW);
    const where = {
      AND: [vendorRegistrationLinkScope(OWNER), {}, {}],
    };
    expect(db.vendorRegistrationLink.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: 0,
        take: 10,
      }),
    );
    expect(db.vendorRegistrationLink.count).toHaveBeenCalledWith({ where });
  });

  it('scopes a Manager to the links they made or own', async () => {
    const { db, service } = setup();
    await service.list(MANAGER, query, NOW);
    expect(
      db.vendorRegistrationLink.count.mock.calls[0]?.[0].where.AND[0],
    ).toEqual({
      agencyId: BOOTSTRAP_AGENCY_ID,
      OR: [{ createdById: MANAGER.id }, { ownerId: MANAGER.id }],
    });
  });

  it.each([
    ['REVOKED' as const, { revokedAt: { not: null } }],
    ['EXPIRED' as const, { revokedAt: null, expiresAt: { lte: NOW } }],
    ['OPEN' as const, { revokedAt: null, expiresAt: { gt: NOW } }],
  ])('filters the %s state exactly', async (state, filter) => {
    const { db, service } = setup();
    await service.list(OWNER, { ...query, state }, NOW);
    expect(
      db.vendorRegistrationLink.count.mock.calls[0]?.[0].where.AND[1],
    ).toEqual(filter);
  });

  it('searches the label case-insensitively', async () => {
    const { db, service } = setup();
    await service.list(OWNER, { ...query, q: 'Acme', state: 'OPEN' }, NOW);
    expect(db.vendorRegistrationLink.count.mock.calls[0]?.[0].where).toEqual({
      AND: [
        vendorRegistrationLinkScope(OWNER),
        { revokedAt: null, expiresAt: { gt: NOW } },
        { label: { contains: 'Acme', mode: 'insensitive' } },
      ],
    });
  });

  it('answers no items and the true total past the last page', async () => {
    const { db, service } = setup();
    db.vendorRegistrationLink.count.mockResolvedValue(7);
    expect(await service.list(OWNER, { page: 4, pageSize: 2 }, NOW)).toEqual({
      items: [],
      total: 7,
      page: 4,
      pageSize: 2,
    });
    expect(db.vendorRegistrationLink.findMany.mock.calls[0]?.[0]).toMatchObject(
      {
        skip: 6,
        take: 2,
      },
    );
  });

  it('works out each row state on read', async () => {
    const { db, service } = setup();
    db.vendorRegistrationLink.findMany.mockResolvedValue([
      row({ id: 'a' }),
      row({ id: 'b', expiresAt: new Date(NOW.getTime() - 1) }),
      row({ id: 'c', revokedAt: NOW }),
    ]);
    const out = await service.list(OWNER, query, NOW);
    expect(out.items.map((i) => i.state)).toEqual([
      'OPEN',
      'EXPIRED',
      'REVOKED',
    ]);
  });
});

describe('VendorRegistrationLinksService.revoke', () => {
  it('is a 404 for a link out of scope and revokes nothing', async () => {
    const { db, service } = setup();
    db.vendorRegistrationLink.findFirst.mockResolvedValue(null);
    await expect(service.revoke(MANAGER, LINK, NOW)).rejects.toThrow(
      NotFoundException,
    );
    await expect(service.revoke(MANAGER, LINK, NOW)).rejects.toThrow(
      'This link was not found.',
    );
    expect(db.vendorRegistrationLink.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: LINK }, vendorRegistrationLinkScope(MANAGER)] },
      select: { id: true },
    });
    expect(db.vendorRegistrationLink.updateMany).not.toHaveBeenCalled();
  });

  it('is a 409 when the link was already revoked', async () => {
    const { db, service } = setup();
    db.vendorRegistrationLink.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.revoke(OWNER, LINK, NOW)).rejects.toThrow(
      ConflictException,
    );
    await expect(service.revoke(OWNER, LINK, NOW)).rejects.toThrow(
      'Only a link that is still open can be revoked.',
    );
    expect(db.vendorRegistrationLink.findUniqueOrThrow).not.toHaveBeenCalled();
  });

  it('stamps who and when, only on a link still open, and answers REVOKED', async () => {
    const { db, service } = setup();
    db.vendorRegistrationLink.findUniqueOrThrow.mockResolvedValue(
      row({ revokedAt: NOW }),
    );
    const out = await service.revoke(OWNER, LINK, NOW);
    expect(db.vendorRegistrationLink.updateMany).toHaveBeenCalledWith({
      where: { id: LINK, revokedAt: null, expiresAt: { gt: NOW } },
      data: { revokedAt: NOW, revokedById: OWNER.id },
    });
    expect(out.state).toBe('REVOKED');
    expect(out.id).toBe(LINK);
  });
});

describe('VendorRegistrationLinksService more cases (r2-06 round 2)', () => {
  /** An updateMany that matches one stored link the way Postgres would match the where. */
  function withStoredLink(stored: { revokedAt: Date | null; expiresAt: Date }) {
    const ctx = setup();
    ctx.db.vendorRegistrationLink.updateMany.mockImplementation(
      async ({
        where,
      }: {
        where: { revokedAt: null; expiresAt?: { gt: Date } };
      }) => {
        const open = stored.revokedAt === null;
        const live = where.expiresAt
          ? stored.expiresAt > where.expiresAt.gt
          : true;
        return { count: open && live ? 1 : 0 };
      },
    );
    return ctx;
  }

  it('refuses to revoke a link that already expired: 409, nothing stamped, state stays EXPIRED', async () => {
    const { db, service } = withStoredLink({
      revokedAt: null,
      expiresAt: new Date(NOW.getTime() - 1000),
    });
    await expect(service.revoke(OWNER, LINK, NOW)).rejects.toThrow(
      ConflictException,
    );
    await expect(service.revoke(OWNER, LINK, NOW)).rejects.toThrow(
      'Only a link that is still open can be revoked.',
    );
    expect(db.vendorRegistrationLink.findUniqueOrThrow).not.toHaveBeenCalled();
  });

  it('refuses a link that expires exactly now, as linkState calls it EXPIRED', async () => {
    const { service } = withStoredLink({ revokedAt: null, expiresAt: NOW });
    await expect(service.revoke(OWNER, LINK, NOW)).rejects.toThrow(
      ConflictException,
    );
  });

  it('revokes a link that expires one millisecond after now', async () => {
    const { db, service } = withStoredLink({
      revokedAt: null,
      expiresAt: new Date(NOW.getTime() + 1),
    });
    db.vendorRegistrationLink.findUniqueOrThrow.mockResolvedValue(
      row({ revokedAt: NOW, expiresAt: new Date(NOW.getTime() + 1) }),
    );
    expect((await service.revoke(OWNER, LINK, NOW)).state).toBe('REVOKED');
  });

  it('only closes an open link: the write needs revokedAt null and an expiry after now', async () => {
    const { db, service } = setup();
    db.vendorRegistrationLink.findUniqueOrThrow.mockResolvedValue(
      row({ revokedAt: NOW }),
    );
    await service.revoke(MANAGER, LINK, NOW);
    expect(db.vendorRegistrationLink.updateMany).toHaveBeenCalledWith({
      where: { id: LINK, revokedAt: null, expiresAt: { gt: NOW } },
      data: { revokedAt: NOW, revokedById: MANAGER.id },
    });
    expect(db.vendorRegistrationLink.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: LINK }, vendorRegistrationLinkScope(MANAGER)] },
      select: { id: true },
    });
  });

  it('keeps the link open for 90 days at the top of the range', async () => {
    const { db, service } = setup();
    await service.create(OWNER, { days: 90 }, NOW);
    expect(
      db.vendorRegistrationLink.create.mock.calls[0]?.[0].data.expiresAt,
    ).toEqual(new Date(NOW.getTime() + 90 * DAY_MS));
  });

  it('is a 400 when the Owner names a TL as owner, after the lookup finds no active manager', async () => {
    const { db, service } = setup();
    db.user.findFirst.mockResolvedValue(null);
    await expect(
      service.create(OWNER, { ownerId: TL.id }, NOW),
    ).rejects.toThrow(
      'Choose an active manager or the Owner to manage these vendors.',
    );
    expect(db.user.findFirst.mock.calls[0]?.[0].where).toEqual({
      id: TL.id,
      agencyId: BOOTSTRAP_AGENCY_ID,
      role: { in: [...MANAGEMENT_ROLES] },
      archivedAt: null,
    });
  });

  it('stamps the new link with the caller agency and author, whoever owns it', async () => {
    const { db, service } = setup();
    await service.create(OWNER, { ownerId: 'mgr-1', label: 'Expo' }, NOW);
    expect(
      db.vendorRegistrationLink.create.mock.calls[0]?.[0].data,
    ).toMatchObject({
      agencyId: BOOTSTRAP_AGENCY_ID,
      createdById: OWNER.id,
      ownerId: 'mgr-1',
      label: 'Expo',
    });
  });

  it('combines the state and the search in one AND after the scope', async () => {
    const { db, service } = setup();
    await service.list(
      MANAGER,
      { page: 1, pageSize: 10, state: 'EXPIRED', q: 'Ravi' },
      NOW,
    );
    expect(db.vendorRegistrationLink.findMany.mock.calls[0]?.[0].where).toEqual(
      {
        AND: [
          vendorRegistrationLinkScope(MANAGER),
          { revokedAt: null, expiresAt: { lte: NOW } },
          { label: { contains: 'Ravi', mode: 'insensitive' } },
        ],
      },
    );
  });

  it('ignores an empty search term', async () => {
    const { db, service } = setup();
    await service.list(OWNER, { page: 1, pageSize: 10, q: '' }, NOW);
    expect(
      db.vendorRegistrationLink.findMany.mock.calls[0]?.[0].where.AND[2],
    ).toEqual({});
  });

  it('reports no link for the public page while the hash is null and the setting is on', async () => {
    const { db, settings, service } = setup();
    db.agency.findUniqueOrThrow.mockResolvedValue({
      vendorRegistrationTokenHash: null,
    });
    expect(await service.publicPage(MANAGER)).toEqual({
      enabled: true,
      hasLink: false,
    });
    expect(db.agency.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: BOOTSTRAP_AGENCY_ID },
      select: { vendorRegistrationTokenHash: true },
    });
    expect(settings.get).toHaveBeenCalledWith(
      'vendors.publicRegistration',
      BOOTSTRAP_AGENCY_ID,
    );
  });
});
