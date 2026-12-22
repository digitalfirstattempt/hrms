import {
  BadRequestException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  GSTIN_CHECKSUM_MESSAGE,
  GSTIN_STATE_MESSAGE,
  gstinCheckChar,
  type SiteTaxTreatment,
} from '@fa/shared';
import { BOOTSTRAP_AGENCY_ID } from '../common/agency.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  ClientSiteBillingService,
  MAX_EARLIER_RATES,
  siteGstinError,
} from './client-site-billing.service.js';
import type { FeeRevisionsService } from './fee-revisions.service.js';

const CLIENT = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const OWNER = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  role: 'BOSS' as const,
  reportsToId: null,
  agencyId: BOOTSTRAP_AGENCY_ID,
};

const VALID = '27AAPFU0939F1ZV';
const BAD_CHECK = '27AAPFU0939F1ZA';
const UNLISTED_STATE = (() => {
  const first14 = '25AAPFU0939F1Z';
  return first14 + (gstinCheckChar(first14) ?? '');
})();

const stored = (gstin: string | null) => ({
  site: 'Pune',
  siteKey: 'pune',
  costCentre: null,
  gstin,
  address: null,
  taxTreatment: 'STANDARD' as const,
  ratePaise: null,
  rateBasisPoints: null,
  rateFrom: null,
});

function setup(current: ReturnType<typeof stored>[]) {
  const db = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: CLIENT }]),
    client: { findFirst: vi.fn().mockResolvedValue({ id: CLIENT }) },
    clientSiteBilling: {
      findUnique: vi.fn().mockResolvedValue({
        mode: 'PER_SITE',
        updatedAt: new Date('2026-12-01T00:00:00Z'),
        updatedBy: null,
      }),
      upsert: vi.fn(),
    },
    clientBillingSite: {
      findMany: vi.fn().mockResolvedValue(current),
      upsert: vi.fn(),
      delete: vi.fn(),
    },
    clientSiteRate: {
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn(),
      deleteMany: vi.fn(),
    },
    clientSiteBillingChange: { create: vi.fn() },
    $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn(db)),
  };
  const revisions = { inForce: vi.fn().mockResolvedValue(null) };
  const service = new ClientSiteBillingService(
    db as unknown as PrismaService,
    revisions as unknown as FeeRevisionsService,
  );
  return { db, service };
}

const save = (service: ClientSiteBillingService, gstin: string | null) =>
  service.set(OWNER, CLIENT, {
    mode: 'PER_SITE',
    sites: [{ site: 'Pune', gstin }],
  });

describe('siteGstinError (T-2441)', () => {
  it('passes a cleared GSTIN and one equal to the stored value, even a legacy one', () => {
    expect(siteGstinError('Pune', null, BAD_CHECK)).toBeNull();
    expect(siteGstinError('Pune', BAD_CHECK, BAD_CHECK)).toBeNull();
    expect(siteGstinError('Pune', UNLISTED_STATE, UNLISTED_STATE)).toBeNull();
  });

  it('passes a valid new or changed GSTIN', () => {
    expect(siteGstinError('Pune', VALID, null)).toBeNull();
    expect(siteGstinError('Pune', VALID, BAD_CHECK)).toBeNull();
  });

  it('names the site and the first problem of a new or changed GSTIN', () => {
    expect(siteGstinError('Pune', BAD_CHECK, null)).toBe(
      `Pune: ${GSTIN_CHECKSUM_MESSAGE}`,
    );
    expect(siteGstinError('Pune', UNLISTED_STATE, VALID)).toBe(
      `Pune: ${GSTIN_STATE_MESSAGE}`,
    );
  });
});

