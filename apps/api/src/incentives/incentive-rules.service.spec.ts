import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Role } from '@fa/shared';
import { clientScope, incentiveRuleScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { CreateIncentiveRuleDto } from './dto/create-incentive-rule.dto.js';
import type { UpdateIncentiveRuleDto } from './dto/update-incentive-rule.dto.js';
import { IncentiveRulesService } from './incentive-rules.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const OWNER = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const RULE = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const CLIENT = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const as = (role: Role) => ({
  id: ME,
  role,
  reportsToId: null,
  agencyId: AGENCY,
});
const NOW = new Date('2026-12-06T06:00:00.000Z');

const rule = (
  over: Partial<{
    name: string;
    kind: 'PER_JOINING' | 'PERCENT_OF_FEE' | 'SLAB';
    amountPaise: number | null;
    basisPoints: number | null;
    slabs: { fromJoinings: number; amountPaise: number }[];
    clientId: string | null;
    active: boolean;
    createdBy: { id: string; name: string; role: Role };
  }> = {},
) => ({
  id: RULE,
  name: 'Deepa rule',
  roleScope: 'RECRUITER' as const,
  kind: 'PER_JOINING' as const,
  amountPaise: 5000 as number | null,
  basisPoints: null as number | null,
  onReceipts: false,
  clientId: null as string | null,
  client: null,
  activeFrom: new Date('2026-12-01T00:00:00.000Z'),
  active: true,
  createdBy: { id: ME, name: 'Deepa', role: 'MANAGER' as Role },
  slabs: [] as { fromJoinings: number; amountPaise: number }[],
  updatedAt: new Date('2026-12-05T10:00:00.000Z'),
  ...over,
});

function setup() {
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    incentiveRule: {
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn(),
      update: vi.fn().mockResolvedValue({ id: RULE }),
      findFirst: vi.fn(),
      findUniqueOrThrow: vi.fn(),
    },
    incentiveRuleSlab: {
      deleteMany: vi.fn(),
      createMany: vi.fn(),
    },
    incentiveRuleChange: { create: vi.fn() },
  };
  const prisma = {
    incentiveRule: { findMany: vi.fn(), count: vi.fn() },
    client: { findFirst: vi.fn().mockResolvedValue({ id: CLIENT }) },
    $transaction: vi.fn((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (t: unknown) => unknown)(tx)
        : Promise.all(arg as Promise<unknown>[]),
    ),
  };
  const service = new IncentiveRulesService(prisma as unknown as PrismaService);
  return { service, prisma, tx };
}

const flat = (
  over: Partial<CreateIncentiveRuleDto> = {},
): CreateIncentiveRuleDto =>
  ({
    name: 'Deepa rule',
    roleScope: 'RECRUITER',
    kind: 'PER_JOINING',
    amountPaise: 5000,
    ...over,
  }) as CreateIncentiveRuleDto;

describe('IncentiveRulesService.list', () => {
  it('reads live rules in the caller scope, newest first, with the editable flag', async () => {
    const { service, prisma } = setup();
    const caller = as('MANAGER');
    prisma.incentiveRule.findMany.mockResolvedValue([
      rule(),
      rule({ createdBy: { id: OWNER, name: 'Deepa', role: 'BOSS' } }),
    ]);
    prisma.incentiveRule.count.mockResolvedValue(7);
    const page = await service.list(caller, { page: 2, pageSize: 2 });
    const where = {
      AND: [incentiveRuleScope(caller), { archivedAt: null }],
    };
    expect(prisma.incentiveRule.findMany.mock.calls[0]?.[0]).toMatchObject({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: 2,
      take: 2,
    });
    expect(prisma.incentiveRule.count).toHaveBeenCalledWith({ where });
    expect(page.total).toBe(7);
    expect(page.page).toBe(2);
    expect(page.pageSize).toBe(2);
    expect(page.items.map((i) => i.editable)).toEqual([true, false]);
  });

  it('lets the Owner edit every row', async () => {
    const { service, prisma } = setup();
    prisma.incentiveRule.findMany.mockResolvedValue([
      rule({ createdBy: { id: OWNER, name: 'Deepa', role: 'MANAGER' } }),
    ]);
    prisma.incentiveRule.count.mockResolvedValue(1);
    const page = await service.list(as('BOSS'), { page: 1, pageSize: 20 });
    expect(page.items[0]?.editable).toBe(true);
  });

  it('returns an empty page with total zero', async () => {
    const { service, prisma } = setup();
    prisma.incentiveRule.findMany.mockResolvedValue([]);
    prisma.incentiveRule.count.mockResolvedValue(0);
    expect(await service.list(as('BOSS'), { page: 1, pageSize: 20 })).toEqual({
      items: [],
      total: 0,
      page: 1,
      pageSize: 20,
    });
  });

  it('hides the client id and formats the dates', async () => {
    const { service, prisma } = setup();
    prisma.incentiveRule.findMany.mockResolvedValue([rule({ clientId: 'c1' })]);
    prisma.incentiveRule.count.mockResolvedValue(1);
    const [item] = (await service.list(as('BOSS'), { page: 1, pageSize: 20 }))
      .items;
    expect(item).not.toHaveProperty('clientId');
    expect(item?.activeFrom).toBe('2026-12-01');
    expect(item?.updatedAt).toBe('2026-12-05T10:00:00.000Z');
  });

  it.each<Role>(['TL', 'RECRUITER', 'ACCOUNTS'])(
    'matches nothing for a %s',
    async (role) => {
      const { service, prisma } = setup();
      prisma.incentiveRule.findMany.mockResolvedValue([]);
      prisma.incentiveRule.count.mockResolvedValue(0);
      await service.list(as(role), { page: 1, pageSize: 20 });
      expect(
        prisma.incentiveRule.count.mock.calls[0]?.[0].where.AND[0],
      ).toEqual({
        id: { in: [] },
      });
    },
  );
});

