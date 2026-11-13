import { ConflictException, NotFoundException } from '@nestjs/common';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { VendorPerformanceService } from '../vendors/vendor-performance.service.js';

const scores = vi.hoisted(() => vi.fn());
vi.mock('../vendors/vendor-performance.service.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../vendors/vendor-performance.service.js')>()),
  vendorScores: scores,
}));

import {
  PUBLICATION_CHANGED_REASON,
  clearOverridesOnPublication,
} from './clear-overrides.js';
import { VendorVisibilityService } from './vendor-visibility.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const manager = { id: 'mgr', role: 'MANAGER' as const, reportsToId: 'boss', agencyId: AGENCY };
const vendor = { id: 'v1', agencyId: AGENCY, verificationStatus: 'APPROVED' as const };
const NOW = new Date('2026-11-13T06:00:00Z');

const ON = { enabled: true, headStartHours: 24, minSuccessPercent: 50, minSupplied: 5 };
const OFF = { ...ON, enabled: false };

function settingsFor(rule: typeof ON) {
  return { get: vi.fn(async (key: string) => ({ 'vendorVisibility.enabled': rule.enabled, 'vendorVisibility.headStartHours': rule.headStartHours, 'vendorVisibility.minSuccessPercent': rule.minSuccessPercent, 'vendorVisibility.minSupplied': rule.minSupplied })[key]) };
}

const override = (over: Record<string, unknown> = {}) => ({
  vendorId: 'v1', mode: 'SHOW', reason: 'priority', createdAt: NOW, vendor: { code: 4, name: 'Vend' }, createdBy: { name: 'Deepa' }, ...over,
});

function setup(rule = ON) {
  const tx = {
    $queryRaw: vi.fn(),
    requirement: { findFirst: vi.fn().mockResolvedValue({ id: 'j1', publishedToVendors: true, publishedAt: NOW }) },
    vendor: { findFirst: vi.fn().mockResolvedValue({ id: 'v1' }) },
    vendorVisibilityOverride: {
      findFirst: vi.fn().mockResolvedValue(null), findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0),
      update: vi.fn(), create: vi.fn(), delete: vi.fn(),
    },
    vendorVisibilityChange: { create: vi.fn() },
  };
  const db = {
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    requirement: { findFirst: vi.fn().mockResolvedValue({ id: 'j1' }), findMany: vi.fn().mockResolvedValue([]) },
  };
  const settings = settingsFor(rule);
  const performance = { list: vi.fn() };
  const service = new VendorVisibilityService(db as unknown as PrismaService, settings as unknown as AppSettingsService, performance as unknown as VendorPerformanceService);
  return { service, db, tx, settings, performance };
}

beforeEach(() => {
  vi.clearAllMocks();
  scores.mockResolvedValue(new Map());
});

describe('rule and accessFor', () => {
  it("reads the agency's own four settings", async () => {
    const { service, settings } = setup();
    expect(await service.rule(AGENCY)).toEqual(ON);
    expect(settings.get).toHaveBeenCalledWith('vendorVisibility.enabled', AGENCY);
  });

  it('gives no window and reads no score while the rule is off', async () => {
    const { service } = setup(OFF);
    expect(await service.accessFor(vendor, NOW)).toEqual({ cutoff: null });
    expect(scores).not.toHaveBeenCalled();
  });

  it('gives a vendor with no history the standard window and a strong vendor the priority treatment', async () => {
    const { service } = setup();
    const standard = await service.accessFor(vendor, NOW);
    expect(standard.cutoff).toBeInstanceOf(Date);
    expect(standard.cutoff?.getTime()).toBe(NOW.getTime() - 24 * 3_600_000);
    scores.mockResolvedValue(new Map([['v1', { supplied: 10, placed: 8, successPercent: 80 }]]));
    expect(await service.accessFor(vendor, NOW)).toEqual({ cutoff: null });
  });

  it('builds the visible where through the one door', async () => {
    const { service } = setup(OFF);
    const where = await service.visibleWhere(vendor);
    expect(JSON.stringify(where)).toContain('OPEN');
    expect(JSON.stringify(await service.visibleWhere({ ...vendor, verificationStatus: 'REJECTED' }))).toContain('"in":[]');
  });
});

describe('cannotSee', () => {
  it('names nobody for no vendors, reading nothing', async () => {
    const { service, db } = setup();
    expect(await service.cannotSee('j1', [])).toEqual(new Set());
    expect(db.requirement.findFirst).not.toHaveBeenCalled();
  });

  it('returns the vendors whose visibility query finds nothing, using the owning agency rule', async () => {
    const { service, db, settings } = setup(OFF);
    db.requirement.findFirst.mockResolvedValueOnce({ id: 'j1' }).mockResolvedValueOnce(null);
    const out = await service.cannotSee('j1', [vendor, { ...vendor, id: 'v2' }]);
    expect(out).toEqual(new Set(['v2']));
    expect(settings.get).toHaveBeenCalledWith('vendorVisibility.enabled', AGENCY);
    expect(scores).not.toHaveBeenCalled();
  });

  it('reads the scores of all the vendors at once when the rule is on', async () => {
    const { service, db } = setup();
    db.requirement.findFirst.mockResolvedValue({ id: 'j1' });
    await service.cannotSee('j1', [vendor, { ...vendor, id: 'v2' }]);
    expect(scores).toHaveBeenCalledWith(expect.anything(), ['v1', 'v2']);
  });
});