describe('ClientSiteBillingService.set site GSTIN (T-2441)', () => {
  it('saves when an unchanged legacy site GSTIN is re-sent and writes nothing for that site', async () => {
    const { db, service } = setup([stored(BAD_CHECK)]);
    await expect(save(service, BAD_CHECK)).resolves.toMatchObject({
      mode: 'PER_SITE',
    });
    expect(db.client.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: CLIENT }, { agencyId: BOOTSTRAP_AGENCY_ID }] },
      select: { id: true },
    });
    expect(db.clientBillingSite.upsert).not.toHaveBeenCalled();
  });

  it('refuses a changed site GSTIN that fails the check character and writes nothing', async () => {
    const { db, service } = setup([stored(VALID)]);
    const err = await save(service, BAD_CHECK).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as BadRequestException).message).toBe(
      `Pune: ${GSTIN_CHECKSUM_MESSAGE}`,
    );
    expect(db.clientBillingSite.upsert).not.toHaveBeenCalled();
  });

  it('refuses a new site with an unlisted state code', async () => {
    const { service } = setup([]);
    await expect(save(service, UNLISTED_STATE)).rejects.toThrow(
      `Pune: ${GSTIN_STATE_MESSAGE}`,
    );
  });

  it('writes a valid changed GSTIN and lets a legacy one be cleared', async () => {
    const { db, service } = setup([stored(BAD_CHECK)]);
    await save(service, VALID);
    expect(db.clientBillingSite.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({ gstin: VALID }),
      }),
    );
    const cleared = setup([stored(BAD_CHECK)]);
    await save(cleared.service, null);
    expect(cleared.db.clientBillingSite.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({ gstin: null }),
      }),
    );
  });

  it('answers 404 for a client outside the caller’s scope', async () => {
    const { db, service } = setup([]);
    db.client.findFirst.mockResolvedValue(null);
    await expect(save(service, VALID)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Reads, mode, rates and the site list (T-910, T-2074, T-2111).

type SiteRow = {
  site: string;
  siteKey: string;
  costCentre: string | null;
  gstin: string | null;
  address: string | null;
  taxTreatment: SiteTaxTreatment;
  ratePaise: number | null;
  rateBasisPoints: number | null;
  rateFrom: Date | null;
};
const day = (d: string) => new Date(`${d}T00:00:00.000Z`);
const site = (
  over: Partial<SiteRow> & { site: string; siteKey: string },
): SiteRow => ({
  ...stored(null),
  ...over,
});

function setupFull(
  opts: {
    mode?: 'PER_SITE' | 'CONSOLIDATED' | null;
    sites?: SiteRow[];
    earlier?: {
      siteKey: string;
      fromMonth: Date | null;
      ratePaise: number | null;
      rateBasisPoints: number | null;
    }[];
    model?: string | null;
  } = {},
) {
  const mode = opts.mode === undefined ? 'CONSOLIDATED' : opts.mode;
  const row =
    mode === null
      ? null
      : {
          mode,
          updatedAt: new Date('2026-12-01T10:00:00.000Z'),
          updatedBy: { id: 'u1', name: 'Deepa' },
        };
  const db = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: CLIENT }]),
    client: { findFirst: vi.fn().mockResolvedValue({ id: CLIENT }) },
    clientSiteBilling: {
      findUnique: vi.fn().mockResolvedValue(row),
      upsert: vi.fn(),
    },
    clientBillingSite: {
      findMany: vi.fn().mockResolvedValue(opts.sites ?? []),
      findUnique: vi.fn().mockResolvedValue(null),
      upsert: vi.fn(),
      delete: vi.fn(),
    },
    clientSiteRate: {
      findMany: vi.fn().mockResolvedValue(opts.earlier ?? []),
      create: vi.fn(),
      deleteMany: vi.fn(),
    },
    clientSiteBillingChange: {
      create: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    $transaction: vi.fn((arg: unknown) =>
      Array.isArray(arg)
        ? Promise.all(arg)
        : (arg as (t: unknown) => unknown)(db),
    ),
  };
  const revisions = {
    inForce: vi
      .fn()
      .mockResolvedValue(opts.model ? { terms: { model: opts.model } } : null),
  };
  const service = new ClientSiteBillingService(
    db as unknown as PrismaService,
    revisions as unknown as FeeRevisionsService,
  );
  return { db, revisions, service };
}

const NOW = new Date('2026-12-06T08:00:00.000Z');

