import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  CLIENT_NOT_APPROVED_FOR_REQUIREMENT,
  ROLES,
  type Role,
} from '@fa/shared';
import { requirementScope, vendorScope } from '../common/data-scope.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  assignableScope,
  MAX_ASSIGNEES,
  requirementSelect,
  RequirementsService,
} from './requirements.service.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const caller = (role: Role) => ({
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: id(1),
  role,
  reportsToId: null,
});
const staff = { role: { in: ['TL', 'RECRUITER'] } };

describe('assignableScope', () => {
  it('the Owner may assign any team lead or recruiter', () => {
    expect(assignableScope(caller('BOSS'))).toEqual({
      AND: [staff, { agencyId: '00000000-0000-4000-8000-000000000001' }],
    });
  });

  it('a Manager only those in their own chain', () => {
    expect(assignableScope(caller('MANAGER'))).toEqual({
      AND: [
        staff,
        {
          role: { in: ['TL', 'RECRUITER'] },
          OR: [{ reportsToId: id(1) }, { reportsTo: { reportsToId: id(1) } }],
        },
      ],
    });
  });

  it('a TL themselves and their direct reports', () => {
    expect(assignableScope(caller('TL'))).toEqual({
      AND: [staff, { OR: [{ id: id(1) }, { reportsToId: id(1) }] }],
    });
  });

  it.each<Role>(['RECRUITER', 'ACCOUNTS'])('a %s nobody', (role) => {
    expect(assignableScope(caller(role))).toEqual({ id: { in: [] } });
  });
});

describe('requirementSelect (T-206)', () => {
  it.each<Role>([...ROLES])(
    'selects feePaise only for the Owner, Managers and Accounts, never a TL or Recruiter: %s',
    (role) => {
      expect(requirementSelect({ role }).feePaise).toBe(
        ['BOSS', 'MANAGER', 'ACCOUNTS'].includes(role),
      );
    },
  );

  it.each<Role>([...ROLES])(
    'selects the client sourcing fee terms only for fee roles, the client identity for all: %s',
    (role) => {
      const fee = ['BOSS', 'MANAGER', 'ACCOUNTS'].includes(role);
      expect(requirementSelect({ role }).client.select).toEqual({
        id: true,
        code: true,
        name: true,
        requiredSubmissionFields: true,
        sourcingFeePaise: fee,
        sourcingFeeBasisPoints: fee,
        sourcingFeeCtcBasis: fee,
        feeCtcBasis: fee,
      });
    },
  );

  it('selects the other new fields for every role', () => {
    expect(requirementSelect({ role: 'RECRUITER' })).toMatchObject({
      priority: true,
      location: true,
      description: true,
    });
  });
});

