import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { CommercialTerms } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ClientSiteBillingService } from './client-site-billing.service.js';
import type { FeeRevisionsService } from './fee-revisions.service.js';
import type { SetSiteBillingDto } from './dto/site-billing.dto.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const BOSS = {
  id: id(1),
  role: 'BOSS' as const,
  reportsToId: null,
  agencyId: id(900),
};
const CLIENT = id(10);
const NOW = new Date('2026-11-13T06:00:00Z');
const PAGE = { page: 1, pageSize: 10 } as never;

const terms = (model: CommercialTerms['model']) => ({
  terms: { model } as CommercialTerms,
});

const siteRow = (over: Record<string, unknown> = {}) => ({
  site: 'Pune Plant',
  siteKey: 'pune plant',
  costCentre: 'CC1',
  gstin: null,
  address: null,
  taxTreatment: 'STANDARD',
  ...over,
});

describe('ClientSiteBillingService', () => {
  let billing: Record<string, ReturnType<typeof vi.fn>>;
  let sites: Record<string, ReturnType<typeof vi.fn>>;
  let changes: Record<string, ReturnType<typeof vi.fn>>;
  let client: { findFirst: ReturnType<typeof vi.fn> };
  let revisions: { inForce: ReturnType<typeof vi.fn> };
  let service: ClientSiteBillingService;

  beforeEach(() => {
    billing = {
      findUnique: vi.fn().mockResolvedValue(null),
      upsert: vi.fn().mockResolvedValue({}),
    };
    sites = {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue(null),
      upsert: vi.fn().mockResolvedValue({}),
      delete: vi.fn().mockResolvedValue({}),
    };
    changes = {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue({}),
    };
    client = { findFirst: vi.fn().mockResolvedValue({ id: CLIENT }) };
    revisions = { inForce: vi.fn().mockResolvedValue(terms('PER_HEAD')) };
    const tx = {
      client,
      clientSiteBilling: billing,
      clientBillingSite: sites,
      clientSiteBillingChange: changes,
      $queryRaw: vi.fn().mockResolvedValue([{ id: CLIENT }]),
    };
    const prisma = {
      ...tx,
      $transaction: vi.fn((arg: unknown) =>
        typeof arg === 'function'
          ? arg(tx)
          : Promise.all(arg as Promise<unknown>[]),
      ),
    };
    service = new ClientSiteBillingService(
      prisma as unknown as PrismaService,
      revisions as unknown as FeeRevisionsService,
    );
  });

  describe('get', () => {
    it('is a 404 outside scope', async () => {
      client.findFirst.mockResolvedValue(null);
      await expect(service.get(BOSS, CLIENT, NOW)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('defaults to consolidated with no sites and no warning', async () => {
      revisions.inForce.mockResolvedValue(null);
      const out = await service.get(BOSS, CLIENT, NOW);
      expect(out).toEqual({
        mode: 'CONSOLIDATED',
        sites: [],
        updatedAt: null,
        updatedBy: null,
        warning: null,
      });
    });

    it('drops the internal key and warns when a retainer cannot be split', async () => {
      billing.findUnique.mockResolvedValue({
        mode: 'PER_SITE',
        updatedAt: new Date('2026-11-01T00:00:00Z'),
        updatedBy: { id: id(1), name: 'Deepa' },
      });
      sites.findMany.mockResolvedValue([siteRow()]);
      revisions.inForce.mockResolvedValue(terms('RETAINER'));
      const out = await service.get(BOSS, CLIENT, NOW);
      expect(out.sites[0]).not.toHaveProperty('siteKey');
      expect(out.updatedAt).toBe('2026-11-01T00:00:00.000Z');
      expect(out.warning).toMatch(/retainer/i);
    });
  });

  describe('set', () => {
    const body = (over: Partial<SetSiteBillingDto> = {}): SetSiteBillingDto =>
      ({
        mode: 'PER_SITE',
        sites: [{ site: 'Pune Plant', costCentre: 'CC1' }],
        ...over,
      }) as SetSiteBillingDto;

    it('refuses the same site twice whatever its capitals', async () => {
      await expect(
        service.set(
          BOSS,
          CLIENT,
          body({ sites: [{ site: 'Pune' }, { site: ' pune ' }] as never }),
          NOW,
        ),
      ).rejects.toThrow(/listed twice/);
    });

    it('is a 404 outside scope', async () => {
      client.findFirst.mockResolvedValue(null);
      await expect(
        service.set(BOSS, CLIENT, body(), NOW),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('refuses per-site billing on a retainer', async () => {
      revisions.inForce.mockResolvedValue(terms('RETAINER'));
      await expect(
        service.set(BOSS, CLIENT, body(), NOW),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuses a tax treatment on consolidated billing', async () => {
      await expect(
        service.set(
          BOSS,
          CLIENT,
          body({
            mode: 'CONSOLIDATED',
            sites: [{ site: 'Pune', taxTreatment: 'EXEMPT' }] as never,
          }),
          NOW,
        ),
      ).rejects.toThrow(/Tax treatments apply to per-site/);
    });

    it('sets the mode, adds the site and logs both', async () => {
      await service.set(BOSS, CLIENT, body(), NOW);
      const actions = changes.create.mock.calls.map(
        (c) => (c[0] as { data: { action: string } }).data.action,
      );
      expect(actions).toEqual(['MODE_SET', 'SITE_SET']);
      const upsert = sites.upsert.mock.calls[0]?.[0] as {
        create: Record<string, unknown>;
      };
      expect(upsert.create).toMatchObject({
        siteKey: 'pune plant',
        costCentre: 'CC1',
        gstin: null,
        taxTreatment: 'STANDARD',
      });
    });

    it('writes nothing when the mode and the site are unchanged', async () => {
      billing.findUnique.mockResolvedValue({
        mode: 'PER_SITE',
        updatedAt: new Date('2026-11-01T00:00:00Z'),
        updatedBy: null,
      });
      sites.findMany.mockResolvedValue([siteRow()]);
      await service.set(BOSS, CLIENT, body(), NOW);
      expect(billing.upsert).not.toHaveBeenCalled();
      expect(sites.upsert).not.toHaveBeenCalled();
      expect(changes.create).not.toHaveBeenCalled();
    });

    it('logs the old and new details of a changed site', async () => {
      billing.findUnique.mockResolvedValue({
        mode: 'PER_SITE',
        updatedAt: new Date('2026-11-01T00:00:00Z'),
        updatedBy: null,
      });
      sites.findMany.mockResolvedValue([siteRow()]);
      await service.set(
        BOSS,
        CLIENT,
        body({
          sites: [
            {
              site: 'Pune Plant',
              costCentre: 'CC2',
              gstin: '27ABCDE1234F1Z5',
              address: 'MIDC',
              taxTreatment: 'EXEMPT',
            },
          ] as never,
        }),
        NOW,
      );
      const log = changes.create.mock.calls[0]?.[0] as {
        data: Record<string, unknown>;
      };
      expect(log.data).toMatchObject({
        action: 'SITE_SET',
        fromCostCentre: 'CC1',
        toCostCentre: 'CC2',
        toGstin: '27ABCDE1234F1Z5',
        fromTaxTreatment: 'STANDARD',
        toTaxTreatment: 'EXEMPT',
      });
    });

    it('treats a site that differs only in its name spelling as changed', async () => {
      billing.findUnique.mockResolvedValue({
        mode: 'PER_SITE',
        updatedAt: new Date('2026-11-01T00:00:00Z'),
        updatedBy: null,
      });
      sites.findMany.mockResolvedValue([siteRow({ site: 'pune plant' })]);
      await service.set(BOSS, CLIENT, body(), NOW);
      expect(sites.upsert).toHaveBeenCalled();
    });

    it('removes a site that is no longer listed and logs it', async () => {
      billing.findUnique.mockResolvedValue({
        mode: 'PER_SITE',
        updatedAt: new Date('2026-11-01T00:00:00Z'),
        updatedBy: null,
      });
      sites.findMany.mockResolvedValue([
        siteRow(),
        siteRow({ site: 'Nagpur', siteKey: 'nagpur', costCentre: null }),
      ]);
      await service.set(BOSS, CLIENT, body(), NOW);
      expect(sites.delete).toHaveBeenCalledTimes(1);
      const log = changes.create.mock.calls[0]?.[0] as {
        data: { action: string; site: string; fromCostCentre: null };
      };
      expect(log.data).toMatchObject({
        action: 'SITE_REMOVED',
        site: 'Nagpur',
        fromCostCentre: null,
      });
    });

    it('accepts per-site billing when no fee model is known', async () => {
      revisions.inForce.mockResolvedValue(null);
      await expect(
        service.set(BOSS, CLIENT, body(), NOW),
      ).resolves.toBeDefined();
    });
  });

  describe('plain reads', () => {
    it('modeOf defaults to consolidated', async () => {
      expect(await service.modeOf(CLIENT)).toBe('CONSOLIDATED');
      billing.findUnique.mockResolvedValue({
        mode: 'PER_SITE',
        updatedAt: new Date('2026-11-01T00:00:00Z'),
        updatedBy: null,
      });
      expect(await service.modeOf(CLIENT)).toBe('PER_SITE');
    });

    it('detailsFor and allDetails read by key and client', async () => {
      sites.findUnique.mockResolvedValue(siteRow());
      expect((await service.detailsFor(CLIENT, 'pune plant'))?.site).toBe(
        'Pune Plant',
      );
      sites.findMany.mockResolvedValue([siteRow()]);
      expect(await service.allDetails(CLIENT)).toHaveLength(1);
    });
  });

  describe('changes', () => {
    it('is a 404 outside scope', async () => {
      client.findFirst.mockResolvedValue(null);
      await expect(service.changes(BOSS, CLIENT, PAGE)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('lists the log with ISO times', async () => {
      changes.findMany.mockResolvedValue([
        { id: id(70), createdAt: new Date('2026-11-01T00:00:00Z') },
      ]);
      changes.count.mockResolvedValue(1);
      const page = await service.changes(BOSS, CLIENT, PAGE);
      expect(page.items[0]?.createdAt).toBe('2026-11-01T00:00:00.000Z');
    });
  });
});
