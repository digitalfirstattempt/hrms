import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { ListRewardsQuery } from './dto/performance.query.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  RewardsService,
  rewardClaimedMessage,
  rewardGivenMessage,
} from './rewards.service.js';

const ME = '00000000-0000-4000-8000-000000000001';
const ANN = '00000000-0000-4000-8000-000000000002';
const REWARD = '00000000-0000-4000-8000-000000000003';

describe('rewardGivenMessage', () => {
  it('names the giver, the month in words and the title', () => {
    expect(rewardGivenMessage('Deepa', 'Top recruiter', '2026-09')).toBe(
      'Deepa gave you a reward for September 2026: Top recruiter',
    );
  });
});

describe('rewardClaimedMessage', () => {
  it('names the recipient, the month in words and the title', () => {
    expect(rewardClaimedMessage('Deepa', 'Top recruiter', '2026-09')).toBe(
      'Deepa claimed their reward for September 2026: Top recruiter',
    );
  });
});

describe('RewardsService.grant', () => {
  const NOW = new Date('2026-10-09T04:30:00Z');
  const manager = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: ME,
    name: 'Deepa',
    role: 'MANAGER' as const,
    reportsToId: null,
  };
  const body = { recipientId: ANN, month: '2026-10', title: 'Top recruiter' };

  let tx: {
    performanceReward: { create: ReturnType<typeof vi.fn> };
    notification: { createMany: ReturnType<typeof vi.fn> };
    platformNotificationEvent: { findMany: ReturnType<typeof vi.fn> };
    notificationEventSetting: { findMany: ReturnType<typeof vi.fn> };
    user: { findMany: ReturnType<typeof vi.fn> };
  };
  let prisma: {
    user: { findFirst: ReturnType<typeof vi.fn> };
    $transaction: ReturnType<typeof vi.fn>;
  };
  let service: RewardsService;

  beforeEach(() => {
    tx = {
      performanceReward: {
        create: vi.fn().mockResolvedValue({
          id: REWARD,
          month: new Date('2026-10-01T00:00:00Z'),
          title: 'Top recruiter',
          note: null,
          gift: null,
          status: 'GIVEN',
          claimedAt: null,
          handedOverAt: null,
          recipient: {
            agencyId: '00000000-0000-4000-8000-000000000001',
            id: ANN,
            name: 'Deepa',
            role: 'RECRUITER',
          },
          grantedBy: { id: ME, name: 'Deepa' },
          createdAt: NOW,
        }),
      },
      notification: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
      platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
      notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
      user: { findMany: vi.fn().mockResolvedValue([]) },
    };
    prisma = {
      user: { findFirst: vi.fn().mockResolvedValue({ id: ANN }) },
      $transaction: vi.fn((fn: (client: typeof tx) => Promise<unknown>) =>
        fn(tx),
      ),
    };
    service = new RewardsService(prisma as unknown as PrismaService);
  });

  it('notifies the recipient in the same transaction as the reward (T-430)', async () => {
    const res = await service.grant(manager, body, NOW);
    expect(res).toMatchObject({ id: REWARD, month: '2026-10' });
    expect(tx.notification.createMany).toHaveBeenCalledWith({
      data: [
        {
          userId: ANN,
          kind: 'REWARD_GIVEN',
          month: '2026-10',
          message: 'Deepa gave you a reward for October 2026: Top recruiter',
        },
      ],
    });
  });

  it('writes the gift and the first log row with the reward', async () => {
    await service.grant(manager, { ...body, gift: 'Voucher' }, NOW);
    expect(tx.performanceReward.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          gift: 'Voucher',
          statusChanges: {
            create: { fromStatus: null, toStatus: 'GIVEN', changedById: ME },
          },
        }),
      }),
    );
  });

  it('writes nothing when the recipient is not in scope', async () => {
    prisma.user.findFirst.mockResolvedValueOnce(null);
    await expect(service.grant(manager, body, NOW)).rejects.toThrow(
      NotFoundException,
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

const rewardRow = {
  id: REWARD,
  month: new Date('2026-09-01T00:00:00Z'),
  title: 'Top recruiter',
  note: 'Great month',
  gift: 'Movie voucher' as string | null,
  status: 'GIVEN' as 'GIVEN' | 'CLAIMED' | 'HANDED_OVER',
  claimedAt: null as Date | null,
  handedOverAt: null as Date | null,
  recipient: {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: ANN,
    name: 'Deepa',
    role: 'RECRUITER',
  },
  grantedBy: { id: ME, name: 'Deepa' },
  createdAt: new Date('2026-10-02T04:30:00Z'),
};

function page(over: Partial<ListRewardsQuery> = {}): ListRewardsQuery {
  return Object.assign({ page: 2, pageSize: 10 }, over) as ListRewardsQuery;
}

describe('RewardsService.grant (refusals)', () => {
  const NOW = new Date('2026-10-09T04:30:00Z');
  const manager = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: ME,
    name: 'Deepa',
    role: 'MANAGER' as const,
    reportsToId: null,
  };

  it('refuses a month in the future (400) before reading anything', async () => {
    const prisma = { user: { findFirst: vi.fn() }, $transaction: vi.fn() };
    const service = new RewardsService(prisma as unknown as PrismaService);
    await expect(
      service.grant(
        manager,
        { recipientId: ANN, month: '2026-11', title: 'x' },
        NOW,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
  });

  it('excludes the caller, archived people and other roles from the recipient lookup', async () => {
    const tx = {
      performanceReward: { create: vi.fn().mockResolvedValue(rewardRow) },
      notification: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
      platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
      notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
      user: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const prisma = {
      user: { findFirst: vi.fn().mockResolvedValue({ id: ANN }) },
      $transaction: vi.fn((fn: (c: typeof tx) => Promise<unknown>) => fn(tx)),
    };
    const service = new RewardsService(prisma as unknown as PrismaService);
    await service.grant(
      manager,
      { recipientId: ANN, month: '2026-09', title: 'Top recruiter', note: 'n' },
      NOW,
    );
    const where = prisma.user.findFirst.mock.calls[0]?.[0] as {
      where: { AND: unknown[] };
    };
    expect(where.where.AND).toEqual(
      expect.arrayContaining([
        { id: ANN },
        { role: { in: ['TL', 'RECRUITER'] } },
        { archivedAt: null },
        { id: { not: ME } },
      ]),
    );
    expect(tx.performanceReward.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ note: 'n', grantedById: ME }),
      }),
    );
  });
});

describe('RewardsService.list', () => {
  const boss = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: ME,
    name: 'Deepa',
    role: 'BOSS' as const,
    reportsToId: null,
  };

  function setup() {
    const prisma = {
      performanceReward: {
        findMany: vi.fn().mockReturnValue('rows-query'),
        count: vi.fn().mockReturnValue('count-query'),
      },
      $transaction: vi.fn().mockResolvedValue([[rewardRow], 11]),
    };
    return {
      prisma,
      service: new RewardsService(prisma as unknown as PrismaService),
    };
  }

  it('pages, maps the month to YYYY-MM and uses one where for rows and count', async () => {
    const { prisma, service } = setup();
    const res = await service.list(boss, page());
    expect(res).toEqual({
      items: [
        {
          ...rewardRow,
          month: '2026-09',
          createdAt: '2026-10-02T04:30:00.000Z',
        },
      ],
      total: 11,
      page: 2,
      pageSize: 10,
    });
    const find = prisma.performanceReward.findMany.mock.calls[0]?.[0] as {
      where: unknown;
      skip: number;
      take: number;
    };
    expect(find).toMatchObject({ skip: 10, take: 10 });
    expect(prisma.performanceReward.count).toHaveBeenCalledWith({
      where: find.where,
    });
    expect(find.where).toEqual({
      AND: [
        { recipient: { agencyId: '00000000-0000-4000-8000-000000000001' } },
        { archivedAt: null },
      ],
    });
  });

  it('adds the month, recipient and search filters', async () => {
    const { prisma, service } = setup();
    await service.list(
      boss,
      page({ month: '2026-09', recipientId: ANN, q: 'top' }),
    );
    const find = prisma.performanceReward.findMany.mock.calls[0]?.[0] as {
      where: { AND: unknown[] };
    };
    expect(find.where.AND).toEqual([
      { recipient: { agencyId: '00000000-0000-4000-8000-000000000001' } },
      { archivedAt: null },
      { month: new Date('2026-09-01T00:00:00Z') },
      { recipientId: ANN },
      {
        OR: [
          { title: { contains: 'top', mode: 'insensitive' } },
          { recipient: { name: { contains: 'top', mode: 'insensitive' } } },
        ],
      },
    ]);
  });

  it('shows a Recruiter only rewards given to them', async () => {
    const { prisma, service } = setup();
    await service.list({ ...boss, role: 'RECRUITER' }, page());
    const find = prisma.performanceReward.findMany.mock.calls[0]?.[0] as {
      where: { AND: unknown[] };
    };
    expect(find.where.AND[0]).toEqual({ recipientId: ME });
  });
});

