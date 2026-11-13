import { NotFoundException } from '@nestjs/common';
import { VENDOR_ONBOARDING_STATES, VENDOR_VERIFICATION_STEPS, VENDOR_VERIFICATION_STEP_LABEL } from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';

const sqlMocks = vi.hoisted(() => ({ trackerCte: vi.fn(), vendorOnboardingState: vi.fn() }));
vi.mock('./vendor-onboarding.sql.js', () => sqlMocks);

import { VendorOnboardingService } from './vendor-onboarding.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const S0 = VENDOR_ONBOARDING_STATES[0];
const S1 = VENDOR_ONBOARDING_STATES[1];
const SLAST = VENDOR_ONBOARDING_STATES[VENDOR_ONBOARDING_STATES.length - 1];
const mgr = { id: 'mgr', role: 'MANAGER' as const, agencyId: AGENCY };
const NOW = new Date('2026-11-13T06:00:00Z');

beforeEach(() => {
  sqlMocks.trackerCte.mockReturnValue(Prisma.sql`WITH tracker AS (SELECT 1)`);
  sqlMocks.vendorOnboardingState.mockResolvedValue('IN_REVIEW');
});

function setup() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    vendor: { findFirst: vi.fn() },
    vendorDocumentRequest: { groupBy: vi.fn().mockResolvedValue([]) },
    vendorVerificationEvent: { findFirst: vi.fn().mockResolvedValue(null) },
  };
  const db = {
    $transaction: vi.fn(async (arg: unknown) => (typeof arg === 'function' ? (arg as (t: unknown) => unknown)(tx) : Promise.all(arg as Promise<unknown>[]))),
    $queryRaw: vi.fn(),
  };
  return { service: new VendorOnboardingService(db as unknown as PrismaService), db, tx };
}

describe('list', () => {
  const row = (over: Record<string, unknown> = {}) => ({ kind: 'VENDOR', id: 'v1', code: 1, name: 'Vend', city: 'Pune', vendorType: 'AGENCY', state: 'IN_REVIEW', ownerName: 'Deepa', startedAt: NOW, vendorStatus: 'ACTIVE', waitingOnVendor: 0, ...over });

  it('counts every state, defaulting an absent one to zero, and totals them when no state is chosen', async () => {
    const { service, db } = setup();
    db.$queryRaw.mockResolvedValueOnce([row()]).mockResolvedValueOnce([{ state: S0, count: 3 }, { state: S1, count: 2 }]);
    const out = await service.list(mgr, { page: 1, pageSize: 10 } as never);
    expect(out.counts.map((c) => c.state)).toEqual([...VENDOR_ONBOARDING_STATES]);
    expect(out.counts.find((c) => c.state === SLAST)?.count).toBe(0);
    expect(out.total).toBe(5);
    expect(out.items[0].startedAt).toBe(NOW.toISOString());
    expect(sqlMocks.trackerCte).toHaveBeenCalledWith(mgr, expect.any(Date));
  });

  it('with a state filter the total is that state count, and zero when nobody is in it', async () => {
    const { service, db } = setup();
    db.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([{ state: S0, count: 3 }]);
    expect((await service.list(mgr, { page: 1, pageSize: 10, state: S0 } as never)).total).toBe(3);
    db.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    expect((await service.list(mgr, { page: 1, pageSize: 10, state: SLAST } as never)).total).toBe(0);
  });

  it('searches name and city with an escaped contains pattern, and pages by offset', async () => {
    const { service, db } = setup();
    db.$queryRaw.mockResolvedValue([]);
    await service.list(mgr, { page: 3, pageSize: 20, q: '100%_x' } as never);
    const first = db.$queryRaw.mock.calls[0][0] as Prisma.Sql;
    expect(first.values).toContain(20);
    expect(first.values).toContain(40);
    expect(first.values.some((v: unknown) => typeof v === 'string' && v.includes('100'))).toBe(true);
    const plain = setup();
    plain.db.$queryRaw.mockResolvedValue([]);
    await plain.service.list(mgr, { page: 1, pageSize: 10 } as never);
    expect((plain.db.$queryRaw.mock.calls[0][0] as Prisma.Sql).sql).not.toContain('ILIKE');
  });
});