describe('ClientSiteBillingService.get', () => {
  it('reports one consolidated invoice, no editor and no warning when nothing was saved', async () => {
    const { db, service } = setupFull({ mode: null });
    await expect(service.get(OWNER, CLIENT, NOW)).resolves.toEqual({
      mode: 'CONSOLIDATED',
      sites: [],
      updatedAt: null,
      updatedBy: null,
      warning: null,
    });
    expect(db.clientBillingSite.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { clientId: CLIENT },
        orderBy: [{ siteKey: 'asc' }],
      }),
    );
    expect(db.clientSiteRate.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { clientId: CLIENT },
        take: MAX_EARLIER_RATES + 1,
      }),
    );
    expect(db.clientBillingSite.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 50 }),
    );
  });

  it('is 422 when the earlier-rate history passes the cap, and reads nothing further', async () => {
    const { db, service } = setupFull({
      earlier: Array.from({ length: MAX_EARLIER_RATES + 1 }, () => ({
        siteKey: 'a',
        fromMonth: null,
        ratePaise: 1,
        rateBasisPoints: null,
      })),
    });
    await expect(service.get(OWNER, CLIENT, NOW)).rejects.toBeInstanceOf(
      UnprocessableEntityException,
    );
  });

  it('accepts a history exactly at the cap', async () => {
    const { service } = setupFull({
      earlier: Array.from({ length: MAX_EARLIER_RATES }, () => ({
        siteKey: 'a',
        fromMonth: null,
        ratePaise: 1,
        rateBasisPoints: null,
      })),
    });
    await expect(service.get(OWNER, CLIENT, NOW)).resolves.toMatchObject({
      sites: [],
    });
  });

  it('is 404 for a client outside the caller scope before any read', async () => {
    const { db, service } = setupFull();
    db.client.findFirst.mockResolvedValue(null);
    await expect(service.get(OWNER, CLIENT, NOW)).rejects.toThrow(
      new NotFoundException('This client was not found.'),
    );
    expect(db.clientSiteBilling.findUnique).not.toHaveBeenCalled();
    expect(db.clientBillingSite.findMany).not.toHaveBeenCalled();
  });

  it('shows the saved mode, who saved it and when, and the retainer warning', async () => {
    const { service } = setupFull({ mode: 'PER_SITE', model: 'RETAINER' });
    const res = await service.get(OWNER, CLIENT, NOW);
    expect(res.mode).toBe('PER_SITE');
    expect(res.updatedAt).toBe('2026-12-01T10:00:00.000Z');
    expect(res.updatedBy).toEqual({ id: 'u1', name: 'Deepa' });
    expect(res.warning).toBe(
      'A retainer is one charge for the whole client, so it can not be split into one invoice per site.',
    );
  });

  it('has no warning for a consolidated client on a retainer', async () => {
    const { service } = setupFull({ mode: 'CONSOLIDATED', model: 'RETAINER' });
    expect((await service.get(OWNER, CLIENT, NOW)).warning).toBeNull();
  });

  it('adds the contract-price line for the first site whose rate does not fit the fee model', async () => {
    const { service } = setupFull({
      mode: 'PER_SITE',
      model: 'PER_HEAD',
      sites: [
        site({ site: 'Pune', siteKey: 'pune', ratePaise: 1000 }),
        site({
          site: 'Agra',
          siteKey: 'agra',
          ratePaise: 1,
          rateBasisPoints: 5,
        }),
        site({ site: 'Goa', siteKey: 'goa', rateBasisPoints: 700 }),
      ],
    });
    expect((await service.get(OWNER, CLIENT, NOW)).warning).toBe(
      'Agra: set the site rate as an amount per head or a percentage, not both. Until it is changed the site is billed at the contract price.',
    );
  });

  it('puts the mode sentence before the rate sentence', async () => {
    const { service } = setupFull({
      mode: 'PER_SITE',
      model: 'RETAINER',
      sites: [site({ site: 'Pune', siteKey: 'pune', ratePaise: 1000 })],
    });
    expect((await service.get(OWNER, CLIENT, NOW)).warning).toMatch(
      /^A retainer/,
    );
  });

  it('checks no site rate and gives no warning when no fee terms are in force', async () => {
    const { service } = setupFull({
      mode: 'PER_SITE',
      model: null,
      sites: [
        site({
          site: 'Pune',
          siteKey: 'pune',
          ratePaise: 1,
          rateBasisPoints: 5,
        }),
      ],
    });
    expect((await service.get(OWNER, CLIENT, NOW)).warning).toBeNull();
  });

  it('reads the terms in force on the India day, not the UTC day', async () => {
    const { revisions, service } = setupFull();
    await service.get(OWNER, CLIENT, new Date('2026-12-31T20:00:00.000Z'));
    expect(revisions.inForce).toHaveBeenCalledWith(CLIENT, '2027-01-01');
  });

  it('formats rateFrom as YYYY-MM and lists earlier rates of the same site oldest first, null first', async () => {
    const { service } = setupFull({
      sites: [
        site({
          site: 'Pune',
          siteKey: 'pune',
          ratePaise: 1500,
          rateFrom: day('2026-03-01'),
        }),
        site({ site: 'Goa', siteKey: 'goa' }),
      ],
      earlier: [
        {
          siteKey: 'pune',
          fromMonth: day('2026-01-01'),
          ratePaise: 1200,
          rateBasisPoints: null,
        },
        {
          siteKey: 'goa',
          fromMonth: day('2025-01-01'),
          ratePaise: 9,
          rateBasisPoints: null,
        },
        {
          siteKey: 'pune',
          fromMonth: day('2025-06-01'),
          ratePaise: 1000,
          rateBasisPoints: null,
        },
        {
          siteKey: 'pune',
          fromMonth: null,
          ratePaise: 800,
          rateBasisPoints: null,
        },
      ],
    });
    const res = await service.get(OWNER, CLIENT, NOW);
    const [pune, goa] = res.sites;
    expect(pune?.rateFrom).toBe('2026-03');
    expect(pune?.earlierRates.map((e) => e.fromMonth)).toEqual([
      null,
      '2025-06',
      '2026-01',
    ]);
    expect(pune?.earlierRates[2]).toEqual({
      fromMonth: '2026-01',
      ratePaise: 1200,
      rateBasisPoints: null,
    });
    expect(goa?.rateFrom).toBeNull();
    expect(goa?.earlierRates).toHaveLength(1);
    expect(pune).not.toHaveProperty('siteKey');
  });
});

