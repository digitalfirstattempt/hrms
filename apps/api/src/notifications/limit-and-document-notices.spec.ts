import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';

const created = vi.hoisted(() => vi.fn());
vi.mock('../common/create-notifications.js', () => ({ createNotifications: created }));

import { PlanLimitNoticesService, limitNoticeKey } from './plan-limit-notices.service.js';
import { VendorDocumentNoticesService, vendorDocumentMessage } from './vendor-document-notices.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const boss = { id: 'boss', role: 'BOSS' as const, agencyId: AGENCY };
const manager = { id: 'mgr', role: 'MANAGER' as const, agencyId: AGENCY };
const tl = { id: 'tl', role: 'TL' as const, agencyId: AGENCY };
// 13 Nov 2026, 11:30 in India.
const NOW = new Date('2026-11-13T06:00:00Z');

beforeEach(() => created.mockClear());

describe('PlanLimitNoticesService', () => {
  const snapshot = (used: Record<string, number>, limits: Record<string, number | null>) => ({
    limits: { seats: null, branches: null, storageBytes: null, aiCalls: null, apiCalls: null, ...limits },
    usage: { seats: 0, branches: 0, storageBytes: 0, aiCalls: 0, apiCalls: 0, ...used },
  });

  function setup(snap = snapshot({}, {})) {
    const limits = { snapshot: vi.fn().mockResolvedValue(snap) };
    const prisma = {};
    return { service: new PlanLimitNoticesService(limits as unknown as LimitsService, prisma as unknown as PrismaService), limits };
  }

  it('tells only the Owner and looks at nothing for anyone else', async () => {
    const { service, limits } = setup();
    await service.raiseFor(manager, NOW);
    await service.raiseFor(tl, NOW);
    expect(limits.snapshot).not.toHaveBeenCalled();
    expect(created).not.toHaveBeenCalled();
  });

  it('checks the caller own agency at most once a minute, however often the bell is polled', async () => {
    const { service, limits } = setup();
    await service.raiseFor(boss, NOW);
    await service.raiseFor(boss, new Date(NOW.getTime() + 59_000));
    expect(limits.snapshot).toHaveBeenCalledTimes(1);
    expect(limits.snapshot).toHaveBeenCalledWith(AGENCY, NOW);
    await service.raiseFor(boss, new Date(NOW.getTime() + 60_000));
    expect(limits.snapshot).toHaveBeenCalledTimes(2);
  });

  it('writes a notice once per limit, level and month for a limit at 80 percent and one at its cap, and none for a limit with room or no cap', async () => {
    const { service } = setup(snapshot({ seats: 8, branches: 3, aiCalls: 1 }, { seats: 10, branches: 3, aiCalls: 100 }));
    await service.raiseFor(boss, NOW);
    const [, rows, opts] = created.mock.calls[0];
    expect(opts).toEqual({ skipDuplicates: true });
    expect(rows.map((r: { documentKey: string }) => r.documentKey)).toEqual([limitNoticeKey('SEATS', 80, '2026-11'), limitNoticeKey('BRANCHES', 100, '2026-11')]);
    expect(rows[0]).toMatchObject({ userId: 'boss', kind: 'PLAN_LIMIT_NOTICE' });
    expect(limitNoticeKey('SEATS', 80, '2026-11')).toBe('limit:SEATS:80:2026-11');
  });

  it('passes an empty list when nothing is near a cap', async () => {
    const { service } = setup();
    await service.raiseFor(boss, NOW);
    expect(created.mock.calls[0][1]).toEqual([]);
  });
});

describe('VendorDocumentNoticesService', () => {
  function setup(rows: unknown[] = []) {
    const prisma = { $queryRaw: vi.fn().mockResolvedValue(rows) };
    return { service: new VendorDocumentNoticesService(prisma as unknown as PrismaService), prisma };
  }

  it('tells only an Owner or a Manager', async () => {
    const { service, prisma } = setup();
    await service.raiseFor(tl, NOW);
    await service.raiseFor({ id: 'r', role: 'RECRUITER', agencyId: AGENCY }, NOW);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('looks at most once a minute for a person', async () => {
    const { service, prisma } = setup();
    await service.raiseFor(manager, NOW);
    await service.raiseFor(manager, new Date(NOW.getTime() + 30_000));
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    await service.raiseFor(boss, NOW);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
  });

  it('writes one notice per due document keyed by document and review day, saying expired or due for re-verification', async () => {
    const { service } = setup([
      { id: 'd1', kind: 'GST', dueOn: new Date('2026-11-01T00:00:00Z'), expiresOn: new Date('2026-11-05T00:00:00Z'), name: 'Vend', code: 4 },
      { id: 'd2', kind: 'PAN', dueOn: new Date('2026-11-10T00:00:00Z'), expiresOn: null, name: 'Other', code: 12 },
    ]);
    await service.raiseFor(manager, NOW);
    const [, rows, opts] = created.mock.calls[0];
    expect(opts).toEqual({ skipDuplicates: true });
    expect(rows[0]).toMatchObject({ userId: 'mgr', kind: 'VENDOR_DOCUMENT_DUE', documentKey: 'd1:2026-11-01' });
    expect(rows[0].message).toContain('has expired.');
    expect(rows[0].message).toContain('Vend (VEN-0004)');
    expect(rows[1].message).toContain('is due for re-verification.');
    expect(rows[1].message).toContain('(VEN-0012)');
  });

  it('writes nothing when no document is due', async () => {
    const { service } = setup([]);
    await service.raiseFor(boss, NOW);
    expect(created.mock.calls[0][1]).toEqual([]);
  });

  it('words the notice for the two states', () => {
    expect(vendorDocumentMessage('GST certificate', 'V', 1, 'EXPIRED')).toBe('GST certificate of V (VEN-0001) has expired.');
    expect(vendorDocumentMessage('GST certificate', 'V', 1, 'DUE')).toBe('GST certificate of V (VEN-0001) is due for re-verification.');
  });
});
