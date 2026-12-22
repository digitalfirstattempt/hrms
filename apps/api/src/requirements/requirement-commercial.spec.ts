import { Prisma } from '../generated/prisma/client.js';
import type { FeeSlab, Role } from '@fa/shared';
import { createNotifications } from '../common/create-notifications.js';
import {
  askOverrideApproval,
  cleanSlabs,
  hasOverride,
  heldFeeReason,
  namesFee,
  overrideOf,
  recordOverrideStep,
  sameOverride,
  slabsError,
  slabsJson,
  statusAfterEdit,
  type FeeOverride,
} from './requirement-commercial.js';

vi.mock('../common/create-notifications.js', () => ({
  createNotifications: vi.fn(),
}));

const AGENCY = '00000000-0000-4000-8000-000000000001';
const REQ = '8a1f3c5e-2b4d-4e6f-9a8b-0c1d2e3f4a5b';
const band = (
  upToCtcPaise: number | null,
  flatPaise: number | null,
  basisPoints: number | null,
): FeeSlab => ({ upToCtcPaise, flatPaise, basisPoints });
const none: FeeOverride = {
  feePaise: null,
  feePercentBp: null,
  feeCtcBasis: null,
  feeSlabs: null,
  paymentTermsDays: null,
};
const withFee = (extra: Partial<FeeOverride> = {}): FeeOverride => ({
  ...none,
  feePaise: 50000,
  ...extra,
});

describe('sameOverride', () => {
  it('treats equal overrides as the same whatever the band key order', () => {
    const a = withFee({
      feeCtcBasis: 'ANNUAL_CTC',
      paymentTermsDays: 30,
      feeSlabs: [band(1000000, null, 500)],
    });
    const reordered = {
      basisPoints: 500,
      flatPaise: null,
      upToCtcPaise: 1000000,
    } as FeeSlab;
    const b = { ...a, feeSlabs: [reordered] };
    expect(sameOverride(a, b)).toBe(true);
  });

  it.each<[string, Partial<FeeOverride>]>([
    ['feePaise', { feePaise: 1 }],
    ['feePercentBp', { feePercentBp: 500 }],
    ['feeCtcBasis', { feeCtcBasis: 'ANNUAL_CTC' }],
    ['paymentTermsDays', { paymentTermsDays: 45 }],
    ['slab count', { feeSlabs: [band(1, null, 1), band(2, null, 2)] }],
    ['a band value', { feeSlabs: [band(1, null, 2)] }],
  ])('reports different when %s differs', (_name, change) => {
    const a = withFee({ feeSlabs: [band(1, null, 1)] });
    expect(sameOverride(a, { ...a, ...change })).toBe(false);
  });

  it('reads null slabs and an empty list as the same', () => {
    expect(
      sameOverride(withFee({ feeSlabs: null }), withFee({ feeSlabs: [] })),
    ).toBe(true);
  });

  it('reads no slabs and one band as different, in both directions', () => {
    const one = withFee({ feeSlabs: [band(1, null, 1)] });
    expect(sameOverride(withFee({ feeSlabs: null }), one)).toBe(false);
    expect(sameOverride(one, withFee({ feeSlabs: null }))).toBe(false);
  });

  it('treats a null band field and a missing band field as different', () => {
    const a = withFee({ feeSlabs: [band(1, null, null)] });
    const missing = { upToCtcPaise: 1, flatPaise: null } as unknown as FeeSlab;
    expect(sameOverride(a, withFee({ feeSlabs: [missing] }))).toBe(false);
  });
});

describe('hasOverride', () => {
  it('is false for all-null and for null or empty slabs', () => {
    expect(hasOverride(none)).toBe(false);
    expect(hasOverride({ ...none, feeSlabs: [] })).toBe(false);
  });

  it.each<[string, Partial<FeeOverride>]>([
    ['one slab', { feeSlabs: [band(1, null, 1)] }],
    ['only the basis', { feeCtcBasis: 'ANNUAL_CTC' }],
    ['payment terms of 0 days', { paymentTermsDays: 0 }],
    ['a percent of 0', { feePercentBp: 0 }],
    ['a flat fee of 0', { feePaise: 0 }],
  ])('is true with %s', (_name, change) => {
    expect(hasOverride({ ...none, ...change })).toBe(true);
  });
});

describe('cleanSlabs', () => {
  it('passes undefined through (no change)', () => {
    expect(cleanSlabs(undefined)).toBeUndefined();
  });

  it('turns null and an empty list into null', () => {
    expect(cleanSlabs(null)).toBeNull();
    expect(cleanSlabs([])).toBeNull();
  });

  it('fills missing band fields with null and keeps zeros', () => {
    const sent = [
      { flatPaise: 5 } as unknown as FeeSlab,
      { upToCtcPaise: 0, flatPaise: 0, basisPoints: 0 },
    ];
    expect(cleanSlabs(sent)).toEqual([
      { upToCtcPaise: null, flatPaise: 5, basisPoints: null },
      { upToCtcPaise: 0, flatPaise: 0, basisPoints: 0 },
    ]);
  });

  it('keeps a band field that is present and null as null', () => {
    expect(cleanSlabs([band(null, 5, null)])).toEqual([
      { upToCtcPaise: null, flatPaise: 5, basisPoints: null },
    ]);
  });

  it('copies the bands instead of returning the same objects', () => {
    const sent = [band(1, null, 1)];
    const out = cleanSlabs(sent);
    expect(out?.[0]).not.toBe(sent[0]);
  });
});