describe('ClientSiteBillingService.set', () => {
  const put = (
    s: ReturnType<typeof setupFull>,
    dto: Parameters<ClientSiteBillingService['set']>[2],
  ) => s.service.set(OWNER, CLIENT, dto, NOW);
  const noWrites = (s: ReturnType<typeof setupFull>) => {
    expect(s.db.clientSiteBilling.upsert).not.toHaveBeenCalled();
    expect(s.db.clientBillingSite.upsert).not.toHaveBeenCalled();
    expect(s.db.clientBillingSite.delete).not.toHaveBeenCalled();
    expect(s.db.clientSiteRate.create).not.toHaveBeenCalled();
    expect(s.db.clientSiteRate.deleteMany).not.toHaveBeenCalled();
    expect(s.db.clientSiteBillingChange.create).not.toHaveBeenCalled();
  };

  it('refuses two sites whose keys collide after normalising, before opening a transaction', async () => {
    const s = setupFull();
    await expect(
      put(s, {
        mode: 'PER_SITE',
        sites: [{ site: 'ABC  Ltd' }, { site: 'abc ltd' }],
      }),
    ).rejects.toThrow(
      'abc ltd is listed twice. A site is the same site whatever its capitals or spaces.',
    );
    expect(s.db.$transaction).not.toHaveBeenCalled();
  });

  it('locks the client before the scope check, and an out-of-scope client is 404 with no write', async () => {
    const s = setupFull();
    s.db.client.findFirst.mockResolvedValue(null);
    await expect(
      put(s, { mode: 'PER_SITE', sites: [{ site: 'Pune' }] }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(s.db.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      s.db.client.findFirst.mock.invocationCallOrder[0] as number,
    );
    noWrites(s);
  });

  it('is 404 when the locked client is gone or archived', async () => {
    const s = setupFull();
    s.db.$queryRaw.mockResolvedValue([]);
    await expect(
      put(s, { mode: 'PER_SITE', sites: [] }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(s.db.client.findFirst).not.toHaveBeenCalled();
    noWrites(s);
  });

  it('reads the terms in force on the India day inside the transaction', async () => {
    const s = setupFull();
    await s.service.set(
      OWNER,
      CLIENT,
      { mode: 'CONSOLIDATED', sites: [] },
      new Date('2026-12-31T20:00:00.000Z'),
    );
    expect(s.revisions.inForce).toHaveBeenCalledWith(
      CLIENT,
      '2027-01-01',
      s.db,
    );
  });

  it('refuses a mode the fee model in force does not allow, with no write', async () => {
    const s = setupFull({ model: 'RETAINER' });
    await expect(
      put(s, { mode: 'PER_SITE', sites: [{ site: 'Pune' }] }),
    ).rejects.toThrow(/^A retainer is one charge/);
    noWrites(s);
  });

  it('refuses a site rate of the wrong kind for the fee model', async () => {
    const s = setupFull({ model: 'PER_HEAD' });
    await expect(
      put(s, {
        mode: 'PER_SITE',
        sites: [{ site: 'Pune', rateBasisPoints: 500 }],
      }),
    ).rejects.toThrow(
      'Pune: this client is billed per head, so set the site rate as an amount per head.',
    );
    noWrites(s);
  });

  it('refuses a site rate when no fee terms are in force, and accepts a site with none', async () => {
    const s = setupFull({ model: null });
    await expect(
      put(s, { mode: 'PER_SITE', sites: [{ site: 'Pune', ratePaise: 100 }] }),
    ).rejects.toThrow(
      'Pune: a site rate applies to per-head, markup and cost-plus fees only.',
    );
    noWrites(s);
    await expect(
      put(s, { mode: 'PER_SITE', sites: [{ site: 'Pune' }] }),
    ).resolves.toBeDefined();
  });

  it('refuses a tax treatment on a consolidated client, and treats an omitted one as standard', async () => {
    const s = setupFull();
    await expect(
      put(s, {
        mode: 'CONSOLIDATED',
        sites: [{ site: 'Pune', taxTreatment: 'EXEMPT' }],
      }),
    ).rejects.toThrow(/^Tax treatments apply to per-site invoices\./);
    noWrites(s);

    await put(s, {
      mode: 'CONSOLIDATED',
      sites: [{ site: 'Pune' }, { site: 'Goa', taxTreatment: 'STANDARD' }],
    });
    const treatments = s.db.clientBillingSite.upsert.mock.calls.map(
      (c) => (c[0] as { create: { taxTreatment: string } }).create.taxTreatment,
    );
    expect(treatments).toEqual(['STANDARD', 'STANDARD']);
  });

  it('writes a MODE_SET change and the mode only when the mode differs', async () => {
    const s = setupFull({ mode: 'CONSOLIDATED' });
    await put(s, { mode: 'PER_SITE', sites: [] });
    expect(s.db.clientSiteBilling.upsert).toHaveBeenCalledWith({
      where: { clientId: CLIENT },
      create: { clientId: CLIENT, mode: 'PER_SITE', updatedById: OWNER.id },
      update: { mode: 'PER_SITE', updatedById: OWNER.id },
    });
    expect(s.db.clientSiteBillingChange.create).toHaveBeenCalledWith({
      data: {
        clientId: CLIENT,
        action: 'MODE_SET',
        fromMode: 'CONSOLIDATED',
        toMode: 'PER_SITE',
        changedById: OWNER.id,
      },
    });

    const same = setupFull({ mode: 'PER_SITE' });
    await put(same, { mode: 'PER_SITE', sites: [] });
    noWrites(same);
  });

  it('treats a client with no saved row as consolidated', async () => {
    const s = setupFull({ mode: null });
    await put(s, { mode: 'CONSOLIDATED', sites: [] });
    noWrites(s);
  });

  it('creates a new site with a SITE_SET row holding nulls for the old side', async () => {
    const s = setupFull({ mode: 'PER_SITE', model: 'PER_HEAD' });
    await put(s, {
      mode: 'PER_SITE',
      sites: [
        {
          site: ' Pune  Plant ',
          costCentre: 'CC1',
          address: 'MIDC',
          ratePaise: 150000,
          rateFrom: '2026-07',
        },
      ],
    });
    const created = {
      clientId: CLIENT,
      siteKey: 'pune plant',
      site: ' Pune  Plant ',
      costCentre: 'CC1',
      gstin: null,
      address: 'MIDC',
      taxTreatment: 'STANDARD',
      ratePaise: 150000,
      rateBasisPoints: null,
      rateFrom: day('2026-07-01'),
      updatedById: OWNER.id,
    };
    expect(s.db.clientBillingSite.upsert).toHaveBeenCalledWith({
      where: { clientId_siteKey: { clientId: CLIENT, siteKey: 'pune plant' } },
      create: created,
      update: (({ clientId: _c, siteKey: _k, ...rest }) => rest)(created),
    });
    expect(s.db.clientSiteBillingChange.create).toHaveBeenCalledWith({
      data: {
        clientId: CLIENT,
        action: 'SITE_SET',
        site: ' Pune  Plant ',
        fromCostCentre: null,
        toCostCentre: 'CC1',
        fromGstin: null,
        toGstin: null,
        fromTaxTreatment: null,
        toTaxTreatment: 'STANDARD',
        fromRatePaise: null,
        toRatePaise: 150000,
        fromRateBasisPoints: null,
        toRateBasisPoints: null,
        fromRateFrom: null,
        toRateFrom: day('2026-07-01'),
        changedById: OWNER.id,
      },
    });
    expect(s.db.clientSiteRate.create).not.toHaveBeenCalled();
  });

  it('stores no rate start for a new site without one', async () => {
    const s = setupFull({ mode: 'PER_SITE' });
    await put(s, { mode: 'PER_SITE', sites: [{ site: 'Pune' }] });
    expect(s.db.clientBillingSite.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ rateFrom: null }),
      }),
    );
  });

  it('skips an unchanged site entirely', async () => {
    const s = setupFull({
      mode: 'PER_SITE',
      sites: [
        site({
          site: 'Pune',
          siteKey: 'pune',
          costCentre: 'CC1',
          address: 'MIDC',
        }),
      ],
    });
    await put(s, {
      mode: 'PER_SITE',
      sites: [{ site: 'Pune', costCentre: 'CC1', address: 'MIDC' }],
    });
    noWrites(s);
  });

  it('writes a changed site name only, keeping the key', async () => {
    const s = setupFull({
      mode: 'PER_SITE',
      sites: [site({ site: 'Pune', siteKey: 'pune' })],
    });
    await put(s, { mode: 'PER_SITE', sites: [{ site: 'PUNE' }] });
    expect(s.db.clientBillingSite.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { clientId_siteKey: { clientId: CLIENT, siteKey: 'pune' } },
        update: expect.objectContaining({ site: 'PUNE' }),
      }),
    );
  });

  describe('a dated rate change (T-2111)', () => {
    const old = site({
      site: 'Pune',
      siteKey: 'pune',
      ratePaise: 1000,
      rateFrom: day('2026-01-01'),
    });

    it('keeps the old rate as an earlier row, then writes the new rate from its month', async () => {
      const s = setupFull({
        mode: 'PER_SITE',
        model: 'PER_HEAD',
        sites: [old],
      });
      await put(s, {
        mode: 'PER_SITE',
        sites: [{ site: 'Pune', ratePaise: 1500, rateFrom: '2026-07' }],
      });
      expect(s.db.clientSiteRate.create).toHaveBeenCalledWith({
        data: {
          clientId: CLIENT,
          siteKey: 'pune',
          fromMonth: day('2026-01-01'),
          ratePaise: 1000,
          rateBasisPoints: null,
          createdById: OWNER.id,
        },
      });
      expect(s.db.clientBillingSite.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          update: expect.objectContaining({
            ratePaise: 1500,
            rateFrom: day('2026-07-01'),
          }),
        }),
      );
      expect(s.db.clientSiteBillingChange.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: 'SITE_SET',
          fromRatePaise: 1000,
          toRatePaise: 1500,
          fromRateFrom: day('2026-01-01'),
          toRateFrom: day('2026-07-01'),
        }),
      });
      expect(
        s.db.clientSiteRate.create.mock.invocationCallOrder[0],
      ).toBeLessThan(
        s.db.clientBillingSite.upsert.mock.invocationCallOrder[0] as number,
      );
    });

    it('keeps an old rate that had no start as an earlier row from the beginning', async () => {
      const s = setupFull({
        mode: 'PER_SITE',
        model: 'PER_HEAD',
        sites: [site({ site: 'Pune', siteKey: 'pune', ratePaise: 1000 })],
      });
      await put(s, {
        mode: 'PER_SITE',
        sites: [{ site: 'Pune', ratePaise: 1500, rateFrom: '2026-07' }],
      });
      expect(s.db.clientSiteRate.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ fromMonth: null, ratePaise: 1000 }),
      });
    });

    it('writes no earlier row when the new rate starts on or before the old start', async () => {
      for (const rateFrom of ['2026-01', '2025-12']) {
        const s = setupFull({
          mode: 'PER_SITE',
          model: 'PER_HEAD',
          sites: [old],
        });
        await put(s, {
          mode: 'PER_SITE',
          sites: [{ site: 'Pune', ratePaise: 1500, rateFrom }],
        });
        expect(s.db.clientSiteRate.create).not.toHaveBeenCalled();
        expect(s.db.clientBillingSite.upsert).toHaveBeenCalledTimes(1);
      }
    });

    it('writes no earlier row when the rate changes without a start month, keeping the old start', async () => {
      const s = setupFull({
        mode: 'PER_SITE',
        model: 'PER_HEAD',
        sites: [old],
      });
      await put(s, {
        mode: 'PER_SITE',
        sites: [{ site: 'Pune', ratePaise: 1500 }],
      });
      expect(s.db.clientSiteRate.create).not.toHaveBeenCalled();
      expect(s.db.clientBillingSite.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          update: expect.objectContaining({
            ratePaise: 1500,
            rateFrom: day('2026-01-01'),
          }),
        }),
      );
    });

    it('keeps the old stretch when only the start month moves later, so the months between keep the site rate (T-2144)', async () => {
      const s = setupFull({
        mode: 'PER_SITE',
        model: 'PER_HEAD',
        sites: [old],
      });
      await put(s, {
        mode: 'PER_SITE',
        sites: [{ site: 'Pune', ratePaise: 1000, rateFrom: '2026-05' }],
      });
      expect(s.db.clientSiteRate.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          fromMonth: day('2026-01-01'),
          ratePaise: 1000,
        }),
      });
      expect(s.db.clientBillingSite.upsert).toHaveBeenCalledTimes(1);
    });

    it('writes no earlier row when only the start month moves earlier', async () => {
      const s = setupFull({
        mode: 'PER_SITE',
        model: 'PER_HEAD',
        sites: [old],
      });
      await put(s, {
        mode: 'PER_SITE',
        sites: [{ site: 'Pune', ratePaise: 1000, rateFrom: '2025-11' }],
      });
      expect(s.db.clientSiteRate.create).not.toHaveBeenCalled();
      expect(s.db.clientBillingSite.upsert).toHaveBeenCalledTimes(1);
    });

    it('writes no earlier row when the start month moves on a site with no rate of its own', async () => {
      const s = setupFull({
        mode: 'PER_SITE',
        model: 'PER_HEAD',
        sites: [{ ...old, ratePaise: null }],
      });
      await put(s, {
        mode: 'PER_SITE',
        sites: [{ site: 'Pune', rateFrom: '2026-05' }],
      });
      expect(s.db.clientSiteRate.create).not.toHaveBeenCalled();
    });

    it('refuses a start that is not after the last earlier rate, and accepts a later one', async () => {
      const earlier = [
        {
          siteKey: 'pune',
          fromMonth: day('2026-03-01'),
          ratePaise: 900,
          rateBasisPoints: null,
        },
      ];
      const s = setupFull({
        mode: 'PER_SITE',
        model: 'PER_HEAD',
        sites: [old],
        earlier,
      });
      await expect(
        put(s, {
          mode: 'PER_SITE',
          sites: [{ site: 'Pune', ratePaise: 1500, rateFrom: '2026-03' }],
        }),
      ).rejects.toThrow(
        'Pune: an earlier rate began in March 2026, so the rate must start in a later month.',
      );
      expect(s.db.clientBillingSite.upsert).not.toHaveBeenCalled();

      await put(s, {
        mode: 'PER_SITE',
        sites: [{ site: 'Pune', ratePaise: 1500, rateFrom: '2026-04' }],
      });
      expect(s.db.clientBillingSite.upsert).toHaveBeenCalledTimes(1);
    });
  });

  it('removes a dropped site with its earlier rates and a SITE_REMOVED row', async () => {
    const gone = site({
      site: 'Old Plant',
      siteKey: 'old plant',
      costCentre: 'CC9',
      gstin: VALID,
      taxTreatment: 'EXEMPT',
      ratePaise: 700,
      rateFrom: day('2026-02-01'),
    });
    const s = setupFull({ mode: 'PER_SITE', sites: [gone] });
    await put(s, { mode: 'PER_SITE', sites: [] });

    expect(s.db.clientSiteRate.deleteMany).toHaveBeenCalledWith({
      where: { clientId: CLIENT, siteKey: 'old plant' },
    });
    expect(s.db.clientBillingSite.delete).toHaveBeenCalledWith({
      where: { clientId_siteKey: { clientId: CLIENT, siteKey: 'old plant' } },
    });
    expect(s.db.clientSiteBillingChange.create).toHaveBeenCalledWith({
      data: {
        clientId: CLIENT,
        action: 'SITE_REMOVED',
        site: 'Old Plant',
        fromCostCentre: 'CC9',
        fromGstin: VALID,
        fromTaxTreatment: 'EXEMPT',
        fromRatePaise: 700,
        fromRateBasisPoints: null,
        fromRateFrom: day('2026-02-01'),
        changedById: OWNER.id,
      },
    });
  });

  it('returns the freshly read response with the same caller, client and now', async () => {
    const s = setupFull({ mode: 'PER_SITE' });
    const fresh = {
      mode: 'PER_SITE' as const,
      sites: [],
      updatedAt: null,
      updatedBy: null,
      warning: null,
    };
    const get = vi.spyOn(s.service, 'get').mockResolvedValue(fresh);
    await expect(put(s, { mode: 'PER_SITE', sites: [] })).resolves.toBe(fresh);
    expect(get).toHaveBeenCalledWith(OWNER, CLIENT, NOW);
  });
});