describe('RewardsService.recipients', () => {
  it('lists TLs and recruiters in scope, never the caller, with a name search', async () => {
    const prisma = {
      user: {
        findMany: vi.fn().mockReturnValue('rows-query'),
        count: vi.fn().mockReturnValue('count-query'),
      },
      $transaction: vi.fn().mockResolvedValue([
        [
          {
            agencyId: '00000000-0000-4000-8000-000000000001',
            id: ANN,
            name: 'Deepa',
            role: 'TL',
          },
        ],
        1,
      ]),
    };
    const service = new RewardsService(prisma as unknown as PrismaService);
    const res = await service.recipients(
      {
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: ME,
        name: 'Deepa',
        role: 'BOSS',
        reportsToId: null,
      },
      page({ page: 1, q: 'dee' }),
    );
    expect(res).toEqual({
      items: [
        {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: ANN,
          name: 'Deepa',
          role: 'TL',
        },
      ],
      total: 1,
      page: 1,
      pageSize: 10,
    });
    const args = prisma.user.findMany.mock.calls[0]?.[0] as {
      where: { AND: unknown[] };
      orderBy: unknown;
    };
    expect(args.where.AND).toEqual(
      expect.arrayContaining([
        { role: { in: ['TL', 'RECRUITER'] } },
        { archivedAt: null },
        { id: { not: ME } },
        { name: { contains: 'dee', mode: 'insensitive' } },
      ]),
    );
    expect(prisma.user.count).toHaveBeenCalledWith({ where: args.where });
  });

  it('adds no name filter without a search', async () => {
    const prisma = {
      user: { findMany: vi.fn(), count: vi.fn() },
      $transaction: vi.fn().mockResolvedValue([[], 0]),
    };
    const service = new RewardsService(prisma as unknown as PrismaService);
    await service.recipients(
      {
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: ME,
        name: 'Deepa',
        role: 'BOSS',
        reportsToId: null,
      },
      page({ page: 1 }),
    );
    const args = prisma.user.findMany.mock.calls[0]?.[0] as {
      where: { AND: unknown[] };
    };
    expect(args.where.AND).toContainEqual({});
  });
});