describe('IncentiveRulesService.create', () => {
  it('rejects an invalid rule value with 400 before any lookup or transaction', async () => {
    const { service, prisma } = setup();
    await expect(
      service.create(as('BOSS'), flat({ amountPaise: undefined }), NOW),
    ).rejects.toThrow(
      new BadRequestException('Enter the amount paid per joining.'),
    );
    expect(prisma.client.findFirst).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('defaults the start month to this India month, just after UTC midnight too', async () => {
    const { service, tx } = setup();
    tx.incentiveRule.create.mockResolvedValue(rule());
    // 30 Nov 19:00 UTC is 1 Dec 00:30 in India.
    await service.create(
      as('BOSS'),
      flat(),
      new Date('2026-11-30T19:00:00.000Z'),
    );
    expect(tx.incentiveRule.create.mock.calls[0]?.[0].data.activeFrom).toEqual(
      new Date('2026-12-01T00:00:00.000Z'),
    );
  });

  it.each([
    ['2026-12', '2025-12', true],
    ['2026-12', '2025-11', false],
    ['2026-01', '2025-01', true],
    ['2026-01', '2024-12', false],
  ])('in %s, a start of %s is %s', async (thisMonth, activeFrom, accepted) => {
    const { service, tx } = setup();
    tx.incentiveRule.create.mockResolvedValue(rule());
    const call = service.create(
      as('BOSS'),
      flat({ activeFrom }),
      new Date(`${thisMonth}-06T06:00:00.000Z`),
    );
    if (accepted) {
      await call;
      expect(tx.incentiveRule.create).toHaveBeenCalledOnce();
    } else {
      await expect(call).rejects.toThrow(
        new BadRequestException('A rule can start at most 12 months back.'),
      );
      expect(tx.incentiveRule.create).not.toHaveBeenCalled();
    }
  });

  it('refuses a client the caller cannot read, searching in the caller scope', async () => {
    const { service, prisma } = setup();
    const caller = as('MANAGER');
    prisma.client.findFirst.mockResolvedValue(null);
    await expect(
      service.create(caller, flat({ clientId: CLIENT }), NOW),
    ).rejects.toThrow(new BadRequestException('Choose one of your clients.'));
    expect(prisma.client.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [{ id: CLIENT }, clientScope(caller), { archivedAt: null }],
      },
      select: { id: true },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('does not look a client up when none is named', async () => {
    const { service, prisma, tx } = setup();
    tx.incentiveRule.create.mockResolvedValue(rule());
    await service.create(as('BOSS'), flat({ clientId: null }), NOW);
    await service.create(as('BOSS'), flat(), NOW);
    expect(prisma.client.findFirst).not.toHaveBeenCalled();
  });

  it('refuses the 51st live rule and allows the 50th', async () => {
    const { service, tx } = setup();
    tx.incentiveRule.count.mockResolvedValue(50);
    await expect(service.create(as('BOSS'), flat(), NOW)).rejects.toThrow(
      new UnprocessableEntityException(
        'You can have at most 50 incentive rules. Archive one you no longer use first.',
      ),
    );
    expect(tx.incentiveRule.count).toHaveBeenCalledWith({
      where: { agencyId: AGENCY, archivedAt: null },
    });
    expect(tx.incentiveRule.create).not.toHaveBeenCalled();
    expect(tx.incentiveRuleChange.create).not.toHaveBeenCalled();
    tx.incentiveRule.count.mockResolvedValue(49);
    tx.incentiveRule.create.mockResolvedValue(rule());
    await service.create(as('BOSS'), flat(), NOW);
    expect(tx.incentiveRule.create).toHaveBeenCalledOnce();
  });

  it('writes the rule under the caller agency with a CREATED audit row, after the lock', async () => {
    const { service, tx } = setup();
    const created = rule({
      kind: 'SLAB',
      amountPaise: null,
      slabs: [
        { fromJoinings: 1, amountPaise: 3000 },
        { fromJoinings: 5, amountPaise: 9000 },
      ],
    });
    tx.incentiveRule.create.mockResolvedValue(created);
    const result = await service.create(
      as('MANAGER'),
      {
        name: 'Deepa slab',
        roleScope: 'RECRUITER',
        kind: 'SLAB',
        slabs: [
          { fromJoinings: 5, amountPaise: 9000 },
          { fromJoinings: 1, amountPaise: 3000 },
        ],
        clientId: CLIENT,
        activeFrom: '2026-10',
      } as CreateIncentiveRuleDto,
      NOW,
    );
    expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.incentiveRule.count.mock.invocationCallOrder[0] ?? 0,
    );
    expect(tx.incentiveRule.create.mock.calls[0]?.[0].data).toEqual({
      agencyId: AGENCY,
      name: 'Deepa slab',
      roleScope: 'RECRUITER',
      kind: 'SLAB',
      amountPaise: null,
      basisPoints: null,
      onReceipts: false,
      clientId: CLIENT,
      activeFrom: new Date('2026-10-01T00:00:00.000Z'),
      createdById: ME,
      slabs: {
        create: [
          { fromJoinings: 1, amountPaise: 3000 },
          { fromJoinings: 5, amountPaise: 9000 },
        ],
      },
    });
    expect(tx.incentiveRuleChange.create.mock.calls[0]?.[0].data).toEqual({
      ruleId: RULE,
      action: 'CREATED',
      toValue: {
        name: 'Deepa rule',
        roleScope: 'RECRUITER',
        kind: 'SLAB',
        amountPaise: null,
        basisPoints: null,
        slabs: created.slabs,
        onReceipts: false,
        clientId: null,
        active: true,
        activeFrom: '2026-12-01',
      },
      agencyId: AGENCY,
      changedById: ME,
    });
    expect(result.editable).toBe(true);
  });

  it('writes the normalised values, not the raw body', async () => {
    const { service, tx } = setup();
    tx.incentiveRule.create.mockResolvedValue(rule());
    await service.create(
      as('BOSS'),
      flat({ amountPaise: 5000, onReceipts: undefined }),
      NOW,
    );
    const data = tx.incentiveRule.create.mock.calls[0]?.[0].data;
    expect(data.basisPoints).toBeNull();
    expect(data.onReceipts).toBe(false);
    expect(data.clientId).toBeNull();
  });
});

describe('IncentiveRulesService.update', () => {
  const edit = (dto: Partial<UpdateIncentiveRuleDto>) =>
    dto as UpdateIncentiveRuleDto;

  it('answers 404 for a rule outside scope, archived or missing, and writes nothing', async () => {
    const { service, tx } = setup();
    const caller = as('MANAGER');
    tx.incentiveRule.findFirst.mockResolvedValue(null);
    await expect(
      service.update(caller, RULE, edit({ name: 'New' })),
    ).rejects.toThrow(
      new NotFoundException('This incentive rule was not found.'),
    );
    expect(tx.incentiveRule.findFirst.mock.calls[0]?.[0].where).toEqual({
      AND: [{ id: RULE }, incentiveRuleScope(caller), { archivedAt: null }],
    });
    expect(tx.incentiveRule.update).not.toHaveBeenCalled();
    expect(tx.incentiveRuleChange.create).not.toHaveBeenCalled();
  });

  it("refuses a Manager's edit of an Owner's rule with 403", async () => {
    const { service, tx } = setup();
    tx.incentiveRule.findFirst.mockResolvedValue(
      rule({ createdBy: { id: OWNER, name: 'Deepa', role: 'BOSS' } }),
    );
    await expect(
      service.update(as('MANAGER'), RULE, edit({ name: 'New' })),
    ).rejects.toThrow(
      new ForbiddenException("You can't change a rule the Owner made."),
    );
    expect(tx.incentiveRule.update).not.toHaveBeenCalled();
  });

  it.each<[Role, string]>([
    ['BOSS', OWNER],
    ['MANAGER', ME],
  ])('lets the %s edit a rule made by %s', async (role, creator) => {
    const { service, tx } = setup();
    tx.incentiveRule.findFirst.mockResolvedValue(
      rule({ createdBy: { id: creator, name: 'Deepa', role: 'MANAGER' } }),
    );
    tx.incentiveRule.findUniqueOrThrow.mockResolvedValue(rule({ name: 'New' }));
    const result = await service.update(
      { ...as(role), id: role === 'BOSS' ? OWNER : ME },
      RULE,
      edit({ name: 'New' }),
    );
    expect(tx.incentiveRule.update).toHaveBeenCalledOnce();
    expect(result.name).toBe('New');
  });

  it('writes nothing and returns the current row when nothing changes', async () => {
    const { service, tx } = setup();
    tx.incentiveRule.findFirst.mockResolvedValue(rule());
    const result = await service.update(
      as('MANAGER'),
      RULE,
      edit({ name: 'Deepa rule', amountPaise: 5000 }),
    );
    expect(tx.incentiveRule.update).not.toHaveBeenCalled();
    expect(tx.incentiveRuleSlab.deleteMany).not.toHaveBeenCalled();
    expect(tx.incentiveRuleChange.create).not.toHaveBeenCalled();
    expect(tx.incentiveRule.findUniqueOrThrow).not.toHaveBeenCalled();
    expect(result.name).toBe('Deepa rule');
  });

  it('writes an UPDATED audit row with the old and new fields and re-reads the row', async () => {
    const { service, tx } = setup();
    tx.incentiveRule.findFirst.mockResolvedValue(rule({ name: 'Old' }));
    tx.incentiveRule.findUniqueOrThrow.mockResolvedValue(rule({ name: 'New' }));
    await service.update(as('MANAGER'), RULE, edit({ name: 'New' }));
    expect(tx.incentiveRule.update).toHaveBeenCalledWith({
      where: { id: RULE },
      data: {
        name: 'New',
        amountPaise: 5000,
        basisPoints: null,
        onReceipts: false,
        clientId: null,
        active: true,
      },
      select: { id: true },
    });
    const audit = tx.incentiveRuleChange.create.mock.calls[0]?.[0].data;
    expect(audit).toMatchObject({
      ruleId: RULE,
      action: 'UPDATED',
      agencyId: AGENCY,
      changedById: ME,
    });
    expect(audit.fromValue.name).toBe('Old');
    expect(audit.toValue.name).toBe('New');
    expect(tx.incentiveRule.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: RULE },
      select: expect.any(Object),
    });
  });

  it('replaces the tiers only when the body sends them, sorted', async () => {
    const { service, tx } = setup();
    const slab = rule({
      kind: 'SLAB',
      amountPaise: null,
      slabs: [{ fromJoinings: 1, amountPaise: 1000 }],
    });
    tx.incentiveRule.findFirst.mockResolvedValue(slab);
    tx.incentiveRule.findUniqueOrThrow.mockResolvedValue(slab);
    await service.update(as('MANAGER'), RULE, edit({ name: 'Renamed' }));
    expect(tx.incentiveRuleSlab.deleteMany).not.toHaveBeenCalled();
    expect(tx.incentiveRuleSlab.createMany).not.toHaveBeenCalled();
    await service.update(
      as('MANAGER'),
      RULE,
      edit({
        slabs: [
          { fromJoinings: 5, amountPaise: 9000 },
          { fromJoinings: 1, amountPaise: 3000 },
        ],
      }),
    );
    expect(tx.incentiveRuleSlab.deleteMany).toHaveBeenCalledWith({
      where: { ruleId: RULE },
    });
    expect(tx.incentiveRuleSlab.createMany).toHaveBeenCalledWith({
      data: [
        { fromJoinings: 1, amountPaise: 3000, ruleId: RULE },
        { fromJoinings: 5, amountPaise: 9000, ruleId: RULE },
      ],
    });
  });

  it('clears the client filter when clientId is null, without a client check', async () => {
    const { service, prisma, tx } = setup();
    tx.incentiveRule.findFirst.mockResolvedValue(rule({ clientId: CLIENT }));
    tx.incentiveRule.findUniqueOrThrow.mockResolvedValue(rule());
    await service.update(as('MANAGER'), RULE, edit({ clientId: null }));
    expect(prisma.client.findFirst).not.toHaveBeenCalled();
    expect(tx.incentiveRule.update.mock.calls[0]?.[0].data.clientId).toBeNull();
  });

  it('refuses an out-of-scope client with 400 before the transaction', async () => {
    const { service, prisma, tx } = setup();
    prisma.client.findFirst.mockResolvedValue(null);
    await expect(
      service.update(as('MANAGER'), RULE, edit({ clientId: CLIENT })),
    ).rejects.toThrow(new BadRequestException('Choose one of your clients.'));
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.incentiveRule.update).not.toHaveBeenCalled();
  });

  it('rejects a value that breaks the rule with 400 and writes nothing', async () => {
    const { service, tx } = setup();
    tx.incentiveRule.findFirst.mockResolvedValue(rule());
    await expect(
      service.update(as('MANAGER'), RULE, edit({ amountPaise: null })),
    ).rejects.toThrow(
      new BadRequestException('Enter the amount paid per joining.'),
    );
    expect(tx.incentiveRule.update).not.toHaveBeenCalled();
    expect(tx.incentiveRuleChange.create).not.toHaveBeenCalled();
  });
});