describe('ClientSiteBillingService unscoped helpers', () => {
  it('modeOf falls back to consolidated and reads a saved mode', async () => {
    const none = setupFull({ mode: null });
    await expect(none.service.modeOf(CLIENT, none.db as never)).resolves.toBe(
      'CONSOLIDATED',
    );
    expect(none.db.clientSiteBilling.findUnique).toHaveBeenCalledWith({
      where: { clientId: CLIENT },
      select: { mode: true },
    });
    const per = setupFull({ mode: 'PER_SITE' });
    await expect(per.service.modeOf(CLIENT, per.db as never)).resolves.toBe(
      'PER_SITE',
    );
  });

  it('detailsFor reads by the composite key and gives null for none', async () => {
    const s = setupFull();
    await expect(
      s.service.detailsFor(CLIENT, 'pune', s.db as never),
    ).resolves.toBeNull();
    expect(s.db.clientBillingSite.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { clientId_siteKey: { clientId: CLIENT, siteKey: 'pune' } },
      }),
    );
    const row = site({ site: 'Pune', siteKey: 'pune' });
    s.db.clientBillingSite.findUnique.mockResolvedValue(row);
    await expect(
      s.service.detailsFor(CLIENT, 'pune', s.db as never),
    ).resolves.toBe(row);
  });

  it('allDetails returns every saved site of the client, and an empty list for none', async () => {
    const rows = [site({ site: 'Pune', siteKey: 'pune' })];
    const s = setupFull({ sites: rows });
    await expect(s.service.allDetails(CLIENT, s.db as never)).resolves.toBe(
      rows,
    );
    expect(s.db.clientBillingSite.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { clientId: CLIENT }, take: 50 }),
    );
    const none = setupFull();
    await expect(
      none.service.allDetails(CLIENT, none.db as never),
    ).resolves.toEqual([]);
  });

  describe('ratesForMonth', () => {
    const arrange = () =>
      setupFull({
        sites: [
          site({
            site: 'A',
            siteKey: 'a',
            ratePaise: 1500,
            rateFrom: day('2026-07-01'),
          }),
          site({
            site: 'B',
            siteKey: 'b',
            ratePaise: 900,
            rateFrom: day('2026-01-01'),
          }),
          site({ site: 'C', siteKey: 'c' }),
        ],
        earlier: [
          {
            siteKey: 'b',
            fromMonth: day('2025-01-01'),
            ratePaise: 700,
            rateBasisPoints: null,
          },
        ],
      });
    const rates = async (month: string) => {
      const s = arrange();
      return s.service.ratesForMonth(CLIENT, month, s.db as never);
    };

    it('uses the current rate from its month and omits sites at the contract price', async () => {
      expect([...(await rates('2026-03'))]).toEqual([
        ['b', { ratePaise: 900, rateBasisPoints: null }],
      ]);
    });

    it('uses the earlier rate in force before the current one began', async () => {
      expect([...(await rates('2025-06'))]).toEqual([
        ['b', { ratePaise: 700, rateBasisPoints: null }],
      ]);
    });

    it('uses the current rate of a site in its first month', async () => {
      const out = await rates('2026-07');
      expect(out.get('a')).toEqual({ ratePaise: 1500, rateBasisPoints: null });
      expect(out.get('b')).toEqual({ ratePaise: 900, rateBasisPoints: null });
      expect(out.has('c')).toBe(false);
    });

    it('is 422 when the earlier-rate history passes the cap', async () => {
      const s = setupFull({
        earlier: Array.from({ length: MAX_EARLIER_RATES + 1 }, () => ({
          siteKey: 'a',
          fromMonth: null,
          ratePaise: 1,
          rateBasisPoints: null,
        })),
      });
      await expect(
        s.service.ratesForMonth(CLIENT, '2026-07', s.db as never),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
    });

    it('returns an empty map for a client with no sites', async () => {
      const s = setupFull();
      const out = await s.service.ratesForMonth(
        CLIENT,
        '2026-07',
        s.db as never,
      );
      expect(out.size).toBe(0);
    });
  });
});

