import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { ROLES, type Role } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  clearPayoutTermIn,
  readableTermsWhere,
  RequirementPayoutTermsService,
  slabsOf,
  termValues,
} from './requirement-payout-terms.service.js';

const caller = (role: Role, id = 'u1') => ({
  id,
  role,
  reportsToId: null,
  agencyId: 'a1',
});
const flat = { kind: 'FLAT_PER_JOINING' as const, amountPaise: 500000 };

describe('readableTermsWhere (Excel FLOW-016)', () => {
  it.each<Role>(['BOSS', 'MANAGER'])(
    '%s reads every term of the requirement',
    (role) => {
      expect(readableTermsWhere(caller(role), 'r1')).toEqual({
        requirementId: 'r1',
      });
    },
  );

  it.each<Role>(['TL', 'RECRUITER'])(
    '%s reads only the rows that name them',
    (role) => {
      expect(readableTermsWhere(caller(role, 'me'), 'r1')).toEqual({
        requirementId: 'r1',
        userId: 'me',
      });
    },
  );
});

describe('termValues and slabsOf', () => {
  it('sorts tiers and keeps only what was sent', () => {
    const v = termValues({
      kind: 'CLOSURE_SLAB',
      slabs: [
        { fromJoinings: 5, amountPaise: 900000 },
        { fromJoinings: 1, amountPaise: 500000 },
      ],
    });
    expect(v.slabs?.map((s) => s.fromJoinings)).toEqual([1, 5]);
    expect(v.amountPaise).toBeNull();
    expect(v.basisPoints).toBeNull();
  });

  it('an empty slab list is null', () => {
    expect(termValues({ ...flat, slabs: [] }).slabs).toBeNull();
  });

  it('reads stored JSON back and drops malformed entries', () => {
    expect(
      slabsOf([
        { fromJoinings: 3, amountPaise: 1 },
        { fromJoinings: 1, amountPaise: 2 },
        'x',
        { nope: 1 },
      ]),
    ).toEqual([
      { fromJoinings: 1, amountPaise: 2 },
      { fromJoinings: 3, amountPaise: 1 },
    ]);
    expect(slabsOf(null)).toBeNull();
  });
});

