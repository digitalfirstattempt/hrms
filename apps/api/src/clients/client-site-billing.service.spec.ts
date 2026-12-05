import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  GSTIN_CHECKSUM_MESSAGE,
  GSTIN_STATE_MESSAGE,
  gstinCheckChar,
} from '@fa/shared';
import { BOOTSTRAP_AGENCY_ID } from '../common/agency.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  ClientSiteBillingService,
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
