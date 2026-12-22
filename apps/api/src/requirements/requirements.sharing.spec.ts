import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { Role } from '@fa/shared';
import { vendorScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { clearPayoutTermIn } from './requirement-payout-terms.service.js';
import {
  assignableScope,
  RequirementsService,
} from './requirements.service.js';

vi.mock('../common/activity-notice.js', () => ({ notifyActivity: vi.fn() }));
vi.mock('../clients/billing-terms.js', () => ({
  billingTermsFor: vi.fn(() => Promise.resolve(new Map())),
}));
vi.mock('./requirement-payout-terms.service.js', () => ({
  clearPayoutTermIn: vi.fn(),
}));
const audience = vi.hoisted(() => ({ audienceIds: vi.fn() }));
vi.mock('../common/notification-audience.js', () => audience);
const notices = vi.hoisted(() => ({ createNotifications: vi.fn() }));
vi.mock('../common/create-notifications.js', () => notices);

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const caller = (role: Role) => ({
  agencyId: id(900),
  id: id(1),
  role,
  reportsToId: null,
});
const REQ = id(20);

type Fn = ReturnType<typeof vi.fn>;

function build() {
  const prisma = {
    requirement: {
      findFirst: vi.fn().mockResolvedValue({ id: REQ }),
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        title: 'Deepa role',
        clientId: id(30),
        client: { name: 'Deepa Traders' },
      }),
    },
    user: {
      findMany: vi.fn(),
      findUniqueOrThrow: vi.fn().mockResolvedValue({ name: 'Tina' }),
    },
    vendor: { findMany: vi.fn() },
    requirementAssignment: {
      findMany: vi.fn().mockResolvedValue([]),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    requirementAssignmentChange: {
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    vendorRequirement: {
      findMany: vi.fn().mockResolvedValue([]),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    $queryRaw: vi.fn().mockResolvedValue([{ id: REQ }]),
    $transaction: vi.fn((work: (tx: unknown) => Promise<unknown>) =>
      work(prisma),
    ),
  };
  const service = new RequirementsService(
    prisma as unknown as PrismaService,
    { get: vi.fn().mockResolvedValue(30) } as never,
  );
  const done = { id: REQ };
  vi.spyOn(
    service as unknown as { read: () => Promise<unknown> },
    'read',
  ).mockResolvedValue(done);
  return { prisma, service, done };
}

const refusal = async (promise: Promise<unknown>) => {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(BadRequestException);
  return (error as BadRequestException).getResponse() as {
    code: string;
    ids: string[];
  };
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('RequirementsService.unassignMany (T-2454, D-22454)', () => {
  it('takes several people and vendors off: rows deleted, REMOVED trail rows, payout terms cleared', async () => {
    const { prisma, service, done } = build();
    const who = caller('MANAGER');
    prisma.user.findMany.mockResolvedValue([{ id: id(5) }, { id: id(6) }]);
    prisma.vendor.findMany.mockResolvedValue([{ id: id(40) }]);
    prisma.requirementAssignment.findMany.mockResolvedValue([
      { userId: id(5) },
      { userId: id(6) },
    ]);
    prisma.vendorRequirement.findMany.mockResolvedValue([{ vendorId: id(40) }]);
    const result = await service.unassignMany(
      who,
      REQ,
      { userIds: [id(5), id(6)], vendorIds: [id(40)] },
      true,
    );
    expect(prisma.user.findMany).toHaveBeenCalledWith({
      where: { AND: [{ id: { in: [id(5), id(6)] } }, assignableScope(who)] },
      select: { id: true },
    });
    expect(prisma.vendor.findMany).toHaveBeenCalledWith({
      where: { AND: [{ id: { in: [id(40)] } }, vendorScope(who)] },
      select: { id: true },
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.requirementAssignment.deleteMany).toHaveBeenCalledWith({
      where: { requirementId: REQ, userId: { in: [id(5), id(6)] } },
    });
    expect(prisma.requirementAssignmentChange.createMany).toHaveBeenCalledWith({
      data: [
        {
          requirementId: REQ,
          userId: id(5),
          action: 'REMOVED',
          changedById: id(1),
        },
        {
          requirementId: REQ,
          userId: id(6),
          action: 'REMOVED',
          changedById: id(1),
        },
      ],
    });
    expect(prisma.vendorRequirement.deleteMany).toHaveBeenCalledWith({
      where: { requirementId: REQ, vendorId: { in: [id(40)] } },
    });
    expect(clearPayoutTermIn).toHaveBeenCalledTimes(3);
    expect(clearPayoutTermIn).toHaveBeenCalledWith(
      prisma,
      REQ,
      { userId: id(5) },
      id(1),
    );
    expect(clearPayoutTermIn).toHaveBeenCalledWith(
      prisma,
      REQ,
      { vendorId: id(40) },
      id(1),
    );
    expect(result).toEqual({
      requirement: done,
      removedUserIds: [id(5), id(6)],
      skippedUserIds: [],
      removedVendorIds: [id(40)],
      skippedVendorIds: [],
    });
  });

  it('skips people and vendors that are not on it: no delete and no trail row for them', async () => {
    const { prisma, service } = build();
    prisma.user.findMany.mockResolvedValue([{ id: id(5) }, { id: id(6) }]);
    prisma.vendor.findMany.mockResolvedValue([{ id: id(40) }]);
    prisma.requirementAssignment.findMany.mockResolvedValue([
      { userId: id(5) },
    ]);
    const result = await service.unassignMany(
      caller('BOSS'),
      REQ,
      { userIds: [id(5), id(6)], vendorIds: [id(40)] },
      true,
    );
    expect(prisma.requirementAssignment.deleteMany).toHaveBeenCalledWith({
      where: { requirementId: REQ, userId: { in: [id(5)] } },
    });
    expect(prisma.vendorRequirement.deleteMany).not.toHaveBeenCalled();
    expect(clearPayoutTermIn).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      removedUserIds: [id(5)],
      skippedUserIds: [id(6)],
      removedVendorIds: [],
      skippedVendorIds: [id(40)],
    });
  });

  it('nobody on it to remove writes nothing', async () => {
    const { prisma, service } = build();
    prisma.user.findMany.mockResolvedValue([{ id: id(5) }]);
    await service.unassignMany(
      caller('BOSS'),
      REQ,
      { userIds: [id(5)] },
      false,
    );
    expect(prisma.requirementAssignment.deleteMany).not.toHaveBeenCalled();
    expect(
      prisma.requirementAssignmentChange.createMany,
    ).not.toHaveBeenCalled();
    expect(clearPayoutTermIn).not.toHaveBeenCalled();
  });

  it('repeated ids are one target', async () => {
    const { prisma, service } = build();
    prisma.user.findMany.mockResolvedValue([{ id: id(5) }]);
    prisma.requirementAssignment.findMany.mockResolvedValue([
      { userId: id(5) },
    ]);
    const result = await service.unassignMany(
      caller('BOSS'),
      REQ,
      { userIds: [id(5), id(5)] },
      false,
    );
    expect(prisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([{ id: { in: [id(5)] } }]),
        }),
      }),
    );
    expect(result.removedUserIds).toEqual([id(5)]);
  });

  it.each([{}, { userIds: [], vendorIds: [] }])(
    'names nobody (%j): 400 NOTHING_CHOSEN, nothing read',
    async (dto) => {
      const { prisma, service } = build();
      const body = await refusal(
        service.unassignMany(caller('BOSS'), REQ, dto, true),
      );
      expect(body.code).toBe('NOTHING_CHOSEN');
      expect(prisma.requirement.findFirst).not.toHaveBeenCalled();
    },
  );

  it('vendors without the vendors assign permission are 403 before anything is read', async () => {
    const { prisma, service } = build();
    await expect(
      service.unassignMany(
        caller('MANAGER'),
        REQ,
        { vendorIds: [id(40)] },
        false,
      ),
    ).rejects.toThrow(ForbiddenException);
    expect(prisma.requirement.findFirst).not.toHaveBeenCalled();
  });

  it('a requirement out of scope is 404 and nothing is written', async () => {
    const { prisma, service } = build();
    prisma.requirement.findFirst.mockResolvedValue(null);
    await expect(
      service.unassignMany(caller('TL'), REQ, { userIds: [id(5)] }, false),
    ).rejects.toThrow(NotFoundException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('a person outside the line is refused with their id, and nothing is written', async () => {
    const { prisma, service } = build();
    prisma.user.findMany.mockResolvedValue([{ id: id(5) }]);
    const body = await refusal(
      service.unassignMany(
        caller('TL'),
        REQ,
        { userIds: [id(5), id(6)] },
        false,
      ),
    );
    expect(body).toMatchObject({ code: 'NOT_ASSIGNABLE', ids: [id(6)] });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('a vendor out of scope is refused with their id, and nothing is written', async () => {
    const { prisma, service } = build();
    prisma.vendor.findMany.mockResolvedValue([]);
    const body = await refusal(
      service.unassignMany(
        caller('MANAGER'),
        REQ,
        { vendorIds: [id(40)] },
        true,
      ),
    );
    expect(body).toMatchObject({ code: 'VENDOR_UNAVAILABLE', ids: [id(40)] });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('a requirement archived before the lock is 404', async () => {
    const { prisma, service } = build();
    prisma.user.findMany.mockResolvedValue([{ id: id(5) }]);
    prisma.$queryRaw.mockResolvedValue([]);
    await expect(
      service.unassignMany(caller('BOSS'), REQ, { userIds: [id(5)] }, false),
    ).rejects.toThrow(NotFoundException);
    expect(prisma.requirementAssignment.deleteMany).not.toHaveBeenCalled();
  });
});

describe('the notice to the people put on a requirement (T-2454, D-22454)', () => {
  type Private = {
    notifyAssigned: (
      tx: unknown,
      caller: unknown,
      id: string,
      userIds: string[],
    ) => Promise<void>;
  };

  it('writes one REQUIREMENT_ASSIGNED row each for the audience, naming the caller, the job and the client', async () => {
    const { prisma, service } = build();
    const who = caller('MANAGER');
    audience.audienceIds.mockResolvedValue([id(5), id(6)]);
    await (service as unknown as Private).notifyAssigned(prisma, who, REQ, [
      id(5),
      id(6),
    ]);
    // The audience is bound to the caller's agency and leaves the caller out (`audienceIds`).
    expect(audience.audienceIds).toHaveBeenCalledWith(prisma, who, {
      id: { in: [id(5), id(6)] },
    });
    const [, rows] = notices.createNotifications.mock.calls[0] as [
      unknown,
      Record<string, unknown>[],
    ];
    expect(rows).toEqual([
      {
        userId: id(5),
        kind: 'REQUIREMENT_ASSIGNED',
        clientId: id(30),
        message: 'Tina put you on the job Deepa role (Deepa Traders).',
      },
      {
        userId: id(6),
        kind: 'REQUIREMENT_ASSIGNED',
        clientId: id(30),
        message: 'Tina put you on the job Deepa role (Deepa Traders).',
      },
    ]);
  });

  it('writes nothing when no one is added', async () => {
    const { prisma, service } = build();
    await (service as unknown as Private).notifyAssigned(
      prisma,
      caller('BOSS'),
      REQ,
      [],
    );
    expect(audience.audienceIds).not.toHaveBeenCalled();
    expect(notices.createNotifications).not.toHaveBeenCalled();
  });

  it('writes nothing when the audience is empty (only the caller, or archived people)', async () => {
    const { prisma, service } = build();
    audience.audienceIds.mockResolvedValue([]);
    await (service as unknown as Private).notifyAssigned(
      prisma,
      caller('BOSS'),
      REQ,
      [id(1)],
    );
    expect(prisma.requirement.findUniqueOrThrow).not.toHaveBeenCalled();
    expect(notices.createNotifications).not.toHaveBeenCalled();
  });

  it('a single assign tells the person added, in the same transaction', async () => {
    const { prisma, service } = build();
    Object.assign(prisma.user, {
      findFirst: vi.fn().mockResolvedValue({ id: id(5) }),
    });
    Object.assign(prisma.requirementAssignment, {
      findFirst: vi.fn().mockResolvedValue(null),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn(),
    });
    Object.assign(prisma.requirementAssignmentChange, { create: vi.fn() });
    const notify = vi
      .spyOn(service as unknown as Private, 'notifyAssigned')
      .mockResolvedValue(undefined);
    await service.assign(caller('MANAGER'), REQ, { userId: id(5) });
    expect(notify).toHaveBeenCalledWith(prisma, caller('MANAGER'), REQ, [
      id(5),
    ]);
  });
});

describe('assignMany tells only the people added (T-2454)', () => {
  it('skipped people are not told', async () => {
    const { prisma, service } = build();
    const notify = vi
      .spyOn(
        service as unknown as { notifyAssigned: () => Promise<void> },
        'notifyAssigned',
      )
      .mockResolvedValue(undefined);
    prisma.user.findMany.mockResolvedValue([{ id: id(5) }, { id: id(6) }]);
    prisma.requirementAssignment.findMany.mockResolvedValue([
      { userId: id(5) },
    ]);
    Object.assign(prisma.requirementAssignment, {
      count: vi.fn().mockResolvedValue(1),
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
    });
    Object.assign(prisma.requirementAssignmentChange, {});
    await service.assignMany(
      caller('BOSS'),
      REQ,
      { userIds: [id(5), id(6)] },
      false,
    );
    expect(notify).toHaveBeenCalledWith(prisma, caller('BOSS'), REQ, [id(6)]);
  });
});