describe('ClientSiteBillingService.changes', () => {
  const pageQuery = { page: 2, pageSize: 10 } as never;

  it('is 404 for a client outside the caller scope, before the page query', async () => {
    const s = setupFull();
    s.db.client.findFirst.mockResolvedValue(null);
    await expect(
      s.service.changes(OWNER, CLIENT, pageQuery),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(s.db.clientSiteBillingChange.findMany).not.toHaveBeenCalled();
  });

  it('pages the client log newest first and sends rate starts as YYYY-MM', async () => {
    const s = setupFull();
    s.db.clientSiteBillingChange.findMany.mockResolvedValue([
      {
        id: 'c1',
        action: 'SITE_SET',
        site: 'Pune',
        fromRateFrom: day('2026-01-01'),
        toRateFrom: null,
        createdAt: new Date('2026-12-05T10:00:00.000Z'),
        changedBy: { id: 'u1', name: 'Deepa' },
      },
    ]);
    s.db.clientSiteBillingChange.count.mockResolvedValue(11);

    const page = await s.service.changes(OWNER, CLIENT, pageQuery);

    expect(s.db.clientSiteBillingChange.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { clientId: CLIENT },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: 10,
        take: 10,
      }),
    );
    expect(s.db.clientSiteBillingChange.count).toHaveBeenCalledWith({
      where: { clientId: CLIENT },
    });
    expect(page.total).toBe(11);
    expect(page.page).toBe(2);
    expect(page.items[0]).toMatchObject({
      fromRateFrom: '2026-01',
      toRateFrom: null,
      createdAt: '2026-12-05T10:00:00.000Z',
    });
  });
});