describe('slabsError', () => {
  it('is null for no slabs', () => {
    expect(slabsError(null)).toBeNull();
    expect(slabsError(undefined)).toBeNull();
  });

  it('is null for a priceable list', () => {
    expect(slabsError([band(null, 50000, null)])).toBeNull();
  });

  it('gives the sentence of a list that cannot price a fee', () => {
    const error = slabsError([band(1000000, null, null)]);
    expect(typeof error).toBe('string');
    expect(error?.length).toBeGreaterThan(0);
  });
});

describe('slabsJson', () => {
  it('stores no slabs as the database null sentinel', () => {
    expect(slabsJson(null)).toBe(Prisma.DbNull);
  });

  it('stores a list as the same array', () => {
    const list = [band(1, null, 5)];
    expect(slabsJson(list)).toEqual(list);
  });
});

describe('overrideOf', () => {
  it('copies the scalar columns, zero payment terms included, and parses the slabs', () => {
    const row = {
      feePaise: 0,
      feePercentBp: 250,
      feeCtcBasis: 'ANNUAL_CTC' as const,
      feeSlabs: [{ upToCtcPaise: 1, flatPaise: null, basisPoints: 5 }],
      paymentTermsDays: 0,
    };
    expect(overrideOf(row)).toEqual({
      feePaise: 0,
      feePercentBp: 250,
      feeCtcBasis: 'ANNUAL_CTC',
      feeSlabs: [{ upToCtcPaise: 1, flatPaise: null, basisPoints: 5 }],
      paymentTermsDays: 0,
    });
  });

  it('maps a null or empty stored list to null', () => {
    expect(overrideOf({ ...none, feeSlabs: null }).feeSlabs).toBeNull();
    expect(overrideOf({ ...none, feeSlabs: [] }).feeSlabs).toBeNull();
  });
});

describe('statusAfterEdit', () => {
  it('approves the Owner at once, whatever the override', () => {
    expect(statusAfterEdit('BOSS', withFee({ feePaise: 1 }))).toBe('APPROVED');
  });

  it('approves any edit that leaves no override', () => {
    expect(statusAfterEdit('MANAGER', none)).toBe('APPROVED');
  });

  it.each<Role>(['TL', 'RECRUITER', 'ACCOUNTS'])(
    'approves a %s edit that leaves no override, empty slabs included',
    (role) => {
      expect(statusAfterEdit(role, none)).toBe('APPROVED');
      expect(statusAfterEdit(role, { ...none, feeSlabs: [] })).toBe('APPROVED');
    },
  );

  it.each<[Role, Partial<FeeOverride>]>([
    ['MANAGER', { feePaise: 1 }],
    ['RECRUITER', { feePaise: 1 }],
    ['TL', { feePercentBp: 500 }],
    ['ACCOUNTS', { feePaise: 1 }],
  ])('keeps the %s edit pending', (role, change) => {
    expect(statusAfterEdit(role, { ...none, ...change })).toBe('PENDING');
  });
});

describe('recordOverrideStep', () => {
  const create = vi.fn();
  const tx = {
    requirementCommercialChange: { create },
  } as unknown as Prisma.TransactionClient;
  beforeEach(() => create.mockReset());

  it('writes one trail row with the override as it stands', async () => {
    await recordOverrideStep(tx, {
      requirementId: REQ,
      from: null,
      to: 'PENDING',
      note: 'Deepa fee change',
      override: withFee(),
      changedById: 'u1',
    });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({
      data: {
        requirementId: REQ,
        fromStatus: null,
        toStatus: 'PENDING',
        note: 'Deepa fee change',
        feePaise: 50000,
        feePercentBp: null,
        feeCtcBasis: null,
        feeSlabs: Prisma.DbNull,
        paymentTermsDays: null,
        changedById: 'u1',
      },
    });
  });

  it('stores a slab list as the JSON value, not the null sentinel', async () => {
    const slabs = [band(1000000, null, 500)];
    await recordOverrideStep(tx, {
      requirementId: REQ,
      from: 'PENDING',
      to: 'APPROVED',
      note: null,
      override: withFee({ feeSlabs: slabs }),
      changedById: 'u1',
    });
    const data = create.mock.calls[0]?.[0].data;
    expect(data.feeSlabs).toEqual(slabs);
    expect(data.fromStatus).toBe('PENDING');
    expect(data.note).toBeNull();
  });
});