describe('IncentiveRulesService advisory lock', () => {
  it('is taken per agency on create, update and archive', async () => {
    const { service, tx } = setup();
    tx.incentiveRule.create.mockResolvedValue(rule());
    tx.incentiveRule.findFirst.mockResolvedValue(rule());
    tx.incentiveRule.findUniqueOrThrow.mockResolvedValue(rule());
    await service.create(as('BOSS'), flat(), NOW);
    await service.update(as('BOSS'), RULE, { name: 'New' });
    await service.archive(as('BOSS'), RULE);
    expect(tx.$executeRaw).toHaveBeenCalledTimes(3);
    for (const call of tx.$executeRaw.mock.calls) {
      expect(call.slice(1)).toEqual([`incentive_rules:${AGENCY}`]);
    }
  });
});

describe('IncentiveRulesService.archive', () => {
  it('sets archivedAt and writes an ARCHIVED row with equal from and to', async () => {
    const { service, tx } = setup();
    const current = rule();
    tx.incentiveRule.findFirst.mockResolvedValue(current);
    const result = await service.archive(as('BOSS'), RULE);
    const update = tx.incentiveRule.update.mock.calls[0]?.[0];
    expect(update.where).toEqual({ id: RULE });
    expect(update.data.archivedAt).toBeInstanceOf(Date);
    const audit = tx.incentiveRuleChange.create.mock.calls[0]?.[0].data;
    expect(audit).toMatchObject({
      ruleId: RULE,
      action: 'ARCHIVED',
      agencyId: AGENCY,
      changedById: ME,
    });
    expect(audit.fromValue).toEqual(audit.toValue);
    expect(audit.fromValue.name).toBe('Deepa rule');
    expect(result.name).toBe('Deepa rule');
  });

  it('answers 404 for an archived or out-of-scope rule', async () => {
    const { service, tx } = setup();
    tx.incentiveRule.findFirst.mockResolvedValue(null);
    await expect(service.archive(as('MANAGER'), RULE)).rejects.toThrow(
      new NotFoundException('This incentive rule was not found.'),
    );
    expect(tx.incentiveRule.update).not.toHaveBeenCalled();
  });

  it("answers 403 for a Manager on an Owner's rule", async () => {
    const { service, tx } = setup();
    tx.incentiveRule.findFirst.mockResolvedValue(
      rule({ createdBy: { id: OWNER, name: 'Deepa', role: 'BOSS' } }),
    );
    await expect(service.archive(as('MANAGER'), RULE)).rejects.toThrow(
      new ForbiddenException("You can't change a rule the Owner made."),
    );
    expect(tx.incentiveRule.update).not.toHaveBeenCalled();
    expect(tx.incentiveRuleChange.create).not.toHaveBeenCalled();
  });
});