describe('heldJobIds', () => {
  it('is empty for no jobs, without a query', async () => {
    const { service, db } = setup(OFF);
    expect(await service.heldJobIds(vendor, [])).toEqual(new Set());
    expect(db.requirement.findMany).not.toHaveBeenCalled();
  });

  it('is the jobs shared with the vendor and open that the rule hides now, and not a job that is simply closed or not shared', async () => {
    const { service, db } = setup(OFF);
    db.requirement.findMany.mockResolvedValueOnce([{ id: 'a' }, { id: 'b' }]).mockResolvedValueOnce([{ id: 'a' }]);
    expect(await service.heldJobIds(vendor, ['a', 'b', 'c'])).toEqual(new Set(['b']));
  });
});

describe('ranking', () => {
  it('ranks by position in the page order (never shared), with each vendor tier under the rule', async () => {
    const { service, performance } = setup();
    performance.list.mockResolvedValue({
      items: [
        { id: 'v1', code: 1, name: 'A', supplied: 10, placed: 8, successPercent: 80 },
        { id: 'v2', code: 2, name: 'B', supplied: 10, placed: 8, successPercent: 80 },
        { id: 'v3', code: 3, name: 'C', supplied: 1, placed: 0, successPercent: 0 },
      ],
      total: 13, page: 2, pageSize: 10,
    });
    const out = await service.ranking(manager, { page: 2, pageSize: 10, q: 'a' } as never);
    expect(performance.list.mock.calls[0][1]).toMatchObject({ page: 2, pageSize: 10, q: 'a', sort: '-successPercent' });
    expect(out.items.map((i) => i.rank)).toEqual([11, 12, 13]);
    expect(out.items[0].tier).not.toBe(out.items[2].tier);
    expect(out).toMatchObject({ total: 13, rule: ON });
  });
});

describe('forJob', () => {
  const q = { page: 1, pageSize: 10 } as never;

  it('is 404 for a job outside the caller scope', async () => {
    const { service, tx } = setup();
    tx.requirement.findFirst.mockResolvedValue(null);
    await expect(service.forJob(manager, 'j1', q)).rejects.toThrow('This requirement was not found.');
  });

  it('shows the rule, the standard-vendor start time, the job-wide override and the per-vendor ones', async () => {
    const { service, tx } = setup();
    tx.vendorVisibilityOverride.findFirst.mockResolvedValue(override({ vendorId: null, vendor: null }));
    tx.vendorVisibilityOverride.findMany.mockResolvedValue([override()]);
    tx.vendorVisibilityOverride.count.mockResolvedValue(1);
    const out = await service.forJob(manager, 'j1', q);
    expect(out.standardFromAt).toBe(new Date(NOW.getTime() + 24 * 3_600_000).toISOString());
    expect(out.jobOverride).toMatchObject({ vendorId: null, vendorCode: null, vendorName: null, setByName: 'Deepa' });
    expect(out.items[0]).toMatchObject({ vendorCode: 4, vendorName: 'Vend', setAt: NOW.toISOString() });
    expect(out).toMatchObject({ published: true, publishedAt: NOW.toISOString(), total: 1 });
  });

  it('has no standard start time for an unpublished job, a job with no publish time or a rule that is off', async () => {
    const a = setup();
    a.tx.requirement.findFirst.mockResolvedValue({ id: 'j1', publishedToVendors: false, publishedAt: null });
    const out = await a.service.forJob(manager, 'j1', q);
    expect(out).toMatchObject({ standardFromAt: null, publishedAt: null, published: false, jobOverride: null });
    const b = setup(OFF);
    expect((await b.service.forJob(manager, 'j1', q)).standardFromAt).toBeNull();
  });
});

