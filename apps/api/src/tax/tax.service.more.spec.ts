import type { PrismaService } from '../prisma/prisma.service.js';
import { TaxService } from './tax.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const owner = { id: 'boss', role: 'BOSS' as const, agencyId: AGENCY };
const NOW = new Date('2026-11-13T06:00:00Z');

function setup() {
  const db = {
    $transaction: vi.fn(async (arg: Promise<unknown>[]) => Promise.all(arg)),
    user: { findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0) },
    taxChange: { findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0) },
  };
  return { service: new TaxService(db as unknown as PrismaService), db };
}

describe('people', () => {
  it('lists active people of the caller agency only, filtered by regime and by name or email when asked', async () => {
    const { service, db } = setup();
    await service.people(owner, { page: 1, pageSize: 10 } as never);
    expect(db.user.findMany.mock.calls[0][0].where).toEqual({ agencyId: AGENCY, archivedAt: null });
    await service.people(owner, { page: 1, pageSize: 10, regime: 'NEW', q: 'asha' } as never);
    const where = db.user.findMany.mock.calls[1][0].where;
    expect(where).toMatchObject({ agencyId: AGENCY, archivedAt: null, taxRegime: 'NEW' });
    expect(where.OR).toEqual([
      { name: { contains: 'asha', mode: 'insensitive' } },
      { email: { contains: 'asha', mode: 'insensitive' } },
    ]);
  });
});

describe('changes', () => {
  it("reads only changes made by the caller agency's people and shows rules for a CONFIG row and regimes for a person row", async () => {
    const { service, db } = setup();
    db.taxChange.findMany.mockResolvedValue([
      { id: 'c1', kind: 'CONFIG', regime: 'NEW', fromValue: null, toValue: { cessBasisPoints: 400 }, createdAt: NOW, changedBy: { id: 'boss', name: 'Owner' }, user: null },
      { id: 'c2', kind: 'CONFIG', regime: 'NEW', fromValue: { cessBasisPoints: 300, slabs: [] }, toValue: {}, createdAt: NOW, changedBy: { id: 'boss', name: 'Owner' }, user: null },
      { id: 'c3', kind: 'PERSON_REGIME', regime: null, fromValue: null, toValue: { regime: 'OLD' }, createdAt: NOW, changedBy: { id: 'boss', name: 'Owner' }, user: { id: 'u1', name: 'Deepa' } },
      { id: 'c4', kind: 'PERSON_REGIME', regime: null, fromValue: { regime: 'NEW' }, toValue: {}, createdAt: NOW, changedBy: { id: 'boss', name: 'Owner' }, user: { id: 'u1', name: 'Deepa' } },
    ]);
    const out = await service.changes(owner, { page: 1, pageSize: 10 } as never);
    expect(db.taxChange.findMany.mock.calls[0][0].where).toEqual({ changedBy: { agencyId: AGENCY } });
    const [first, second, third, fourth] = out.items;
    expect(first.fromRules).toBeNull();
    expect(first.toRules).toMatchObject({ cessBasisPoints: 400, slabs: [], standardDeductionPaise: 0 });
    expect(first.fromRegime).toBeNull();
    expect(second.fromRules).toMatchObject({ cessBasisPoints: 300 });
    expect(third).toMatchObject({ fromRules: null, toRules: null, fromRegime: null, toRegime: 'OLD', user: { name: 'Deepa' } });
    expect(fourth).toMatchObject({ fromRegime: 'NEW', toRegime: null });
    expect(first.createdAt).toBe(NOW.toISOString());
  });
});