describe('RewardsService.withdraw', () => {
  function setup(found: { id: string } | null, count = 1) {
    const prisma = {
      performanceReward: {
        findFirst: vi.fn().mockResolvedValue(found),
        updateMany: vi.fn().mockResolvedValue({ count }),
        findUniqueOrThrow: vi.fn().mockResolvedValue(rewardRow),
      },
    };
    return {
      prisma,
      service: new RewardsService(prisma as unknown as PrismaService),
    };
  }
  const manager = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: ME,
    name: 'Deepa',
    role: 'MANAGER' as const,
    reportsToId: null,
  };

  it('lets the Owner withdraw any live reward and returns it', async () => {
    const { prisma, service } = setup({ id: REWARD });
    const res = await service.withdraw({ ...manager, role: 'BOSS' }, REWARD);
    expect(res.month).toBe('2026-09');
    const where = prisma.performanceReward.findFirst.mock.calls[0]?.[0] as {
      where: { AND: unknown[] };
    };
    expect(where.where.AND).toEqual([
      { id: REWARD },
      { recipient: { agencyId: '00000000-0000-4000-8000-000000000001' } },
      { archivedAt: null },
      {},
    ]);
    expect(prisma.performanceReward.updateMany).toHaveBeenCalledWith({
      where: { id: REWARD, archivedAt: null },
      data: { archivedAt: expect.any(Date) as Date },
    });
  });

  it('limits a Manager to the rewards they gave', async () => {
    const { prisma, service } = setup({ id: REWARD });
    await service.withdraw(manager, REWARD);
    const where = prisma.performanceReward.findFirst.mock.calls[0]?.[0] as {
      where: { AND: unknown[] };
    };
    expect(where.where.AND[3]).toEqual({ grantedById: ME });
  });

  it('is a 404 outside the scope or when already archived, and writes nothing', async () => {
    const { prisma, service } = setup(null);
    await expect(service.withdraw(manager, REWARD)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.performanceReward.updateMany).not.toHaveBeenCalled();
  });

  it('is a 409 when a racing withdrawal archived it first', async () => {
    const { prisma, service } = setup({ id: REWARD }, 0);
    await expect(service.withdraw(manager, REWARD)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(prisma.performanceReward.findUniqueOrThrow).not.toHaveBeenCalled();
  });
});

