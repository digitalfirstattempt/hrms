import { BUILDER_COLUMNS, builderColumnsFor } from '@fa/shared';
import { BUILDER_DATASET_DEFS, offeredColumns } from './report-builder.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const boss = {
  id: 'boss-1',
  role: 'BOSS' as const,
  agencyId: AGENCY,
  reportsToId: null,
};
const manager = {
  id: 'mgr-1',
  role: 'MANAGER' as const,
  agencyId: AGENCY,
  reportsToId: 'boss-1',
};
const range = { from: '2026-11-01', to: '2026-11-30' };

// T-2423 (D-22407): the vendors dataset and its custom-field columns.
describe('report builder, vendors dataset', () => {
  const customField = { findMany: vi.fn() };
  const vendor = { findMany: vi.fn(), count: vi.fn() };

  beforeEach(() => {
    vi.clearAllMocks();
    customField.findMany.mockResolvedValue([
      { id: 'f-1', label: 'Region' },
      { id: 'f-2', label: 'Tags' },
    ]);
  });

  it('offers one cf:<id> column per live VENDOR field after the fixed ones', async () => {
    const cols = await offeredColumns(
      { customField } as never,
      boss,
      'VENDORS',
    );
    expect(cols.map((c) => c.key)).toEqual([
      ...BUILDER_COLUMNS.VENDORS.map((c) => c.key),
      'cf:f-1',
      'cf:f-2',
    ]);
    expect(customField.findMany.mock.calls[0][0].where).toEqual({
      agencyId: AGENCY,
      entity: 'VENDOR',
      archivedAt: null,
    });
  });

  it('does not offer a field hidden from the role', async () => {
    await offeredColumns({ customField } as never, manager, 'VENDORS');
    expect(customField.findMany.mock.calls[0][0].where).toEqual({
      agencyId: AGENCY,
      entity: 'VENDOR',
      archivedAt: null,
      NOT: { hiddenFromRoles: { has: 'MANAGER' } },
    });
  });

  it('offers only the fixed columns for a dataset with no custom fields', async () => {
    const cols = await offeredColumns(
      { customField } as never,
      boss,
      'INVOICES',
    );
    expect(cols).toEqual(builderColumnsFor('BOSS', 'INVOICES'));
    expect(customField.findMany).not.toHaveBeenCalled();
  });

  it('never offers contact, GSTIN or payout columns', () => {
    const keys = BUILDER_COLUMNS.VENDORS.map((c) => c.key.toLowerCase());
    for (const banned of ['phone', 'email', 'gst', 'payout', 'pan']) {
      expect(keys.some((k) => k.includes(banned))).toBe(false);
    }
  });

  it('counts and finds in the caller’s scope, live rows and window', async () => {
    const def = BUILDER_DATASET_DEFS.VENDORS;
    vendor.count.mockResolvedValue(1);
    await def.count({ vendor } as never, manager, range, '2026-11-29');
    const where = vendor.count.mock.calls[0][0].where;
    expect(where.AND[0]).toEqual({ ownerId: manager.id });
    expect(where.AND[1]).toEqual({ archivedAt: null });
    expect(where.AND[2]).toHaveProperty('createdAt');
  });

  it('boss sees the agency, the code search matches VEN-0007 and 7', async () => {
    const def = BUILDER_DATASET_DEFS.VENDORS;
    vendor.count.mockResolvedValue(0);
    await def.count({ vendor } as never, boss, { ...range, q: 'ven-0007' }, '');
    const where = vendor.count.mock.calls[0][0].where;
    expect(where.AND[0]).toEqual({ agencyId: AGENCY });
    expect(where.AND[3].OR).toEqual([
      { name: { contains: 'ven-0007', mode: 'insensitive' } },
      { code: 7 },
    ]);
  });

  it('writes each stored custom value as a cf:<id> cell next to the fixed cells', async () => {
    const def = BUILDER_DATASET_DEFS.VENDORS;
    vendor.findMany.mockResolvedValue([
      {
        id: 'v-1',
        code: 7,
        name: 'Deepa Staffing',
        city: 'Pune',
        status: 'ON_HOLD',
        createdAt: new Date('2026-11-05T12:00:00Z'),
        customFields: { 'f-1': 'West', 'f-2': ['a', 'b'], 'f-3': true },
        owner: { name: 'Deepa' },
      },
    ]);
    const [out] = await def.find(
      { vendor } as never,
      boss,
      range,
      { skip: 0, take: 20 } as never,
      '',
      false,
    );
    expect(out.values).toMatchObject({
      code: 'VEN-0007',
      name: 'Deepa Staffing',
      city: 'Pune',
      manager: 'Deepa',
      'cf:f-1': 'West',
      'cf:f-2': 'a, b',
      'cf:f-3': 'Yes',
    });
    expect(vendor.findMany.mock.calls[0][0]).toMatchObject({
      skip: 0,
      take: 20,
    });
  });
});