describe('RequirementsService rules', () => {
  const row = {
    id: id(20),
    code: 1,
    title: 'Customer support executive',
    openings: 2,
    status: 'OPEN',
    priority: 'MEDIUM',
    filledRule: 'OFF',
    autoReopen: true,
    autoStatusAt: null,
    publishedToVendors: false,
    applyToken: null as string | null,
    approvalStatus: 'APPROVED',
    approvalNote: null,
    _count: { submissions: 0 },
    location: 'Pune',
    description: null,
    createdAt: new Date('2026-10-09T10:00:00Z'),
    archivedAt: null,
    archivedBy: null,
    client: { id: id(30), code: 1, name: 'Deepa Traders' },
    assignments: [],
    customFields: {},
  };
  let prisma: {
    client: { findFirst: ReturnType<typeof vi.fn> };
    customField: { findMany: ReturnType<typeof vi.fn> };
    user: Record<'findFirst' | 'findMany', ReturnType<typeof vi.fn>>;
    notification: { createMany: ReturnType<typeof vi.fn> };
    notificationEventSetting: { findMany: ReturnType<typeof vi.fn> };
    requirementApprovalChange: Record<
      'create' | 'findFirst',
      ReturnType<typeof vi.fn>
    >;
    requirementCommercialChange: Record<
      'create' | 'findFirst',
      ReturnType<typeof vi.fn>
    >;
    platformNotificationEvent: Record<'findMany', ReturnType<typeof vi.fn>>;
    requirement: Record<
      | 'findFirst'
      | 'findFirstOrThrow'
      | 'findUniqueOrThrow'
      | 'findMany'
      | 'count'
      | 'create'
      | 'update'
      | 'updateMany',
      ReturnType<typeof vi.fn>
    >;
    requirementAssignment: Record<
      'findFirst' | 'count' | 'create' | 'deleteMany',
      ReturnType<typeof vi.fn>
    >;
    requirementAssignmentChange: Record<
      'create' | 'findMany' | 'count',
      ReturnType<typeof vi.fn>
    >;
    requirementChange: Record<
      'create' | 'findMany' | 'count',
      ReturnType<typeof vi.fn>
    >;
    requirementPayoutTerm: Record<'findFirst', ReturnType<typeof vi.fn>>;
    requirementPayoutTermChange: Record<'create', ReturnType<typeof vi.fn>>;
    requirementVendorPublicationChange: Record<
      'create',
      ReturnType<typeof vi.fn>
    >;
    vendorVisibilityOverride: Record<
      'findMany' | 'deleteMany',
      ReturnType<typeof vi.fn>
    >;
    vendorVisibilityChange: Record<'createMany', ReturnType<typeof vi.fn>>;
    $queryRaw: ReturnType<typeof vi.fn>;
    $transaction: (
      arg: ((tx: unknown) => Promise<unknown>) | Promise<unknown>[],
    ) => Promise<unknown>;
  };
  let service: RequirementsService;

  /** `editable` finds the requirement; the locked count inside `assign` sees this many people. */
  const editable = (assignments = 0) => {
    prisma.requirement.findFirst.mockResolvedValueOnce({ id: id(20) });
    prisma.requirementAssignment.count.mockResolvedValueOnce(assignments);
  };

  beforeEach(() => {
    prisma = {
      client: { findFirst: vi.fn() },
      customField: { findMany: vi.fn().mockResolvedValue([]) },
      user: { findFirst: vi.fn(), findMany: vi.fn().mockResolvedValue([]) },
      notification: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
      notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
      requirementApprovalChange: { create: vi.fn(), findFirst: vi.fn() },
      requirementCommercialChange: { create: vi.fn(), findFirst: vi.fn() },
      // No platform switch turns a notice kind off (T-1633).
      platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
      requirement: {
        findFirst: vi.fn(),
        findFirstOrThrow: vi.fn().mockResolvedValue(row),
        findMany: vi.fn().mockResolvedValue([row]),
        count: vi.fn().mockResolvedValue(1),
        findUniqueOrThrow: vi.fn().mockResolvedValue({}),
        create: vi.fn().mockResolvedValue(row),
        update: vi.fn().mockResolvedValue(row),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      requirementAssignment: {
        findFirst: vi.fn(),
        count: vi.fn(),
        create: vi.fn(),
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      requirementAssignmentChange: {
        create: vi.fn(),
        findMany: vi.fn(),
        count: vi.fn(),
      },
      requirementChange: { create: vi.fn(), findMany: vi.fn(), count: vi.fn() },
      // Taking someone off clears their payout term (T-1733); none here.
      requirementPayoutTerm: { findFirst: vi.fn().mockResolvedValue(null) },
      requirementPayoutTermChange: { create: vi.fn() },
      requirementVendorPublicationChange: { create: vi.fn() },
      // Publishing or withdrawing ends the job's overrides (T-883, D-361); none here.
      vendorVisibilityOverride: {
        findMany: vi.fn().mockResolvedValue([]),
        deleteMany: vi.fn(),
      },
      vendorVisibilityChange: { createMany: vi.fn() },
      $queryRaw: vi.fn().mockResolvedValue([{ id: id(20) }]),
      // The interactive transaction runs on the same mocks; the batch form awaits each query.
      $transaction: (arg) =>
        Array.isArray(arg) ? Promise.all(arg) : arg(prisma),
    };
    service = new RequirementsService(prisma as unknown as PrismaService);
  });

  it('creates only for an active client in scope, as the caller', async () => {
    prisma.client.findFirst.mockResolvedValueOnce(null);
    const dto = { clientId: id(30), title: 'Deepa', openings: 1 };
    await expect(service.create(caller('MANAGER'), dto)).rejects.toThrow(
      new BadRequestException('Choose an active client that you manage.'),
    );
    expect(prisma.client.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [{ id: id(30) }, { managerId: id(1) }, { archivedAt: null }],
        },
      }),
    );
    expect(prisma.requirement.create).not.toHaveBeenCalled();

    prisma.client.findFirst.mockResolvedValueOnce({
      id: id(30),
      approvalStatus: 'APPROVED',
    });
    await service.create(caller('MANAGER'), dto);
    expect(prisma.requirement.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          ...dto,
          feeCtcBasis: null,
          feeSlabs: Prisma.DbNull,
          paymentTermsDays: null,
          commercialStatus: 'APPROVED',
          approvalStatus: 'NOT_SUBMITTED',
          createdById: id(1),
        },
      }),
    );
  });

  it('refuses a client that is not approved, and writes nothing (T-2052, D-2171)', async () => {
    prisma.client.findFirst.mockResolvedValueOnce({
      id: id(30),
      approvalStatus: 'PENDING',
    });
    await expect(
      service.create(caller('BOSS'), {
        clientId: id(30),
        title: 'Deepa',
        openings: 1,
      }),
    ).rejects.toThrow(
      new ConflictException(CLIENT_NOT_APPROVED_FOR_REQUIREMENT),
    );
    expect(prisma.requirement.create).not.toHaveBeenCalled();
  });

  describe('a new requirement cannot start On hold or Closed without the Owner (T-1734)', () => {
    const base = { clientId: id(30), title: 'Deepa', openings: 1 };

    it.each(['ON_HOLD', 'CLOSED'] as const)(
      'a Manager creating it %s is 403 and nothing is written',
      async (status) => {
        prisma.client.findFirst.mockResolvedValueOnce({
          id: id(30),
          approvalStatus: 'APPROVED',
        });
        await expect(
          service.create(caller('MANAGER'), { ...base, status }),
        ).rejects.toThrow(ForbiddenException);
        expect(prisma.requirement.create).not.toHaveBeenCalled();
      },
    );

    it('a Manager may create it Open, and the Owner may create it On hold', async () => {
      prisma.client.findFirst.mockResolvedValue({
        id: id(30),
        approvalStatus: 'APPROVED',
      });
      await service.create(caller('MANAGER'), { ...base, status: 'OPEN' });
      await service.create(caller('BOSS'), { ...base, status: 'ON_HOLD' });
      expect(prisma.requirement.create).toHaveBeenCalledTimes(2);
    });
  });

  describe('Publish on website on the JD form (T-1739, FLOW-018)', () => {
    const base = { clientId: id(30), title: 'Deepa', openings: 1 };

    it('Yes on create stores a new apply token and the response carries the link for a Manager', async () => {
      prisma.client.findFirst.mockResolvedValueOnce({
        id: id(30),
        approvalStatus: 'APPROVED',
      });
      prisma.requirement.create.mockResolvedValueOnce({
        ...row,
        applyToken: 'tok',
      });
      const res = await service.create(caller('MANAGER'), {
        ...base,
        publishOnWebsite: true,
      });
      const data = prisma.requirement.create.mock.calls[0][0].data;
      expect(typeof data.applyToken).toBe('string');
      expect(String(data.applyToken)).toHaveLength(43);
      expect(res.publishedOnWebsite).toBe(true);
      expect(res.applyPath).toBe('/apply/tok');
    });

    it('No or left out on create stores no token', async () => {
      prisma.client.findFirst.mockResolvedValue({
        id: id(30),
        approvalStatus: 'APPROVED',
      });
      await service.create(caller('BOSS'), {
        ...base,
        publishOnWebsite: false,
      });
      await service.create(caller('BOSS'), base);
      for (const call of prisma.requirement.create.mock.calls) {
        expect(call[0].data.applyToken).toBeUndefined();
      }
    });

    it('a role that cannot manage apply links gets 403 and nothing is written', async () => {
      prisma.client.findFirst.mockResolvedValue({
        id: id(30),
        approvalStatus: 'APPROVED',
      });
      await expect(
        service.create(caller('TL'), { ...base, publishOnWebsite: true }),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.requirement.create).not.toHaveBeenCalled();
      prisma.requirement.findFirst.mockResolvedValueOnce({ id: id(20) });
      await expect(
        service.update(caller('ACCOUNTS'), id(20), { publishOnWebsite: false }),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.requirement.update).not.toHaveBeenCalled();
    });

    it('the link is hidden from a role that may not manage it, but the flag is shown', async () => {
      prisma.requirement.findFirst.mockResolvedValueOnce({
        ...row,
        applyToken: 'tok',
      });
      const seen = await service.findOne(caller('TL'), id(20));
      expect(seen.publishedOnWebsite).toBe(true);
      expect(seen.applyPath).toBeNull();
      expect(JSON.stringify(seen)).not.toContain('tok');
    });

    it('Yes on edit keeps the existing token, and makes one when there is none', async () => {
      prisma.requirement.findFirst.mockResolvedValueOnce({ id: id(20) });
      prisma.requirement.findUniqueOrThrow.mockResolvedValueOnce({
        applyToken: 'keep-me',
      });
      prisma.$queryRaw.mockResolvedValueOnce([
        { status: 'OPEN', openings: 2, priority: 'MEDIUM', feePaise: null },
      ]);
      await service.update(caller('BOSS'), id(20), { publishOnWebsite: true });
      expect(prisma.requirement.update.mock.calls[0][0].data).toMatchObject({
        applyToken: 'keep-me',
      });
      expect(
        prisma.requirement.update.mock.calls[0][0].data,
      ).not.toHaveProperty('publishOnWebsite');

      prisma.requirement.update.mockClear();
      prisma.requirement.findFirst.mockResolvedValueOnce({ id: id(20) });
      prisma.requirement.findUniqueOrThrow.mockResolvedValueOnce({
        applyToken: null,
      });
      prisma.$queryRaw.mockResolvedValueOnce([
        { status: 'OPEN', openings: 2, priority: 'MEDIUM', feePaise: null },
      ]);
      await service.update(caller('MANAGER'), id(20), {
        publishOnWebsite: true,
      });
      expect(
        String(prisma.requirement.update.mock.calls[0][0].data.applyToken),
      ).toHaveLength(43);
    });

    it('No on edit takes the link down; an edit without the field leaves it', async () => {
      prisma.requirement.findFirst.mockResolvedValueOnce({ id: id(20) });
      prisma.$queryRaw.mockResolvedValueOnce([
        { status: 'OPEN', openings: 2, priority: 'MEDIUM', feePaise: null },
      ]);
      await service.update(caller('BOSS'), id(20), { publishOnWebsite: false });
      expect(
        prisma.requirement.update.mock.calls[0][0].data.applyToken,
      ).toBeNull();

      prisma.requirement.update.mockClear();
      prisma.requirement.findFirst.mockResolvedValueOnce({ id: id(20) });
      prisma.$queryRaw.mockResolvedValueOnce([
        { status: 'OPEN', openings: 2, priority: 'MEDIUM', feePaise: null },
      ]);
      await service.update(caller('BOSS'), id(20), { location: 'Pune' });
      expect(
        prisma.requirement.update.mock.calls[0][0].data,
      ).not.toHaveProperty('applyToken');
    });
  });

  it('creates with the details, picking each field instead of spreading the body', async () => {
    prisma.client.findFirst.mockResolvedValueOnce({
      id: id(30),
      approvalStatus: 'APPROVED',
    });
    const dto = {
      clientId: id(30),
      title: 'Deepa',
      openings: 1,
      priority: 'HIGH' as const,
      filledRule: 'CLOSE' as const,
      autoReopen: false,
      location: 'Pune',
      description: 'Night shift.',
      feePaise: 1_500_000,
      createdById: id(99),
    };
    await service.create(caller('BOSS'), dto);
    expect(prisma.requirement.create.mock.calls[0][0].data).toStrictEqual({
      clientId: id(30),
      title: 'Deepa',
      customFields: undefined,
      openings: 1,
      status: undefined,
      priority: 'HIGH',
      filledRule: 'CLOSE',
      autoReopen: false,
      location: 'Pune',
      description: 'Night shift.',
      feePaise: 1_500_000,
      experienceMinYears: undefined,
      experienceMaxYears: undefined,
      salaryMinPaise: undefined,
      salaryMaxPaise: undefined,
      salaryBasis: undefined,
      showClientName: undefined,
      qualification: undefined,
      ageMin: undefined,
      ageMax: undefined,
      gender: undefined,
      industry: undefined,
      feePercentBp: undefined,
      replacementDays: undefined,
      feeCtcBasis: null,
      feeSlabs: Prisma.DbNull,
      paymentTermsDays: null,
      // The Owner's own fee is approved at once, and its first trail row says so (T-2151, D-2451).
      commercialStatus: 'APPROVED',
      approvalStatus: 'NOT_SUBMITTED',
      applyToken: undefined,
      createdById: id(1),
    });
    expect(prisma.requirementCommercialChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        fromStatus: null,
        toStatus: 'APPROVED',
        feePaise: 1_500_000,
        changedById: id(1),
      }),
    });
  });

  describe('JD fee override approval (T-2151, D-2451)', () => {
    const base = { clientId: id(30), title: 'Deepa', openings: 1 };
    const stored = {
      commercialStatus: 'APPROVED',
      feePaise: null,
      feePercentBp: null,
      feeCtcBasis: null,
      feeSlabs: null,
      paymentTermsDays: null,
    };

    it("a Manager's new JD with its own fee terms waits for approval and tells the Owners and the client's Manager", async () => {
      prisma.client.findFirst.mockResolvedValueOnce({
        id: id(30),
        approvalStatus: 'APPROVED',
      });
      prisma.requirement.findUniqueOrThrow.mockResolvedValueOnce({
        title: 'Deepa',
        client: { name: 'Deepa Traders', managerId: id(1) },
      });
      prisma.$queryRaw.mockResolvedValueOnce([{ id: id(1) }, { id: id(7) }]);
      await service.create(caller('MANAGER'), {
        ...base,
        paymentTermsDays: 45,
        feeCtcBasis: 'MONTHLY_CTC',
      });
      expect(
        prisma.requirement.create.mock.calls[0][0].data.commercialStatus,
      ).toBe('PENDING');
      expect(prisma.requirementCommercialChange.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          fromStatus: null,
          toStatus: 'PENDING',
          paymentTermsDays: 45,
          feeCtcBasis: 'MONTHLY_CTC',
        }),
      });
      // The proposer is never told about their own proposal.
      const notices = prisma.notification.createMany.mock.calls[0][0].data;
      expect(notices.map((n: { userId: string }) => n.userId)).toEqual([id(7)]);
    });

    it('a JD made without fee terms needs no approval and writes no trail row', async () => {
      prisma.client.findFirst.mockResolvedValueOnce({
        id: id(30),
        approvalStatus: 'APPROVED',
      });
      await service.create(caller('MANAGER'), base);
      expect(
        prisma.requirement.create.mock.calls[0][0].data.commercialStatus,
      ).toBe('APPROVED');
      expect(prisma.requirementCommercialChange.create).not.toHaveBeenCalled();
    });

    it('refuses slabs that cannot price a fee, before anything is written', async () => {
      prisma.client.findFirst.mockResolvedValueOnce({
        id: id(30),
        approvalStatus: 'APPROVED',
      });
      await expect(
        service.create(caller('BOSS'), {
          ...base,
          feeSlabs: [
            { upToCtcPaise: 50_000_000, flatPaise: 100_000, basisPoints: 500 },
          ],
        }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.requirement.create).not.toHaveBeenCalled();
    });

    it("a Manager's edit of the fee sends it back to waiting; an edit of anything else leaves it", async () => {
      prisma.requirement.findFirst.mockResolvedValueOnce({ id: id(20) });
      prisma.$queryRaw.mockResolvedValueOnce([{ status: 'OPEN' }]);
      prisma.requirement.findUniqueOrThrow.mockResolvedValueOnce(stored);
      prisma.requirement.update.mockResolvedValueOnce({ status: 'OPEN' });
      prisma.requirement.findUniqueOrThrow.mockResolvedValueOnce({
        title: 'Deepa',
        client: { name: 'Deepa Traders', managerId: id(1) },
      });
      prisma.$queryRaw.mockResolvedValueOnce([]);
      await service.update(caller('MANAGER'), id(20), { feePercentBp: 1200 });
      expect(prisma.requirement.update.mock.calls[0][0].data).toMatchObject({
        feePercentBp: 1200,
        commercialStatus: 'PENDING',
        commercialNote: null,
      });
      expect(prisma.requirementCommercialChange.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          fromStatus: 'APPROVED',
          toStatus: 'PENDING',
          feePercentBp: 1200,
        }),
      });

      prisma.requirement.findFirst.mockResolvedValueOnce({ id: id(20) });
      prisma.$queryRaw.mockResolvedValueOnce([{ status: 'OPEN' }]);
      prisma.requirement.findUniqueOrThrow.mockResolvedValueOnce({
        ...stored,
        commercialStatus: 'PENDING',
        feePercentBp: 1200,
      });
      prisma.requirement.update.mockResolvedValueOnce({ status: 'OPEN' });
      await service.update(caller('MANAGER'), id(20), {
        title: 'Deepa',
        feePercentBp: 1200,
      });
      expect(
        prisma.requirement.update.mock.calls[1][0].data,
      ).not.toHaveProperty('commercialStatus');
      expect(prisma.requirementCommercialChange.create).toHaveBeenCalledTimes(
        1,
      );
    });

    it("the Owner's edit of the fee is approved at once", async () => {
      prisma.requirement.findFirst.mockResolvedValueOnce({ id: id(20) });
      prisma.$queryRaw.mockResolvedValueOnce([{ status: 'OPEN' }]);
      prisma.requirement.findUniqueOrThrow.mockResolvedValueOnce({
        ...stored,
        commercialStatus: 'PENDING',
      });
      prisma.requirement.update.mockResolvedValueOnce({ status: 'OPEN' });
      await service.update(caller('BOSS'), id(20), {
        feeSlabs: [
          { upToCtcPaise: 50_000_000, flatPaise: 100_000, basisPoints: null },
          { upToCtcPaise: null, flatPaise: null, basisPoints: 800 },
        ],
      });
      expect(prisma.requirement.update.mock.calls[0][0].data).toMatchObject({
        commercialStatus: 'APPROVED',
        feeSlabs: [
          { upToCtcPaise: 50_000_000, flatPaise: 100_000, basisPoints: null },
          { upToCtcPaise: null, flatPaise: null, basisPoints: 800 },
        ],
      });
      expect(prisma.notification.createMany).not.toHaveBeenCalled();
    });

    it('a Team Lead may not send fee terms (403)', async () => {
      prisma.requirement.findFirst.mockResolvedValueOnce({ id: id(20) });
      await expect(
        service.update(caller('TL'), id(20), { paymentTermsDays: 30 }),
      ).rejects.toThrow(ForbiddenException);
    });

    describe('decideCommercial', () => {
      const pending = {
        title: 'Deepa',
        ...stored,
        commercialStatus: 'PENDING',
        feePaise: 900_000,
        client: { name: 'Deepa Traders' },
      };
      const named = (role: Role) => ({ ...caller(role), name: 'Deepa' });

      it('is 403 for a role that does not decide, before any query', async () => {
        await expect(
          service.decideCommercial(named('ACCOUNTS'), id(20), 'APPROVED', null),
        ).rejects.toThrow(ForbiddenException);
        expect(prisma.requirement.findFirst).not.toHaveBeenCalled();
      });

      it('is 409 when nothing waits', async () => {
        prisma.requirement.findFirst.mockResolvedValueOnce({ id: id(20) });
        prisma.requirement.findUniqueOrThrow.mockResolvedValueOnce({
          ...pending,
          commercialStatus: 'APPROVED',
        });
        await expect(
          service.decideCommercial(named('BOSS'), id(20), 'APPROVED', null),
        ).rejects.toThrow(ConflictException);
      });

      it('a Manager may not approve terms they set; the Owner may', async () => {
        prisma.requirement.findFirst.mockResolvedValueOnce({ id: id(20) });
        prisma.requirement.findUniqueOrThrow.mockResolvedValueOnce(pending);
        prisma.requirementCommercialChange.findFirst.mockResolvedValueOnce({
          changedById: id(1),
        });
        await expect(
          service.decideCommercial(named('MANAGER'), id(20), 'APPROVED', null),
        ).rejects.toThrow(ForbiddenException);
        expect(prisma.requirement.updateMany).not.toHaveBeenCalled();

        prisma.requirement.findFirst.mockResolvedValueOnce({ id: id(20) });
        prisma.requirement.findUniqueOrThrow.mockResolvedValueOnce(pending);
        prisma.requirementCommercialChange.findFirst.mockResolvedValueOnce({
          changedById: id(1),
        });
        await service.decideCommercial(named('BOSS'), id(20), 'APPROVED', null);
        expect(prisma.requirement.updateMany).toHaveBeenCalledWith({
          where: { id: id(20), archivedAt: null, commercialStatus: 'PENDING' },
          data: { commercialStatus: 'APPROVED', commercialNote: null },
        });
        expect(prisma.requirementCommercialChange.create).toHaveBeenCalledWith({
          data: expect.objectContaining({
            fromStatus: 'PENDING',
            toStatus: 'APPROVED',
            feePaise: 900_000,
          }),
        });
      });

      it('a rejection keeps the reason and tells the proposer', async () => {
        prisma.requirement.findFirst.mockResolvedValueOnce({ id: id(20) });
        prisma.requirement.findUniqueOrThrow.mockResolvedValueOnce(pending);
        prisma.requirementCommercialChange.findFirst.mockResolvedValueOnce({
          changedById: id(7),
        });
        prisma.user.findFirst.mockResolvedValueOnce({ id: id(7) });
        await service.decideCommercial(
          named('MANAGER'),
          id(20),
          'REJECTED',
          'Too high',
        );
        expect(prisma.requirement.updateMany).toHaveBeenCalledWith(
          expect.objectContaining({
            data: { commercialStatus: 'REJECTED', commercialNote: 'Too high' },
          }),
        );
        expect(prisma.notification.createMany).toHaveBeenCalled();
      });
    });
  });

  it('filters the list by priority and location (any case); q also matches the location', async () => {
    await service.list(caller('BOSS'), {
      page: 1,
      pageSize: 20,
      priority: 'HIGH',
      location: 'pune',
      q: 'Deepa',
    });
    const { where } = prisma.requirement.findMany.mock.calls[0][0];
    const contains = { contains: 'Deepa', mode: 'insensitive' };
    expect(where).toEqual({
      AND: [
        { client: { agencyId: '00000000-0000-4000-8000-000000000001' } },
        { archivedAt: null },
        { priority: 'HIGH' },
        { location: { contains: 'pune', mode: 'insensitive' } },
        {
          OR: [
            { title: contains },
            { client: { name: contains } },
            { location: contains },
          ],
        },
      ],
    });
    expect(prisma.requirement.count).toHaveBeenCalledWith({ where });
  });

  it('reads with the caller columns: no fee for a Recruiter', async () => {
    const recruiter = caller('RECRUITER');
    prisma.requirement.findFirst.mockResolvedValueOnce(row);
    await service.findOne(recruiter, id(20));
    expect(prisma.requirement.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ select: requirementSelect(recruiter) }),
    );
    await service.list(recruiter, { page: 1, pageSize: 20 });
    expect(prisma.requirement.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ select: requirementSelect(recruiter) }),
    );
  });

  it('returns an assignment change with the caller columns', async () => {
    editable();
    prisma.requirementAssignment.findFirst.mockResolvedValueOnce({ id: id(9) });
    await service.unassign(caller('TL'), id(20), id(5));
    expect(prisma.requirement.findFirstOrThrow).toHaveBeenCalledWith({
      where: { id: id(20) },
      select: requirementSelect(caller('TL')),
    });
  });

  it('a write outside the scope, or on an archived requirement, is a 404', async () => {
    prisma.requirement.findFirst.mockResolvedValueOnce(null);
    await expect(
      service.update(caller('MANAGER'), id(20), { title: 'Deepa' }),
    ).rejects.toThrow(NotFoundException);
    expect(prisma.requirement.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            { id: id(20) },
            { client: { managerId: id(1) } },
            { archivedAt: null },
          ],
        },
      }),
    );
    expect(prisma.requirement.update).not.toHaveBeenCalled();
  });

  describe('update writes the change log (T-460, D-067)', () => {
    const before = {
      status: 'OPEN',
      openings: 2,
      priority: 'MEDIUM',
      feePaise: null,
    };

    beforeEach(() => {
      prisma.requirement.findFirst.mockResolvedValueOnce({ id: id(20) });
      prisma.$queryRaw.mockResolvedValueOnce([before]);
    });

    it('a status, openings or fee move writes one row with both sides, by the caller', async () => {
      prisma.requirement.update.mockResolvedValueOnce({
        ...before,
        status: 'CLOSED',
        feePaise: 1_500_000,
      });
      await service.update(caller('BOSS'), id(20), {
        status: 'CLOSED',
        feePaise: 1_500_000,
      });
      expect(prisma.requirementChange.create).toHaveBeenCalledExactlyOnceWith({
        data: {
          requirementId: id(20),
          fromStatus: 'OPEN',
          toStatus: 'CLOSED',
          fromOpenings: 2,
          toOpenings: 2,
          fromPriority: 'MEDIUM',
          toPriority: 'MEDIUM',
          fromFeePaise: null,
          toFeePaise: 1_500_000,
          customFieldIds: [],
          changedById: id(1),
        },
      });
      // The response is read again with the caller's columns.
      expect(prisma.requirement.findFirstOrThrow).toHaveBeenCalledWith({
        where: { id: id(20) },
        select: requirementSelect(caller('BOSS')),
      });
    });

    it('a Manager cannot put it on hold or close it directly, the Owner can (T-1734)', async () => {
      await expect(
        service.update(caller('MANAGER'), id(20), { status: 'ON_HOLD' }),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.requirement.update).not.toHaveBeenCalled();
      expect(prisma.requirementChange.create).not.toHaveBeenCalled();
    });

    it('a Manager may reopen, and may resend the status it already has (T-1734)', async () => {
      prisma.$queryRaw
        .mockReset()
        .mockResolvedValueOnce([{ ...before, status: 'ON_HOLD' }]);
      prisma.requirement.update.mockResolvedValueOnce(before);
      await service.update(caller('MANAGER'), id(20), { status: 'OPEN' });
      expect(prisma.requirement.update).toHaveBeenCalledTimes(1);
    });

    it('an edit that leaves all four as they were writes no row', async () => {
      prisma.requirement.update.mockResolvedValueOnce(before);
      await service.update(caller('MANAGER'), id(20), {
        title: 'Deepa',
        status: 'OPEN',
      });
      expect(prisma.requirementChange.create).not.toHaveBeenCalled();
    });

    it('a requirement archived before the lock is a 404 and is not written', async () => {
      prisma.$queryRaw.mockReset().mockResolvedValueOnce([]);
      await expect(
        service.update(caller('MANAGER'), id(20), { status: 'CLOSED' }),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.requirement.update).not.toHaveBeenCalled();
      expect(prisma.requirementChange.create).not.toHaveBeenCalled();
    });
  });

  it('archives only an active row, recording the caller as who archived it (T-461)', async () => {
    prisma.requirement.findFirst.mockResolvedValueOnce({ id: id(20) });
    await service.archive(caller('MANAGER'), id(20));
    expect(prisma.requirement.updateMany).toHaveBeenCalledWith({
      where: { id: id(20), archivedAt: null },
      data: { archivedAt: expect.any(Date), archivedById: id(1) },
    });
  });

  it('an archive that lost a race to another archive is a 404', async () => {
    prisma.requirement.findFirst.mockResolvedValueOnce({ id: id(20) });
    prisma.requirement.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(service.archive(caller('BOSS'), id(20))).rejects.toThrow(
      NotFoundException,
    );
    expect(prisma.requirement.findFirstOrThrow).not.toHaveBeenCalled();
  });

  describe('approval (T-837, D-234 to D-236)', () => {
    const named = (role: 'BOSS' | 'MANAGER', n: number) => ({
      ...caller(role),
      id: id(n),
      name: 'Deepa',
    });
    const pending = () =>
      prisma.requirement.findFirst
        .mockResolvedValueOnce({ id: id(20) })
        .mockResolvedValueOnce({
          approvalStatus: 'PENDING',
          title: 'Deepa job',
          client: { name: 'Deepa Traders', managerId: id(2) },
        });

    it('locks the requirement before it reads who submitted it', async () => {
      pending();
      const order: string[] = [];
      prisma.$queryRaw.mockImplementation(() => {
        order.push('lock');
        return Promise.resolve([{ id: id(20) }]);
      });
      prisma.requirementApprovalChange.findFirst.mockImplementationOnce(() => {
        order.push('submitter');
        return Promise.resolve({ changedById: id(2) });
      });
      await service.approve(named('BOSS', 1), id(20));
      expect(order.slice(0, 2)).toEqual(['lock', 'submitter']);
      expect(prisma.requirementApprovalChange.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          fromStatus: 'PENDING',
          toStatus: 'APPROVED',
          changedById: id(1),
        }),
      });
    });

    it('refuses a Manager deciding the request they submitted (403), but not the Owner', async () => {
      prisma.requirement.findFirst.mockResolvedValueOnce({ id: id(20) });
      prisma.requirementApprovalChange.findFirst.mockResolvedValueOnce({
        changedById: id(2),
      });
      await expect(
        service.approve(named('MANAGER', 2), id(20)),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.requirement.updateMany).not.toHaveBeenCalled();
      pending();
      prisma.requirementApprovalChange.findFirst.mockResolvedValueOnce({
        changedById: id(1),
      });
      await service.approve(named('BOSS', 1), id(20));
      expect(prisma.requirement.updateMany).toHaveBeenCalledTimes(1);
    });

    it('is a 409 when the requirement is not waiting for a decision', async () => {
      prisma.requirement.findFirst
        .mockResolvedValueOnce({ id: id(20) })
        .mockResolvedValueOnce({
          approvalStatus: 'APPROVED',
          title: 'Deepa job',
          client: { name: 'Deepa Traders', managerId: id(2) },
        });
      prisma.requirementApprovalChange.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.reject(named('BOSS', 1), id(20), { reason: 'No.' }),
      ).rejects.toThrow(ConflictException);
      expect(prisma.requirementApprovalChange.create).not.toHaveBeenCalled();
    });
  });

  describe('vendor publication (T-848, D-210)', () => {
    it('flips the flag with a guarded update and logs it by the caller', async () => {
      prisma.requirement.findFirst.mockResolvedValueOnce({ id: id(20) });
      await service.setVendorPublication(caller('MANAGER'), id(20), {
        published: true,
      });
      expect(prisma.requirement.updateMany).toHaveBeenCalledWith({
        where: {
          id: id(20),
          archivedAt: null,
          publishedToVendors: false,
          approvalStatus: 'APPROVED',
        },
        data: { publishedToVendors: true, publishedAt: expect.any(Date) },
      });
      expect(
        prisma.requirementVendorPublicationChange.create,
      ).toHaveBeenCalledWith({
        data: { requirementId: id(20), published: true, changedById: id(1) },
      });
    });

    it('a repeat, or a lost race, is a 409 and writes no log row', async () => {
      prisma.requirement.findFirst.mockResolvedValueOnce({ id: id(20) });
      prisma.requirement.updateMany.mockResolvedValueOnce({ count: 0 });
      await expect(
        service.setVendorPublication(caller('BOSS'), id(20), {
          published: false,
        }),
      ).rejects.toThrow(ConflictException);
      expect(
        prisma.requirementVendorPublicationChange.create,
      ).not.toHaveBeenCalled();
    });

    it('outside the scope or archived is a 404 before anything is written', async () => {
      prisma.requirement.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.setVendorPublication(caller('MANAGER'), id(20), {
          published: true,
        }),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.requirement.updateMany).not.toHaveBeenCalled();
    });
  });

  it('assigns someone the caller may assign, recording who assigned', async () => {
    editable();
    prisma.user.findFirst.mockResolvedValueOnce({ id: id(5) });
    prisma.requirementAssignment.findFirst.mockResolvedValueOnce(null);
    await service.assign(caller('TL'), id(20), { userId: id(5) });
    expect(prisma.user.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            { id: id(5) },
            { archivedAt: null },
            assignableScope(caller('TL')),
          ],
        },
      }),
    );
    expect(prisma.$queryRaw).toHaveBeenCalledOnce();
    expect(prisma.requirementAssignment.count).toHaveBeenCalledWith({
      where: { requirementId: id(20) },
    });
    expect(prisma.requirementAssignment.create).toHaveBeenCalledWith({
      data: { requirementId: id(20), userId: id(5), assignedById: id(1) },
    });
  });

  it('refuses someone outside the assignable scope (400)', async () => {
    editable();
    prisma.user.findFirst.mockResolvedValueOnce(null);
    await expect(
      service.assign(caller('TL'), id(20), { userId: id(5) }),
    ).rejects.toThrow(
      new BadRequestException(
        'Choose yourself or one of your active recruiters.',
      ),
    );
    expect(prisma.requirementAssignment.create).not.toHaveBeenCalled();
  });

  it('refuses a second assignment of the same person (409)', async () => {
    editable();
    prisma.user.findFirst.mockResolvedValueOnce({ id: id(5) });
    prisma.requirementAssignment.findFirst.mockResolvedValueOnce({ id: id(9) });
    await expect(
      service.assign(caller('BOSS'), id(20), { userId: id(5) }),
    ).rejects.toThrow(ConflictException);
  });

  it('loses a race to assign the same person with the same clear 409', async () => {
    editable();
    prisma.user.findFirst.mockResolvedValueOnce({ id: id(5) });
    prisma.requirementAssignment.findFirst.mockResolvedValueOnce(null);
    prisma.requirementAssignment.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '7.10.0',
      }),
    );
    await expect(
      service.assign(caller('BOSS'), id(20), { userId: id(5) }),
    ).rejects.toThrow(
      new ConflictException(
        'This person is already assigned to this requirement.',
      ),
    );
  });

  it('a requirement archived before the lock is a 404', async () => {
    editable();
    prisma.user.findFirst.mockResolvedValueOnce({ id: id(5) });
    prisma.requirementAssignment.findFirst.mockResolvedValueOnce(null);
    prisma.$queryRaw.mockResolvedValueOnce([]);
    await expect(
      service.assign(caller('BOSS'), id(20), { userId: id(5) }),
    ).rejects.toThrow(NotFoundException);
    expect(prisma.requirementAssignment.create).not.toHaveBeenCalled();
  });

  it(`refuses more than ${MAX_ASSIGNEES} people`, async () => {
    editable(MAX_ASSIGNEES);
    prisma.user.findFirst.mockResolvedValueOnce({ id: id(5) });
    prisma.requirementAssignment.findFirst.mockResolvedValueOnce(null);
    await expect(
      service.assign(caller('BOSS'), id(20), { userId: id(5) }),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.requirementAssignment.create).not.toHaveBeenCalled();
  });

  it('removes only an assignment of someone the caller may assign', async () => {
    editable();
    prisma.requirementAssignment.findFirst.mockResolvedValueOnce(null);
    await expect(
      service.unassign(caller('MANAGER'), id(20), id(5)),
    ).rejects.toThrow(new NotFoundException('This assignment was not found.'));
    expect(prisma.requirementAssignment.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          requirementId: id(20),
          userId: id(5),
          user: assignableScope(caller('MANAGER')),
        },
      }),
    );
    expect(prisma.requirementAssignment.deleteMany).not.toHaveBeenCalled();
    expect(prisma.requirementAssignmentChange.create).not.toHaveBeenCalled();
  });

  it('writes an ASSIGNED trail row with the assignment, by the caller', async () => {
    editable();
    prisma.user.findFirst.mockResolvedValueOnce({ id: id(5) });
    prisma.requirementAssignment.findFirst.mockResolvedValueOnce(null);
    await service.assign(caller('TL'), id(20), { userId: id(5) });
    expect(prisma.requirementAssignmentChange.create).toHaveBeenCalledWith({
      data: {
        requirementId: id(20),
        userId: id(5),
        action: 'ASSIGNED',
        changedById: id(1),
      },
    });
  });

  it('deletes the assignment and writes a REMOVED trail row together', async () => {
    editable();
    prisma.requirementAssignment.findFirst.mockResolvedValueOnce({ id: id(9) });
    await service.unassign(caller('MANAGER'), id(20), id(5));
    expect(prisma.requirementAssignment.deleteMany).toHaveBeenCalledWith({
      where: { id: id(9) },
    });
    expect(prisma.requirementAssignmentChange.create).toHaveBeenCalledWith({
      data: {
        requirementId: id(20),
        userId: id(5),
        action: 'REMOVED',
        changedById: id(1),
      },
    });
  });

  it('a removal that lost a race is a 404 and writes no trail row', async () => {
    editable();
    prisma.requirementAssignment.findFirst.mockResolvedValueOnce({ id: id(9) });
    prisma.requirementAssignment.deleteMany.mockResolvedValueOnce({ count: 0 });
    await expect(
      service.unassign(caller('MANAGER'), id(20), id(5)),
    ).rejects.toThrow(NotFoundException);
    expect(prisma.requirementAssignmentChange.create).not.toHaveBeenCalled();
  });

  describe('recruiter reassignment and assignment error branches', () => {
    it('loses a race with another assign for the same person (P2002 -> 409)', async () => {
      editable();
      prisma.user.findFirst.mockResolvedValueOnce({ id: id(5) });
      prisma.requirementAssignment.findFirst.mockResolvedValueOnce(null);
      prisma.requirementAssignment.create.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
          code: 'P2002',
          clientVersion: '7.10.0',
        }),
      );
      await expect(
        service.assign(caller('TL'), id(20), { userId: id(5) }),
      ).rejects.toThrow(ConflictException);
      expect(prisma.requirementAssignmentChange.create).not.toHaveBeenCalled();
    });

    it('rethrows unexpected database error during assign', async () => {
      editable();
      prisma.user.findFirst.mockResolvedValueOnce({ id: id(5) });
      prisma.requirementAssignment.findFirst.mockResolvedValueOnce(null);
      const dbErr = new Error('database connection reset');
      prisma.requirementAssignment.create.mockRejectedValueOnce(dbErr);
      await expect(
        service.assign(caller('TL'), id(20), { userId: id(5) }),
      ).rejects.toThrow(dbErr);
    });

    it('refuses unassign if caller cannot edit requirement (archived or out of scope)', async () => {
      prisma.requirement.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.unassign(caller('TL'), id(20), id(5)),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.requirementAssignment.findFirst).not.toHaveBeenCalled();
    });

    it('gives specific notAssignable message for Manager and Boss roles', async () => {
      editable();
      prisma.user.findFirst.mockResolvedValue(null);
      await expect(
        service.assign(caller('MANAGER'), id(20), { userId: id(5) }),
      ).rejects.toThrow(
        new BadRequestException(
          'Choose an active team lead or recruiter from your own team.',
        ),
      );

      editable();
      await expect(
        service.assign(caller('BOSS'), id(20), { userId: id(5) }),
      ).rejects.toThrow(
        new BadRequestException('Choose an active team lead or recruiter.'),
      );
    });

    it('maps assignments and supports assigneeId filter in list', async () => {
      prisma.requirement.findMany.mockResolvedValueOnce([
        {
          ...row,
          assignments: [
            {
              user: { id: id(5), name: 'Recruiter' },
              assignedBy: { id: id(1), name: 'Manager' },
              createdAt: new Date('2026-10-10T10:00:00Z'),
            },
          ],
        },
      ]);
      const res = await service.list(caller('BOSS'), {
        page: 1,
        pageSize: 20,
        assigneeId: id(5),
      });
      expect(res.items[0].assignments).toEqual([
        {
          user: { id: id(5), name: 'Recruiter' },
          assignedBy: { id: id(1), name: 'Manager' },
          assignedAt: '2026-10-10T10:00:00.000Z',
        },
      ]);
      expect(prisma.requirement.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            AND: expect.arrayContaining([
              { assignments: { some: { userId: id(5) } } },
            ]),
          }),
        }),
      );
    });
  });

  describe('requirement status cascades and change tracking', () => {
    it('logs status transition from OPEN to CLOSED when closing requirement', async () => {
      prisma.requirement.findFirst.mockResolvedValueOnce({ id: id(20) });
      prisma.$queryRaw.mockResolvedValueOnce([
        { status: 'OPEN', openings: 2, priority: 'MEDIUM', feePaise: 10000 },
      ]);
      prisma.requirement.update.mockResolvedValueOnce({
        status: 'CLOSED',
        openings: 2,
        priority: 'MEDIUM',
        feePaise: 10000,
      });

      await service.update(caller('BOSS'), id(20), { status: 'CLOSED' });

      expect(prisma.requirementChange.create).toHaveBeenCalledWith({
        data: {
          requirementId: id(20),
          fromStatus: 'OPEN',
          toStatus: 'CLOSED',
          fromOpenings: 2,
          toOpenings: 2,
          fromPriority: 'MEDIUM',
          toPriority: 'MEDIUM',
          fromFeePaise: 10000,
          toFeePaise: 10000,
          customFieldIds: [],
          changedById: id(1),
        },
      });
    });

    it('does not log change when status, openings, priority, and fee are unchanged', async () => {
      prisma.requirement.findFirst.mockResolvedValueOnce({ id: id(20) });
      prisma.$queryRaw.mockResolvedValueOnce([
        { status: 'OPEN', openings: 2, priority: 'MEDIUM', feePaise: 10000 },
      ]);
      prisma.requirement.update.mockResolvedValueOnce({
        status: 'OPEN',
        openings: 2,
        priority: 'MEDIUM',
        feePaise: 10000,
      });

      await service.update(caller('MANAGER'), id(20), {
        title: 'Updated title only',
      });

      expect(prisma.requirementChange.create).not.toHaveBeenCalled();
    });

    it('throws NotFoundException on update if requirement locked row is not found (archived concurrently)', async () => {
      prisma.requirement.findFirst.mockResolvedValueOnce({ id: id(20) });
      prisma.$queryRaw.mockResolvedValueOnce([]);

      await expect(
        service.update(caller('MANAGER'), id(20), { status: 'CLOSED' }),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.requirement.update).not.toHaveBeenCalled();
    });
  });

  describe('assignmentChanges and changes history', () => {
    it('assignmentChanges throws 404 when requirement not in scope', async () => {
      prisma.requirement.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.assignmentChanges(caller('RECRUITER'), id(20), {
          page: 1,
          pageSize: 20,
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('assignmentChanges returns paginated trail with ISO dates', async () => {
      prisma.requirement.findFirst.mockResolvedValueOnce({ id: id(20) });
      prisma.requirementAssignmentChange.findMany = vi
        .fn()
        .mockResolvedValueOnce([
          {
            id: id(100),
            action: 'ASSIGNED',
            user: { id: id(5), name: 'Recruiter' },
            changedBy: { id: id(1), name: 'TL' },
            createdAt: new Date('2026-10-10T12:00:00Z'),
          },
        ]);
      prisma.requirementAssignmentChange.count = vi
        .fn()
        .mockResolvedValueOnce(1);

      const res = await service.assignmentChanges(caller('TL'), id(20), {
        page: 1,
        pageSize: 20,
      });

      expect(res.total).toBe(1);
      expect(res.items[0]).toEqual({
        id: id(100),
        action: 'ASSIGNED',
        user: { id: id(5), name: 'Recruiter' },
        changedBy: { id: id(1), name: 'TL' },
        createdAt: '2026-10-10T12:00:00.000Z',
      });
    });

    it('changes throws 404 when requirement not in scope', async () => {
      prisma.requirement.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.changes(caller('MANAGER'), id(20), { page: 1, pageSize: 20 }),
      ).rejects.toThrow(NotFoundException);
    });

    it.each<Role>(['TL', 'RECRUITER', 'ACCOUNTS'])(
      'changes refuses a %s before reading anything (fee values, T-1730)',
      async (role) => {
        await expect(
          service.changes(caller(role), id(20), { page: 1, pageSize: 20 }),
        ).rejects.toThrow(ForbiddenException);
        expect(prisma.requirement.findFirst).not.toHaveBeenCalled();
      },
    );

    it('changes returns paginated requirement field changes with ISO dates', async () => {
      prisma.requirement.findFirst.mockResolvedValueOnce({ id: id(20) });
      prisma.requirementChange.findMany = vi.fn().mockResolvedValueOnce([
        {
          id: id(200),
          fromStatus: 'OPEN',
          toStatus: 'CLOSED',
          fromOpenings: 2,
          toOpenings: 0,
          fromPriority: 'HIGH',
          toPriority: 'LOW',
          fromFeePaise: 50000,
          toFeePaise: 0,
          changedBy: { id: id(1), name: 'Boss' },
          createdAt: new Date('2026-10-10T14:00:00Z'),
        },
      ]);
      prisma.requirementChange.count = vi.fn().mockResolvedValueOnce(1);

      const res = await service.changes(caller('BOSS'), id(20), {
        page: 1,
        pageSize: 20,
      });

      expect(res.total).toBe(1);
      expect(res.items[0]).toEqual({
        id: id(200),
        fromStatus: 'OPEN',
        toStatus: 'CLOSED',
        fromOpenings: 2,
        toOpenings: 0,
        fromPriority: 'HIGH',
        toPriority: 'LOW',
        fromFeePaise: 50000,
        toFeePaise: 0,
        changedBy: { id: id(1), name: 'Boss' },
        createdAt: '2026-10-10T14:00:00.000Z',
      });
    });
  });
});

describe('RequirementsService.assignMany (T-2445, D-22445)', () => {
  const owner = caller('BOSS');
  const done = { id: id(20), title: 'Deepa role' };
  let prisma: {
    requirement: { findFirst: ReturnType<typeof vi.fn> };
    user: { findMany: ReturnType<typeof vi.fn> };
    vendor: Record<'findMany' | 'findUnique', ReturnType<typeof vi.fn>>;
    requirementAssignment: Record<
      'findMany' | 'count' | 'createMany',
      ReturnType<typeof vi.fn>
    >;
    requirementAssignmentChange: { createMany: ReturnType<typeof vi.fn> };
    vendorRequirement: Record<
      'findMany' | 'createMany',
      ReturnType<typeof vi.fn>
    >;
    $queryRaw: ReturnType<typeof vi.fn>;
    $transaction: ReturnType<typeof vi.fn>;
  };
  let service: RequirementsService;

  /** Nothing anywhere was written: no transaction, no rows. */
  const nothingWritten = () => {
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.requirementAssignment.createMany).not.toHaveBeenCalled();
    expect(
      prisma.requirementAssignmentChange.createMany,
    ).not.toHaveBeenCalled();
    expect(prisma.vendorRequirement.createMany).not.toHaveBeenCalled();
  };

  /** The 400 body of a refused send. */
  const refusal = async (promise: Promise<unknown>) => {
    const error = await promise.then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(BadRequestException);
    return (error as BadRequestException).getResponse() as {
      code: string;
      ids: string[];
      message: string[];
      fields: Record<string, string[]>;
    };
  };

  beforeEach(() => {
    prisma = {
      requirement: { findFirst: vi.fn().mockResolvedValue({ id: id(20) }) },
      user: { findMany: vi.fn() },
      vendor: {
        findMany: vi.fn(),
        findUnique: vi
          .fn()
          .mockResolvedValue({ verificationStatus: 'APPROVED' }),
      },
      requirementAssignment: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
        createMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      requirementAssignmentChange: {
        createMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      vendorRequirement: {
        findMany: vi.fn().mockResolvedValue([]),
        createMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      $queryRaw: vi.fn().mockResolvedValue([{ id: id(20) }]),
      $transaction: vi.fn((work: (tx: unknown) => Promise<unknown>) =>
        work(prisma),
      ),
    };
    service = new RequirementsService(prisma as unknown as PrismaService);
    // The re-read after the change is `read`, covered by the single-assign cases; here it only returns.
    vi.spyOn(
      service as unknown as { read: () => Promise<unknown> },
      'read',
    ).mockResolvedValue(done);
  });

  it.each<Role>(['BOSS', 'MANAGER', 'TL'])(
    'a %s puts several people on in one transaction, each with an ASSIGNED trail row',
    async (role) => {
      const who = caller(role);
      prisma.user.findMany.mockResolvedValueOnce([
        { id: id(5) },
        { id: id(6) },
      ]);
      const result = await service.assignMany(
        who,
        id(20),
        { userIds: [id(5), id(6)] },
        false,
      );
      expect(prisma.requirement.findFirst).toHaveBeenCalledWith({
        where: {
          AND: [{ id: id(20) }, requirementScope(who), { archivedAt: null }],
        },
        select: { id: true },
      });
      expect(prisma.user.findMany).toHaveBeenCalledWith({
        where: {
          AND: [
            { id: { in: [id(5), id(6)] } },
            { archivedAt: null },
            assignableScope(who),
          ],
        },
        select: { id: true },
      });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
      expect(prisma.requirementAssignment.createMany).toHaveBeenCalledWith({
        data: [
          { requirementId: id(20), userId: id(5), assignedById: id(1) },
          { requirementId: id(20), userId: id(6), assignedById: id(1) },
        ],
      });
      expect(
        prisma.requirementAssignmentChange.createMany,
      ).toHaveBeenCalledWith({
        data: [
          {
            requirementId: id(20),
            userId: id(5),
            action: 'ASSIGNED',
            changedById: id(1),
          },
          {
            requirementId: id(20),
            userId: id(6),
            action: 'ASSIGNED',
            changedById: id(1),
          },
        ],
      });
      expect(prisma.vendor.findMany).not.toHaveBeenCalled();
      expect(prisma.vendorRequirement.createMany).not.toHaveBeenCalled();
      expect(result).toEqual({
        requirement: done,
        addedUserIds: [id(5), id(6)],
        skippedUserIds: [],
        addedVendorIds: [],
        skippedVendorIds: [],
      });
    },
  );

  it.each<Role>(['BOSS', 'MANAGER'])(
    'a %s shares with several vendors in scope, active and approved, as the caller',
    async (role) => {
      const who = caller(role);
      prisma.vendor.findMany.mockResolvedValueOnce([
        { id: id(40) },
        { id: id(41) },
      ]);
      const result = await service.assignMany(
        who,
        id(20),
        { vendorIds: [id(40), id(41)] },
        true,
      );
      expect(prisma.vendor.findMany).toHaveBeenCalledWith({
        where: {
          AND: [
            { id: { in: [id(40), id(41)] } },
            vendorScope(who),
            { archivedAt: null },
          ],
        },
        select: { id: true },
      });
      expect(prisma.vendor.findUnique).toHaveBeenCalledTimes(2);
      expect(prisma.vendorRequirement.findMany).toHaveBeenCalledWith({
        where: { requirementId: id(20), vendorId: { in: [id(40), id(41)] } },
        select: { vendorId: true },
      });
      expect(prisma.vendorRequirement.createMany).toHaveBeenCalledWith({
        data: [
          { requirementId: id(20), vendorId: id(40), assignedById: id(1) },
          { requirementId: id(20), vendorId: id(41), assignedById: id(1) },
        ],
      });
      // No people named: no people read, counted or written.
      expect(prisma.user.findMany).not.toHaveBeenCalled();
      expect(prisma.requirementAssignment.count).not.toHaveBeenCalled();
      expect(prisma.requirementAssignment.createMany).not.toHaveBeenCalled();
      expect(result.addedVendorIds).toEqual([id(40), id(41)]);
    },
  );

  it('the vendor read for a Manager is limited to the vendors they own', async () => {
    prisma.vendor.findMany.mockResolvedValueOnce([{ id: id(40) }]);
    await service.assignMany(
      caller('MANAGER'),
      id(20),
      { vendorIds: [id(40)] },
      true,
    );
    expect(prisma.vendor.findMany.mock.calls[0][0].where.AND[1]).toEqual({
      ownerId: id(1),
    });
  });

  it('sends people and vendors together in one request', async () => {
    prisma.user.findMany.mockResolvedValueOnce([{ id: id(5) }]);
    prisma.vendor.findMany.mockResolvedValueOnce([{ id: id(40) }]);
    const result = await service.assignMany(
      owner,
      id(20),
      { userIds: [id(5)], vendorIds: [id(40)] },
      true,
    );
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.requirementAssignment.createMany).toHaveBeenCalledTimes(1);
    expect(prisma.vendorRequirement.createMany).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      addedUserIds: [id(5)],
      addedVendorIds: [id(40)],
    });
  });

  it.each([
    ['both lists left out', {}],
    ['both lists empty', { userIds: [], vendorIds: [] }],
  ])('%s is 400 NOTHING_CHOSEN before any read', async (_, dto) => {
    const body = await refusal(service.assignMany(owner, id(20), dto, true));
    expect(body.code).toBe('NOTHING_CHOSEN');
    expect(body.message).toEqual(['Choose at least one person or vendor.']);
    expect(body.fields).toEqual({
      userIds: ['Choose at least one person or vendor.'],
    });
    expect(prisma.requirement.findFirst).not.toHaveBeenCalled();
    nothingWritten();
  });

  it.each<Role>(['TL', 'MANAGER'])(
    'vendors without the vendors assign permission are 403 for a %s, nothing read or written',
    async (role) => {
      await expect(
        service.assignMany(
          caller(role),
          id(20),
          { userIds: [id(5)], vendorIds: [id(40)] },
          false,
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.requirement.findFirst).not.toHaveBeenCalled();
      nothingWritten();
    },
  );

  it('a requirement out of scope or archived is 404 and nothing is written', async () => {
    prisma.requirement.findFirst.mockResolvedValueOnce(null);
    await expect(
      service.assignMany(caller('TL'), id(20), { userIds: [id(5)] }, false),
    ).rejects.toThrow(new NotFoundException('This requirement was not found.'));
    expect(prisma.user.findMany).not.toHaveBeenCalled();
    nothingWritten();
  });

  it('a requirement archived between the check and the lock is 404 and nothing is written', async () => {
    prisma.user.findMany.mockResolvedValueOnce([{ id: id(5) }]);
    prisma.$queryRaw.mockResolvedValueOnce([]);
    await expect(
      service.assignMany(owner, id(20), { userIds: [id(5)] }, false),
    ).rejects.toThrow(NotFoundException);
    expect(prisma.requirementAssignment.createMany).not.toHaveBeenCalled();
  });

  it.each<[Role, string]>([
    ['BOSS', 'Choose an active team lead or recruiter.'],
    ['MANAGER', 'Choose an active team lead or recruiter from your own team.'],
    ['TL', 'Choose yourself or one of your active recruiters.'],
    ['RECRUITER', 'Choose an active team lead or recruiter.'],
    ['ACCOUNTS', 'Choose an active team lead or recruiter.'],
  ])(
    'a %s naming one person outside their line, archived or missing is 400 NOT_ASSIGNABLE with that id, nothing written',
    async (role, sentence) => {
      prisma.user.findMany.mockResolvedValueOnce([{ id: id(5) }]);
      const body = await refusal(
        service.assignMany(
          caller(role),
          id(20),
          { userIds: [id(5), id(6)] },
          false,
        ),
      );
      expect(body).toMatchObject({
        code: 'NOT_ASSIGNABLE',
        ids: [id(6)],
        message: [sentence],
        fields: { userIds: [sentence] },
      });
      nothingWritten();
    },
  );

  it.each<Role>(['RECRUITER', 'ACCOUNTS'])(
    'a %s reads people through a scope that matches nobody',
    async (role) => {
      prisma.user.findMany.mockResolvedValueOnce([]);
      await refusal(
        service.assignMany(caller(role), id(20), { userIds: [id(5)] }, false),
      );
      expect(prisma.user.findMany).toHaveBeenCalledWith({
        where: {
          AND: [
            { id: { in: [id(5)] } },
            { archivedAt: null },
            { id: { in: [] } },
          ],
        },
        select: { id: true },
      });
    },
  );

  it('a vendor archived, of another agency or another manager is 400 VENDOR_UNAVAILABLE with its id, people not written either', async () => {
    prisma.user.findMany.mockResolvedValueOnce([{ id: id(5) }]);
    prisma.vendor.findMany.mockResolvedValueOnce([{ id: id(40) }]);
    const body = await refusal(
      service.assignMany(
        caller('MANAGER'),
        id(20),
        { userIds: [id(5)], vendorIds: [id(40), id(41)] },
        true,
      ),
    );
    expect(body).toMatchObject({
      code: 'VENDOR_UNAVAILABLE',
      ids: [id(41)],
      fields: { vendorIds: ['Choose an active vendor you manage.'] },
    });
    expect(prisma.vendor.findUnique).not.toHaveBeenCalled();
    nothingWritten();
  });

  it('a vendor not approved yet is 400 VENDOR_NOT_APPROVED with its id, nothing written', async () => {
    prisma.vendor.findMany.mockResolvedValueOnce([
      { id: id(40) },
      { id: id(41) },
    ]);
    prisma.vendor.findUnique
      .mockResolvedValueOnce({ verificationStatus: 'APPROVED' })
      .mockResolvedValueOnce({ verificationStatus: 'PENDING_REVIEW' });
    const body = await refusal(
      service.assignMany(owner, id(20), { vendorIds: [id(40), id(41)] }, true),
    );
    expect(body).toMatchObject({
      code: 'VENDOR_NOT_APPROVED',
      ids: [id(41)],
      message: ['This vendor has not been approved yet.'],
    });
    nothingWritten();
  });

  it('an unexpected error in the approval check is rethrown, not turned into a 400', async () => {
    prisma.vendor.findMany.mockResolvedValueOnce([{ id: id(40) }]);
    const boom = new Error('database connection reset');
    prisma.vendor.findUnique.mockRejectedValueOnce(boom);
    await expect(
      service.assignMany(owner, id(20), { vendorIds: [id(40)] }, true),
    ).rejects.toThrow(boom);
    nothingWritten();
  });

  it('skips people and vendors already on it: no second row, no second trail row', async () => {
    prisma.user.findMany.mockResolvedValueOnce([{ id: id(5) }, { id: id(6) }]);
    prisma.vendor.findMany.mockResolvedValueOnce([
      { id: id(40) },
      { id: id(41) },
    ]);
    prisma.requirementAssignment.findMany.mockResolvedValueOnce([
      { userId: id(5) },
    ]);
    prisma.vendorRequirement.findMany.mockResolvedValueOnce([
      { vendorId: id(41) },
    ]);
    const result = await service.assignMany(
      owner,
      id(20),
      { userIds: [id(5), id(6)], vendorIds: [id(40), id(41)] },
      true,
    );
    expect(prisma.requirementAssignment.findMany).toHaveBeenCalledWith({
      where: { requirementId: id(20), userId: { in: [id(5), id(6)] } },
      select: { userId: true },
    });
    expect(prisma.requirementAssignment.createMany).toHaveBeenCalledWith({
      data: [{ requirementId: id(20), userId: id(6), assignedById: id(1) }],
    });
    expect(prisma.requirementAssignmentChange.createMany).toHaveBeenCalledWith({
      data: [
        {
          requirementId: id(20),
          userId: id(6),
          action: 'ASSIGNED',
          changedById: id(1),
        },
      ],
    });
    expect(prisma.vendorRequirement.createMany).toHaveBeenCalledWith({
      data: [{ requirementId: id(20), vendorId: id(40), assignedById: id(1) }],
    });
    expect(result).toEqual({
      requirement: done,
      addedUserIds: [id(6)],
      skippedUserIds: [id(5)],
      addedVendorIds: [id(40)],
      skippedVendorIds: [id(41)],
    });
  });

  it('everyone already on it is a success that writes nothing and does not count the cap', async () => {
    prisma.user.findMany.mockResolvedValueOnce([{ id: id(5) }]);
    prisma.requirementAssignment.findMany.mockResolvedValueOnce([
      { userId: id(5) },
    ]);
    const result = await service.assignMany(
      owner,
      id(20),
      { userIds: [id(5)] },
      false,
    );
    expect(prisma.requirementAssignment.count).not.toHaveBeenCalled();
    expect(prisma.requirementAssignment.createMany).not.toHaveBeenCalled();
    expect(
      prisma.requirementAssignmentChange.createMany,
    ).not.toHaveBeenCalled();
    expect(result.skippedUserIds).toEqual([id(5)]);
  });

  it('repeated ids in the body are one target', async () => {
    prisma.user.findMany.mockResolvedValueOnce([{ id: id(5) }]);
    prisma.vendor.findMany.mockResolvedValueOnce([{ id: id(40) }]);
    await service.assignMany(
      owner,
      id(20),
      { userIds: [id(5), id(5)], vendorIds: [id(40), id(40)] },
      true,
    );
    expect(prisma.user.findMany.mock.calls[0][0].where.AND[0]).toEqual({
      id: { in: [id(5)] },
    });
    expect(prisma.vendor.findUnique).toHaveBeenCalledTimes(1);
    expect(
      prisma.requirementAssignment.createMany.mock.calls[0][0].data,
    ).toHaveLength(1);
    expect(
      prisma.vendorRequirement.createMany.mock.calls[0][0].data,
    ).toHaveLength(1);
  });

  it('allows exactly MAX_ASSIGNEES people, and refuses one more with nothing written', async () => {
    prisma.user.findMany.mockResolvedValue([{ id: id(5) }, { id: id(6) }]);
    prisma.requirementAssignment.count.mockResolvedValueOnce(MAX_ASSIGNEES - 2);
    await service.assignMany(owner, id(20), { userIds: [id(5), id(6)] }, false);
    expect(prisma.requirementAssignment.createMany).toHaveBeenCalledTimes(1);

    prisma.requirementAssignment.createMany.mockClear();
    prisma.requirementAssignment.count.mockResolvedValueOnce(MAX_ASSIGNEES - 1);
    await expect(
      service.assignMany(owner, id(20), { userIds: [id(5), id(6)] }, false),
    ).rejects.toThrow(
      new BadRequestException(
        `A requirement can have at most ${MAX_ASSIGNEES} people assigned.`,
      ),
    );
    expect(prisma.requirementAssignment.createMany).not.toHaveBeenCalled();
  });

  it('a share that landed at the same time (P2002) is 409 try again', async () => {
    prisma.vendor.findMany.mockResolvedValueOnce([{ id: id(40) }]);
    prisma.vendorRequirement.createMany.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '7.10.0',
      }),
    );
    await expect(
      service.assignMany(owner, id(20), { vendorIds: [id(40)] }, true),
    ).rejects.toThrow(
      new ConflictException(
        'Someone changed who is on this requirement at the same time. Try again.',
      ),
    );
  });

  it('rethrows any other database error from the writes', async () => {
    prisma.user.findMany.mockResolvedValueOnce([{ id: id(5) }]);
    const boom = new Error('database connection reset');
    prisma.requirementAssignment.createMany.mockRejectedValueOnce(boom);
    await expect(
      service.assignMany(owner, id(20), { userIds: [id(5)] }, false),
    ).rejects.toThrow(boom);
  });
});