describe('askOverrideApproval', () => {
  const findUniqueOrThrow = vi.fn();
  const queryRaw = vi.fn();
  const tx = {
    requirement: { findUniqueOrThrow },
    $queryRaw: queryRaw,
  } as unknown as Prisma.TransactionClient;
  const caller = { id: 'caller', name: 'Deepa', agencyId: AGENCY };
  const requirement = (managerId: string | null) => ({
    title: 'Deepa role',
    client: { name: 'Deepa Co', managerId },
  });

  beforeEach(() => {
    findUniqueOrThrow.mockReset();
    queryRaw.mockReset();
    vi.mocked(createNotifications).mockReset();
  });

  it('notifies the Owners and the client Manager, never the proposer', async () => {
    findUniqueOrThrow.mockResolvedValue(requirement('m1'));
    queryRaw.mockResolvedValue([
      { id: 'boss1' },
      { id: 'm1' },
      { id: 'caller' },
    ]);
    await askOverrideApproval(tx, caller, REQ);
    expect(findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: REQ },
      select: {
        title: true,
        client: { select: { name: true, managerId: true } },
      },
    });
    const message =
      'Deepa asked you to approve the fee terms of Deepa role (Deepa Co).';
    expect(createNotifications).toHaveBeenCalledWith(tx, [
      { userId: 'boss1', kind: 'REQUIREMENT_APPROVAL_ASKED', message },
      { userId: 'm1', kind: 'REQUIREMENT_APPROVAL_ASKED', message },
    ]);
  });

  it('binds the people query to the caller agency and the client Manager', async () => {
    findUniqueOrThrow.mockResolvedValue(requirement('m1'));
    queryRaw.mockResolvedValue([]);
    await askOverrideApproval(tx, caller, REQ);
    const [strings, ...values] = queryRaw.mock.calls[0] ?? [];
    expect(values).toEqual([AGENCY, 'm1']);
    expect(strings.join('?')).toContain('"archivedAt" IS NULL');
    expect(strings.join('?')).toContain('FOR KEY SHARE');
  });

  it('writes an empty list when the proposer is the only match', async () => {
    findUniqueOrThrow.mockResolvedValue(requirement('m1'));
    queryRaw.mockResolvedValue([{ id: 'caller' }]);
    await askOverrideApproval(tx, caller, REQ);
    expect(createNotifications).toHaveBeenCalledWith(tx, []);
  });

  it('notifies the Owners only when the client has no Manager', async () => {
    findUniqueOrThrow.mockResolvedValue(requirement(null));
    queryRaw.mockResolvedValue([{ id: 'boss1' }]);
    await askOverrideApproval(tx, caller, REQ);
    expect(queryRaw.mock.calls[0]?.[2]).toBeNull();
    expect(vi.mocked(createNotifications).mock.calls[0]?.[1]).toHaveLength(1);
  });

  it('lets a missing requirement propagate and writes nothing', async () => {
    findUniqueOrThrow.mockRejectedValue(new Error('not found'));
    await expect(askOverrideApproval(tx, caller, REQ)).rejects.toThrow(
      'not found',
    );
    expect(queryRaw).not.toHaveBeenCalled();
    expect(createNotifications).not.toHaveBeenCalled();
  });
});

describe('heldFeeReason (T-2508, D-22508f)', () => {
  const jd = (over: object = {}) => ({
    ...withFee(),
    approvalStatus: 'APPROVED',
    commercialStatus: 'APPROVED',
    ...over,
  });

  it('is null when the job names no fee, whatever its approval', () => {
    const days = { ...none, paymentTermsDays: 30, feePercentBp: 0 };
    expect(namesFee(days)).toBe(false);
    expect(
      heldFeeReason(jd({ ...days, commercialStatus: 'PENDING' }), false),
    ).toBeNull();
  });

  it('is null for a fee in force that is not copied yet', () => {
    expect(heldFeeReason(jd(), false)).toBeNull();
  });

  it.each([
    [{ commercialStatus: 'PENDING' }, false, /^Fee is waiting for approval\.$/],
    [{ commercialStatus: 'PENDING' }, true, /waiting.*set a fee on the client/],
    [{ commercialStatus: 'REJECTED' }, false, /rejected.*requirement/],
    [
      { commercialStatus: 'REJECTED' },
      true,
      /rejected\. Set a fee on the client/,
    ],
    [{ approvalStatus: 'PENDING' }, false, /job is not approved yet/],
    [{ approvalStatus: 'PENDING' }, true, /not approved when/],
    [{}, true, /approved after the candidate joined/],
  ])('says why for %o, joined: %s', (over, joined, text) => {
    expect(heldFeeReason(jd(over), joined)).toMatch(text);
  });

  it('counts slabs and a percent as a fee', () => {
    expect(namesFee({ ...none, feeSlabs: [band(null, 1, null)] })).toBe(true);
    expect(namesFee({ ...none, feePercentBp: 1 })).toBe(true);
    expect(namesFee({ ...none, feePaise: 0 })).toBe(true);
  });
});