describe('RewardsService.claim and handOver (T-815)', () => {
  const NOW = new Date('2026-10-09T04:30:00Z');
  const recipient = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: ANN,
    name: 'Deepa Ann',
    role: 'RECRUITER' as const,
    reportsToId: null,
  };
  const giver = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: ME,
    name: 'Deepa',
    role: 'MANAGER' as const,
    reportsToId: null,
  };

  function setup(
    row: Partial<typeof rewardRow> = {},
    options: { count?: number } = {},
  ) {
    const reward = { ...rewardRow, ...row };
    const tx = {
      performanceReward: {
        updateMany: vi.fn().mockResolvedValue({ count: options.count ?? 1 }),
        findUniqueOrThrow: vi.fn().mockResolvedValue(reward),
      },
      performanceRewardStatusChange: { create: vi.fn() },
      notification: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
      platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
      notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
      user: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const prisma = {
      performanceReward: { findFirst: vi.fn().mockResolvedValue(reward) },
      $transaction: vi.fn((fn: (c: typeof tx) => Promise<unknown>) => fn(tx)),
    };
    return {
      tx,
      prisma,
      service: new RewardsService(prisma as unknown as PrismaService),
    };
  }

  it('claims a Given reward: guarded update, log row, notice to the giver', async () => {
    const { tx, service } = setup();
    await service.claim(recipient, REWARD, NOW);
    expect(tx.performanceReward.updateMany).toHaveBeenCalledWith({
      where: { id: REWARD, status: 'GIVEN', archivedAt: null },
      data: { status: 'CLAIMED', claimedAt: NOW },
    });
    expect(tx.performanceRewardStatusChange.create).toHaveBeenCalledWith({
      data: {
        rewardId: REWARD,
        fromStatus: 'GIVEN',
        toStatus: 'CLAIMED',
        changedById: ANN,
      },
    });
    expect(tx.notification.createMany).toHaveBeenCalledWith({
      data: [
        {
          userId: ME,
          kind: 'REWARD_CLAIMED',
          month: '2026-09',
          message:
            'Deepa Ann claimed their reward for September 2026: Top recruiter',
        },
      ],
    });
  });

  it('refuses a claim by anyone but the recipient (403), a reward with no gift and one already claimed (409)', async () => {
    await expect(setup().service.claim(giver, REWARD)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      setup({ gift: null }).service.claim(recipient, REWARD),
    ).rejects.toBeInstanceOf(ConflictException);
    const claimed = setup({ status: 'CLAIMED' });
    await expect(claimed.service.claim(recipient, REWARD)).rejects.toThrow(
      'already claimed',
    );
    expect(claimed.tx.performanceReward.updateMany).not.toHaveBeenCalled();
  });

  it('is a 409 and writes no log row or notice when a racing claim won', async () => {
    const { tx, service } = setup({}, { count: 0 });
    await expect(service.claim(recipient, REWARD)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(tx.performanceRewardStatusChange.create).not.toHaveBeenCalled();
    expect(tx.notification.createMany).not.toHaveBeenCalled();
  });

  it('hands over a Claimed reward, and notifies nobody', async () => {
    const { tx, service } = setup({
      status: 'CLAIMED',
      claimedAt: NOW,
    });
    await service.handOver(giver, REWARD, NOW);
    expect(tx.performanceReward.updateMany).toHaveBeenCalledWith({
      where: { id: REWARD, status: 'CLAIMED', archivedAt: null },
      data: { status: 'HANDED_OVER', handedOverAt: NOW },
    });
    expect(tx.performanceRewardStatusChange.create).toHaveBeenCalledWith({
      data: {
        rewardId: REWARD,
        fromStatus: 'CLAIMED',
        toStatus: 'HANDED_OVER',
        changedById: ME,
      },
    });
    expect(tx.notification.createMany).not.toHaveBeenCalled();
  });

  it('refuses a hand-over by anyone but the giver (403), before a claim or twice (409)', async () => {
    await expect(
      setup({ status: 'CLAIMED' }).service.handOver(
        { ...giver, id: ANN },
        REWARD,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(setup().service.handOver(giver, REWARD)).rejects.toThrow(
      'has not claimed',
    );
    await expect(
      setup({ status: 'HANDED_OVER' }).service.handOver(giver, REWARD),
    ).rejects.toThrow('already handed over');
  });

  it('reads the reward inside the caller agency and scope, so another one is a 404 not a 403', async () => {
    const { prisma, service } = setup();
    await service.claim(recipient, REWARD, NOW);
    const where = prisma.performanceReward.findFirst.mock.calls[0]?.[0] as {
      where: Record<string, unknown>;
    };
    expect(where.where).toEqual({
      id: REWARD,
      archivedAt: null,
      recipient: { agencyId: recipient.agencyId },
      OR: [
        { recipientId: recipient.id },
        { recipientId: recipient.id },
        { grantedById: recipient.id },
      ],
    });
    prisma.performanceReward.findFirst.mockResolvedValue(null);
    const stranger = { ...recipient, id: 'stranger' };
    await expect(service.claim(stranger, REWARD)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.handOver(stranger, REWARD)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('is a 404 for a missing or withdrawn reward', async () => {
    const { prisma, service } = setup();
    prisma.performanceReward.findFirst.mockResolvedValue(null);
    await expect(service.claim(recipient, REWARD)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.handOver(giver, REWARD)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