describe('RequirementPayoutTermsService', () => {
  function setup(over: Record<string, unknown> = {}) {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'r1' }]),
      requirementPayoutTerm: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({
          id: 't1',
          kind: 'FLAT_PER_JOINING',
          amountPaise: 500000,
          basisPoints: null,
          slabs: null,
          updatedAt: new Date('2030-01-01T00:00:00Z'),
          user: { id: 'rec', name: 'Deepa', role: 'RECRUITER' },
          vendor: null,
        }),
        update: vi.fn(),
        deleteMany: vi.fn(),
      },
      requirementPayoutTermChange: { create: vi.fn() },
    };
    const prisma = {
      requirement: { findFirst: vi.fn().mockResolvedValue({ id: 'r1' }) },
      requirementAssignment: {
        findFirst: vi.fn().mockResolvedValue({ id: 'a1' }),
      },
      vendorRequirement: {
        findFirst: vi.fn().mockResolvedValue({ id: 'v1' }),
        findMany: vi
          .fn()
          .mockResolvedValue([
            { vendor: { id: 'v2', name: 'Deepa Staffing' } },
          ]),
      },
      requirementPayoutTerm: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
      $transaction: vi.fn(async (arg: unknown) =>
        typeof arg === 'function'
          ? (arg as (t: typeof tx) => unknown)(tx)
          : Promise.all(arg as unknown[]),
      ),
      ...over,
    };
    return {
      tx,
      prisma,
      svc: new RequirementPayoutTermsService(
        prisma as unknown as PrismaService,
      ),
    };
  }

  it.each(ROLES.filter((r) => r !== 'BOSS' && r !== 'MANAGER'))(
    '%s cannot set or clear, and nothing is queried',
    async (role) => {
      const { prisma, svc } = setup();
      await expect(
        svc.setForUser(caller(role), 'r1', 'rec', flat),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        svc.setForVendor(caller(role), 'r1', 'v', flat),
      ).rejects.toThrow(ForbiddenException);
      await expect(svc.clearForUser(caller(role), 'r1', 'rec')).rejects.toThrow(
        ForbiddenException,
      );
      expect(prisma.requirement.findFirst).not.toHaveBeenCalled();
    },
  );

  it('a Manager saves a flat term and the change row is written with it', async () => {
    const { tx, svc } = setup();
    const out = await svc.setForUser(caller('MANAGER'), 'r1', 'rec', flat);
    expect(out.kind).toBe('FLAT_PER_JOINING');
    expect(tx.requirementPayoutTerm.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          requirementId: 'r1',
          userId: 'rec',
          amountPaise: 500000,
          updatedById: 'u1',
        }),
      }),
    );
    expect(tx.requirementPayoutTermChange.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: 'rec',
          changedById: 'u1',
          termId: 't1',
        }),
      }),
    );
  });

  it('a second set updates the row and keeps the old value in the change row', async () => {
    const { tx, svc } = setup();
    tx.requirementPayoutTerm.findFirst.mockResolvedValue({
      id: 't1',
      kind: 'FLAT_PER_JOINING',
      amountPaise: 100,
      basisPoints: null,
      slabs: null,
    });
    tx.requirementPayoutTerm.update.mockResolvedValue({
      id: 't1',
      kind: 'PERCENT_OF_REVENUE',
      amountPaise: null,
      basisPoints: 500,
      slabs: null,
      updatedAt: new Date(),
      user: null,
      vendor: { id: 'v', name: 'Deepa Staffing' },
    });
    await svc.setForVendor(caller('BOSS'), 'r1', 'v', {
      kind: 'PERCENT_OF_REVENUE',
      basisPoints: 500,
    });
    expect(tx.requirementPayoutTermChange.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          fromValue: expect.objectContaining({ amountPaise: 100 }),
          toValue: expect.objectContaining({ basisPoints: 500 }),
        }),
      }),
    );
  });

  it('refuses a term that mixes kinds with 400 before writing', async () => {
    const { tx, svc } = setup();
    await expect(
      svc.setForUser(caller('MANAGER'), 'r1', 'rec', {
        kind: 'FLAT_PER_JOINING',
        amountPaise: 5,
        basisPoints: 100,
      }),
    ).rejects.toThrow(BadRequestException);
    expect(tx.requirementPayoutTerm.create).not.toHaveBeenCalled();
  });

  it('a person not on the requirement is a 400, and a requirement out of scope a 404', async () => {
    const a = setup();
    a.prisma.requirementAssignment.findFirst.mockResolvedValue(null);
    await expect(
      a.svc.setForUser(caller('MANAGER'), 'r1', 'rec', flat),
    ).rejects.toThrow(/Assign this person/);
    const b = setup();
    b.prisma.requirement.findFirst.mockResolvedValue(null);
    await expect(
      b.svc.setForUser(caller('MANAGER'), 'r1', 'rec', flat),
    ).rejects.toThrow(NotFoundException);
    const c = setup();
    c.prisma.vendorRequirement.findFirst.mockResolvedValue(null);
    await expect(
      c.svc.setForVendor(caller('MANAGER'), 'r1', 'v', flat),
    ).rejects.toThrow(/Share the requirement/);
  });

  it('list for a recruiter filters to their own rows', async () => {
    const { prisma, svc } = setup();
    await svc.list(caller('RECRUITER', 'me'), 'r1', {
      page: 1,
      pageSize: 10,
    } as never);
    expect(prisma.requirementPayoutTerm.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { requirementId: 'r1', userId: 'me' } }),
    );
  });

  it('list names the shared vendors with no term for a Manager only (T-2124)', async () => {
    const { prisma, svc } = setup();
    const page = { page: 1, pageSize: 10 } as never;
    const m = await svc.list(caller('MANAGER'), 'r1', page);
    expect(m.unsetVendors).toEqual([{ id: 'v2', name: 'Deepa Staffing' }]);
    expect(prisma.vendorRequirement.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          requirementId: 'r1',
          vendor: { requirementPayoutTerms: { none: { requirementId: 'r1' } } },
        },
      }),
    );
    prisma.vendorRequirement.findMany.mockClear();
    const r = await svc.list(caller('RECRUITER', 'me'), 'r1', page);
    expect(r.unsetVendors).toEqual([]);
    expect(prisma.vendorRequirement.findMany).not.toHaveBeenCalled();
  });

  it('clearing a missing term is a 404', async () => {
    const { svc } = setup();
    await expect(
      svc.clearForUser(caller('MANAGER'), 'r1', 'rec'),
    ).rejects.toThrow(NotFoundException);
  });

  describe('setForAll (same for all)', () => {
    const withParties = () =>
      setup({
        requirementAssignment: {
          findFirst: vi.fn().mockResolvedValue({ id: 'a1' }),
          findMany: vi
            .fn()
            .mockResolvedValue([{ userId: 'rec1' }, { userId: 'rec2' }]),
        },
        vendorRequirement: {
          findFirst: vi.fn().mockResolvedValue({ id: 'v1' }),
          findMany: vi.fn().mockResolvedValue([{ vendorId: 'ven1' }]),
        },
      });

    it.each(ROLES.filter((r) => r !== 'BOSS' && r !== 'MANAGER'))(
      '%s is refused before anything is read',
      async (role) => {
        const { prisma, svc } = withParties();
        await expect(
          svc.setForAll(caller(role), 'r1', { ...flat, applyTo: 'ALL' }),
        ).rejects.toThrow(ForbiddenException);
        expect(prisma.requirement.findFirst).not.toHaveBeenCalled();
      },
    );

    it('ALL sets every recruiter and vendor and audits each', async () => {
      const { tx, svc } = withParties();
      const out = await svc.setForAll(caller('MANAGER'), 'r1', {
        ...flat,
        applyTo: 'ALL',
      });
      expect(out).toEqual({ updated: 3 });
      expect(tx.requirementPayoutTerm.create).toHaveBeenCalledTimes(3);
      expect(tx.requirementPayoutTermChange.create).toHaveBeenCalledTimes(3);
    });

    it('RECRUITERS leaves vendors alone and VENDORS leaves recruiters alone', async () => {
      const a = withParties();
      expect(
        await a.svc.setForAll(caller('BOSS'), 'r1', {
          ...flat,
          applyTo: 'RECRUITERS',
        }),
      ).toEqual({ updated: 2 });
      expect(
        (a.prisma.vendorRequirement as unknown as { findMany: unknown })
          .findMany,
      ).not.toHaveBeenCalled();
      const b = withParties();
      expect(
        await b.svc.setForAll(caller('BOSS'), 'r1', {
          ...flat,
          applyTo: 'VENDORS',
        }),
      ).toEqual({ updated: 1 });
      expect(
        (b.prisma.requirementAssignment as unknown as { findMany: unknown })
          .findMany,
      ).not.toHaveBeenCalled();
    });

    it('a bad term writes nothing', async () => {
      const { tx, svc } = withParties();
      await expect(
        svc.setForAll(caller('MANAGER'), 'r1', {
          kind: 'FLAT_PER_JOINING',
          applyTo: 'ALL',
        }),
      ).rejects.toThrow(BadRequestException);
      expect(tx.requirementPayoutTerm.create).not.toHaveBeenCalled();
    });

    it('nobody on the requirement is a 400', async () => {
      const { svc } = setup({
        requirementAssignment: {
          findFirst: vi.fn(),
          findMany: vi.fn().mockResolvedValue([]),
        },
      });
      await expect(
        svc.setForAll(caller('MANAGER'), 'r1', {
          ...flat,
          applyTo: 'RECRUITERS',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});

describe('clearPayoutTermIn', () => {
  it('does nothing without a term, and logs a clear with one', async () => {
    const tx = {
      requirementPayoutTerm: {
        findFirst: vi.fn().mockResolvedValue(null),
        deleteMany: vi.fn(),
      },
      requirementPayoutTermChange: { create: vi.fn() },
    };
    await clearPayoutTermIn(tx as never, 'r1', { userId: 'rec' }, 'u1');
    expect(tx.requirementPayoutTermChange.create).not.toHaveBeenCalled();
    tx.requirementPayoutTerm.findFirst.mockResolvedValue({
      id: 't1',
      kind: 'FLAT_PER_JOINING',
      amountPaise: 1,
      basisPoints: null,
      slabs: null,
    });
    await clearPayoutTermIn(tx as never, 'r1', { userId: 'rec' }, 'u1');
    expect(tx.requirementPayoutTerm.deleteMany).toHaveBeenCalledWith({
      where: { id: 't1' },
    });
    expect(tx.requirementPayoutTermChange.create).toHaveBeenCalledTimes(1);
  });
});