describe('detail', () => {
  const vendor = (over: Record<string, unknown> = {}) => ({
    id: 'v1', code: 4, name: 'Vend', city: null, vendorType: 'AGENCY', status: 'ACTIVE', archivedAt: null, createdAt: new Date('2026-10-01T00:00:00Z'),
    owner: { name: 'Deepa' }, draft: null, verificationSteps: [{ step: VENDOR_VERIFICATION_STEPS[0], status: 'VERIFIED' }], ...over,
  });

  it('is 404 for a vendor outside the caller scope and for one the tracker cannot place', async () => {
    const a = setup();
    a.tx.vendor.findFirst.mockResolvedValue(null);
    await expect(a.service.detail(mgr, 'v1')).rejects.toThrow('This vendor was not found.');
    const b = setup();
    b.tx.vendor.findFirst.mockResolvedValue(vendor());
    sqlMocks.vendorOnboardingState.mockResolvedValue(null);
    await expect(b.service.detail(mgr, 'v1')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('shows the start from the draft, every step with PENDING for ones not reviewed yet, and the counts of open document requests', async () => {
    const { service, tx } = setup();
    tx.vendor.findFirst.mockResolvedValue(vendor({ draft: { createdAt: new Date('2026-09-20T00:00:00Z') } }));
    tx.vendorDocumentRequest.groupBy.mockResolvedValue([{ status: 'REQUESTED', _count: { _all: 2 } }, { status: 'SUBMITTED', _count: { _all: 1 } }]);
    tx.vendorVerificationEvent.findFirst.mockResolvedValue({ createdAt: new Date('2026-10-02T00:00:00Z') });
    const out = await service.detail(mgr, 'v1');
    expect(out.startedAt).toBe('2026-09-20T00:00:00.000Z');
    expect(out.submittedAt).toBe('2026-10-02T00:00:00.000Z');
    expect(out.decidedAt).toBeNull();
    expect(out.steps).toHaveLength(VENDOR_VERIFICATION_STEPS.length);
    expect(out.steps[0].status).toBe('VERIFIED');
    expect(out.steps[1].status).toBe('PENDING');
    expect(out.openRequests).toEqual({ requested: 2, submitted: 1, correctionNeeded: 0 });
    expect(out).toMatchObject({ archived: false, ownerName: 'Deepa' });
  });

  it('falls back to the vendor creation day when there is no draft or submission event, and reports archived vendors as archived', async () => {
    const { service, tx } = setup();
    tx.vendor.findFirst.mockResolvedValue(vendor({ archivedAt: NOW }));
    const out = await service.detail(mgr, 'v1');
    expect(out.startedAt).toBe('2026-10-01T00:00:00.000Z');
    expect(out.submittedAt).toBe('2026-10-01T00:00:00.000Z');
    expect(out.archived).toBe(true);
  });

  it('reads the decision time for an approved or rejected vendor only', async () => {
    const { service, tx } = setup();
    tx.vendor.findFirst.mockResolvedValue(vendor());
    sqlMocks.vendorOnboardingState.mockResolvedValue('APPROVED');
    tx.vendorVerificationEvent.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ createdAt: NOW });
    const out = await service.detail(mgr, 'v1');
    expect(out.decidedAt).toBe(NOW.toISOString());
    expect(tx.vendorVerificationEvent.findFirst.mock.calls[1][0].where).toEqual({ vendorId: 'v1', kind: 'APPROVED' });
  });
});

describe('timeline', () => {
  const t = (over: Record<string, unknown>) => ({ source: 'REVIEW', id: 'e1', at: NOW, raw: 'STARTED', subject: null, note: null, actorName: 'Deepa', ...over });

  it('is 404 for a vendor outside the caller scope before any union is read', async () => {
    const { service, tx } = setup();
    tx.vendor.findFirst.mockResolvedValue(null);
    await expect(service.timeline(mgr, 'v1', { page: 1, pageSize: 10 } as never)).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('maps each source to its timeline kind, shows step labels for review rows, and pages by offset', async () => {
    const { service, tx } = setup();
    tx.vendor.findFirst.mockResolvedValue({ id: 'v1' });
    tx.$queryRaw
      .mockResolvedValueOnce([
        t({ source: 'DRAFT', id: 'd', raw: 'STARTED' }),
        t({ id: 'r1', raw: 'STARTED' }),
        t({ id: 'r2', raw: 'STEP_VERIFIED', subject: VENDOR_VERIFICATION_STEPS[0] }),
        t({ id: 'r3', raw: 'APPROVED', subject: 'not-a-step' }),
        t({ source: 'DOCUMENT', id: 'c1', raw: 'RESUBMITTED', subject: 'PAN card' }),
        t({ source: 'DOCUMENT', id: 'c2', raw: 'CORRECTION_REQUESTED', subject: 'PAN card' }),
        t({ source: 'STATUS', id: 's1', raw: 'SUSPENDED' }),
        t({ source: 'STATUS', id: 's2', raw: 'REINSTATED', actorName: null }),
      ])
      .mockResolvedValueOnce([{ total: 8 }]);
    const out = await service.timeline(mgr, 'v1', { page: 2, pageSize: 8 } as never);
    expect(out.items.map((i) => i.kind)).toEqual(['DRAFT_STARTED', 'VERIFICATION_STARTED', 'STEP_VERIFIED', 'APPROVED', 'DOCUMENT_SENT', 'CORRECTION_ASKED', 'SUSPENDED', 'REINSTATED']);
    expect(out.items[2].subject).toBe(VENDOR_VERIFICATION_STEP_LABEL[VENDOR_VERIFICATION_STEPS[0]]);
    expect(out.items[3].subject).toBe('not-a-step');
    expect(out.items[4].subject).toBe('PAN card');
    expect(out.items[7].actorName).toBeNull();
    expect(out.total).toBe(8);
    expect((tx.$queryRaw.mock.calls[0][0] as Prisma.Sql).values).toContain(8);
  });

  it('a kind the maps do not know is a bug and fails loudly, never a silently skipped row', async () => {
    const { service, tx } = setup();
    tx.vendor.findFirst.mockResolvedValue({ id: 'v1' });
    tx.$queryRaw.mockResolvedValueOnce([t({ raw: 'MYSTERY' })]).mockResolvedValueOnce([{ total: 1 }]);
    await expect(service.timeline(mgr, 'v1', { page: 1, pageSize: 10 } as never)).rejects.toThrow('Unknown review kind');
    tx.$queryRaw.mockResolvedValueOnce([t({ source: 'DOCUMENT', raw: 'X' })]).mockResolvedValueOnce([]);
    await expect(service.timeline(mgr, 'v1', { page: 1, pageSize: 10 } as never)).rejects.toThrow('Unknown document kind');
    tx.$queryRaw.mockResolvedValueOnce([t({ source: 'STATUS', raw: 'X' })]).mockResolvedValueOnce([]);
    await expect(service.timeline(mgr, 'v1', { page: 1, pageSize: 10 } as never)).rejects.toThrow('Unknown status kind');
  });

  it('a total that cannot be read is zero', async () => {
    const { service, tx } = setup();
    tx.vendor.findFirst.mockResolvedValue({ id: 'v1' });
    tx.$queryRaw.mockResolvedValue([]);
    expect((await service.timeline(mgr, 'v1', { page: 1, pageSize: 10 } as never)).total).toBe(0);
  });
});