describe('ClientSiteBillingService rate edge cases', () => {
  const put = (
    s: ReturnType<typeof setupFull>,
    dto: Parameters<ClientSiteBillingService['set']>[2],
  ) => s.service.set(OWNER, CLIENT, dto, NOW);
  const earlierRow = (fromMonth: Date | null, ratePaise: number) => ({
    siteKey: 'pune',
    fromMonth,
    ratePaise,
    rateBasisPoints: null,
  });

  it('lets a rate start in any month when the only earlier row has no start month', async () => {
    const s = setupFull({
      mode: 'PER_SITE',
      model: 'PER_HEAD',
      sites: [
        site({
          site: 'Pune',
          siteKey: 'pune',
          ratePaise: 1000,
          rateFrom: day('2026-03-01'),
        }),
      ],
      earlier: [earlierRow(null, 800)],
    });
    await put(s, {
      mode: 'PER_SITE',
      sites: [{ site: 'Pune', ratePaise: 1500, rateFrom: '2026-01' }],
    });
    expect(s.db.clientBillingSite.upsert).toHaveBeenCalledTimes(1);
  });

  it('writes no earlier row when a site gets its first rate, and writes the SITE_SET row', async () => {
    const s = setupFull({
      mode: 'PER_SITE',
      model: 'PER_HEAD',
      sites: [site({ site: 'Pune', siteKey: 'pune' })],
    });
    await put(s, {
      mode: 'PER_SITE',
      sites: [{ site: 'Pune', ratePaise: 1500, rateFrom: '2026-07' }],
    });
    expect(s.db.clientSiteRate.create).not.toHaveBeenCalled();
    expect(s.db.clientBillingSite.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          ratePaise: 1500,
          rateFrom: day('2026-07-01'),
        }),
      }),
    );
    expect(s.db.clientSiteBillingChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'SITE_SET',
        fromRatePaise: null,
        toRatePaise: 1500,
        fromRateFrom: null,
        toRateFrom: day('2026-07-01'),
      }),
    });
  });

  it('keeps an earlier row with null amounts for a site that had a start month but no rate', async () => {
    const s = setupFull({
      mode: 'PER_SITE',
      model: 'PER_HEAD',
      sites: [
        site({
          site: 'Pune',
          siteKey: 'pune',
          rateFrom: day('2026-01-01'),
        }),
      ],
    });
    await put(s, {
      mode: 'PER_SITE',
      sites: [{ site: 'Pune', ratePaise: 1500, rateFrom: '2026-07' }],
    });
    expect(s.db.clientSiteRate.create).toHaveBeenCalledWith({
      data: {
        clientId: CLIENT,
        siteKey: 'pune',
        fromMonth: day('2026-01-01'),
        ratePaise: null,
        rateBasisPoints: null,
        createdById: OWNER.id,
      },
    });
  });

  it('moves the current rate start earlier without an earlier row (the old amount stays in the change log only)', async () => {
    const s = setupFull({
      mode: 'PER_SITE',
      model: 'PER_HEAD',
      sites: [
        site({
          site: 'Pune',
          siteKey: 'pune',
          ratePaise: 1000,
          rateFrom: day('2026-07-01'),
        }),
      ],
    });
    await put(s, {
      mode: 'PER_SITE',
      sites: [{ site: 'Pune', ratePaise: 1500, rateFrom: '2026-05' }],
    });
    expect(s.db.clientSiteRate.create).not.toHaveBeenCalled();
    expect(s.db.clientBillingSite.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          ratePaise: 1500,
          rateFrom: day('2026-05-01'),
        }),
      }),
    );
    expect(s.db.clientSiteBillingChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        fromRatePaise: 1000,
        toRatePaise: 1500,
        fromRateFrom: day('2026-07-01'),
        toRateFrom: day('2026-05-01'),
      }),
    });
  });

  it('removes a rate but keeps its start month, with no earlier row', async () => {
    const s = setupFull({
      mode: 'PER_SITE',
      model: 'PER_HEAD',
      sites: [
        site({
          site: 'Pune',
          siteKey: 'pune',
          ratePaise: 1000,
          rateFrom: day('2026-01-01'),
        }),
      ],
    });
    await put(s, { mode: 'PER_SITE', sites: [{ site: 'Pune' }] });
    expect(s.db.clientSiteRate.create).not.toHaveBeenCalled();
    expect(s.db.clientBillingSite.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          ratePaise: null,
          rateBasisPoints: null,
          rateFrom: day('2026-01-01'),
        }),
      }),
    );
  });

  it('keeps both of two earlier rows that began in the same month, in the stored order', async () => {
    const s = setupFull({
      mode: 'PER_SITE',
      sites: [site({ site: 'Pune', siteKey: 'pune' })],
      earlier: [
        earlierRow(day('2025-06-01'), 100),
        earlierRow(day('2025-06-01'), 200),
        earlierRow(day('2025-06-01'), 300),
        earlierRow(day('2025-01-01'), 50),
      ],
    });
    const res = await s.service.get(OWNER, CLIENT, NOW);
    expect(res.sites[0]?.earlierRates.map((e) => e.ratePaise)).toEqual([
      50, 100, 200, 300,
    ]);
  });

  it('ratesForMonth reads through the service client when none is passed', async () => {
    const s = setupFull({
      sites: [
        site({
          site: 'Pune',
          siteKey: 'pune',
          ratePaise: 900,
          rateFrom: day('2026-01-01'),
        }),
      ],
    });
    const out = await s.service.ratesForMonth(CLIENT, '2026-03');
    expect(s.db.clientBillingSite.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { clientId: CLIENT } }),
    );
    expect(out.get('pune')).toEqual({ ratePaise: 900, rateBasisPoints: null });
  });
});

describe('ClientSiteBillingService scope and paging edges', () => {
  it('get answers 404 for an out-of-scope client without reading fee terms or sites', async () => {
    const s = setupFull({ model: 'PER_HEAD' });
    s.db.client.findFirst.mockResolvedValue(null);
    await expect(s.service.get(OWNER, CLIENT, NOW)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(s.revisions.inForce).not.toHaveBeenCalled();
    expect(s.db.clientBillingSite.findMany).not.toHaveBeenCalled();
    expect(s.db.client.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: CLIENT }, { agencyId: BOOTSTRAP_AGENCY_ID }] },
      select: { id: true },
    });
  });

  it('changes returns an empty page past the end with the real total', async () => {
    const s = setupFull();
    s.db.clientSiteBillingChange.count.mockResolvedValue(11);
    const page = await s.service.changes(OWNER, CLIENT, {
      page: 9,
      pageSize: 10,
    } as never);
    expect(s.db.clientSiteBillingChange.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 80, take: 10 }),
    );
    expect(page).toEqual({ items: [], total: 11, page: 9, pageSize: 10 });
  });
});