describe('set', () => {
  const dto = { vendorId: 'v1', mode: 'SHOW', reason: 'priority' } as never;

  it('is 404 for a job outside scope, 409 for a job not published, 404 for a vendor outside scope', async () => {
    const a = setup();
    a.tx.requirement.findFirst.mockResolvedValue(null);
    await expect(a.service.set(manager, 'j1', dto)).rejects.toBeInstanceOf(NotFoundException);
    const b = setup();
    b.tx.requirement.findFirst.mockResolvedValueOnce({ id: 'j1' }).mockResolvedValueOnce(null);
    await expect(b.service.set(manager, 'j1', dto)).rejects.toThrow('Publish it first.');
    const c = setup();
    c.tx.vendor.findFirst.mockResolvedValue(null);
    await expect(c.service.set(manager, 'j1', dto)).rejects.toThrow('This vendor was not found.');
    expect(c.tx.vendorVisibilityOverride.create).not.toHaveBeenCalled();
  });

  it('locks the job row and checks the vendor is live and in the caller scope', async () => {
    const { service, tx } = setup();
    await service.set(manager, 'j1', dto);
    expect(tx.$queryRaw).toHaveBeenCalledOnce();
    expect(tx.vendor.findFirst.mock.calls[0][0].where.AND[2]).toEqual({ archivedAt: null });
  });

  it('creates an override with the caller and logs a change from nothing', async () => {
    const { service, tx } = setup();
    await service.set(manager, 'j1', dto);
    expect(tx.vendorVisibilityOverride.create.mock.calls[0][0].data).toEqual({ requirementId: 'j1', vendorId: 'v1', mode: 'SHOW', reason: 'priority', createdById: 'mgr' });
    expect(tx.vendorVisibilityChange.create.mock.calls[0][0].data).toMatchObject({ fromMode: null, toMode: 'SHOW', changedById: 'mgr', vendorId: 'v1' });
  });

  it('changes an existing override and logs the from and to, and refuses a no-op', async () => {
    const a = setup();
    a.tx.vendorVisibilityOverride.findFirst.mockResolvedValueOnce({ id: 'o1', mode: 'HOLD' });
    await a.service.set(manager, 'j1', dto);
    expect(a.tx.vendorVisibilityOverride.update).toHaveBeenCalledWith({ where: { id: 'o1' }, data: { mode: 'SHOW', reason: 'priority', createdById: 'mgr' } });
    expect(a.tx.vendorVisibilityChange.create.mock.calls[0][0].data).toMatchObject({ fromMode: 'HOLD', toMode: 'SHOW' });
    const b = setup();
    b.tx.vendorVisibilityOverride.findFirst.mockResolvedValueOnce({ id: 'o1', mode: 'SHOW' });
    await expect(b.service.set(manager, 'j1', dto)).rejects.toThrow('already in place');
    expect(b.tx.vendorVisibilityChange.create).not.toHaveBeenCalled();
  });

  it('sets a job-wide override with no vendor and skips the vendor check', async () => {
    const { service, tx } = setup();
    await service.set(manager, 'j1', { mode: 'HOLD', reason: 'not yet' } as never);
    expect(tx.vendor.findFirst).not.toHaveBeenCalled();
    expect(tx.vendorVisibilityOverride.create.mock.calls[0][0].data.vendorId).toBeNull();
  });
});

describe('clear', () => {
  it('removes the override and logs it ending, 409 when there is none', async () => {
    const a = setup();
    a.tx.vendorVisibilityOverride.findFirst.mockResolvedValueOnce({ id: 'o1', mode: 'HOLD' });
    await a.service.clear(manager, 'j1', { vendorId: 'v1', reason: 'done' } as never);
    expect(a.tx.vendorVisibilityOverride.delete).toHaveBeenCalledWith({ where: { id: 'o1' } });
    expect(a.tx.vendorVisibilityChange.create.mock.calls[0][0].data).toMatchObject({ fromMode: 'HOLD', toMode: null, reason: 'done' });
    const b = setup();
    await expect(b.service.clear(manager, 'j1', { reason: 'x' } as never)).rejects.toBeInstanceOf(ConflictException);
    expect(b.tx.vendorVisibilityOverride.delete).not.toHaveBeenCalled();
  });
});

describe('clearOverridesOnPublication', () => {
  it('ends every override of the job and logs each as ended by the publication change', async () => {
    const tx = {
      vendorVisibilityOverride: { findMany: vi.fn().mockResolvedValue([{ id: 'o1', vendorId: 'v1', mode: 'SHOW' }, { id: 'o2', vendorId: null, mode: 'HOLD' }]), deleteMany: vi.fn() },
      vendorVisibilityChange: { createMany: vi.fn() },
    };
    await clearOverridesOnPublication(tx as never, 'j1', 'u1');
    expect(tx.vendorVisibilityOverride.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['o1', 'o2'] } } });
    expect(tx.vendorVisibilityChange.createMany.mock.calls[0][0].data).toEqual([
      { requirementId: 'j1', vendorId: 'v1', fromMode: 'SHOW', toMode: null, reason: PUBLICATION_CHANGED_REASON, changedById: 'u1' },
      { requirementId: 'j1', vendorId: null, fromMode: 'HOLD', toMode: null, reason: PUBLICATION_CHANGED_REASON, changedById: 'u1' },
    ]);
  });

  it('writes nothing when the job has no override', async () => {
    const tx = { vendorVisibilityOverride: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() }, vendorVisibilityChange: { createMany: vi.fn() } };
    await clearOverridesOnPublication(tx as never, 'j1', 'u1');
    expect(tx.vendorVisibilityOverride.deleteMany).not.toHaveBeenCalled();
    expect(tx.vendorVisibilityChange.createMany).not.toHaveBeenCalled();
  });
});
