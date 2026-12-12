import {
  BadRequestException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AUTOMATION_RULES_MAX } from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';
import { AutomationRulesService } from './automation-rules.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = { id: 'owner-1', agencyId: AGENCY };
const PERSON = 'person-1';
const RULE = 'rule-1';
const created = new Date('2026-12-01T05:00:00Z');
const NOT_FOUND = 'Rule not found.';

const row = (over: Record<string, unknown> = {}) => ({
  id: RULE,
  name: 'Deepa rule',
  event: 'submission.stage_changed',
  conditions: [{ field: 'stage', op: 'IN', values: ['INTERVIEW_SCHEDULED'] }],
  actions: [{ type: 'NOTIFY', userId: PERSON, text: 'Hi', dueInDays: null }],
  active: true,
  archivedAt: null,
  createdAt: created,
  createdBy: { name: 'Deepa Owner' },
  ...over,
});

function setup() {
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    $queryRaw: vi.fn().mockResolvedValue([]),
    user: { count: vi.fn().mockResolvedValue(1) },
    automationRule: {
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn(),
      findFirst: vi.fn().mockResolvedValue(row()),
      findUniqueOrThrow: vi.fn().mockResolvedValue(row()),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    automationRuleChange: { create: vi.fn().mockResolvedValue({}) },
  };
  const prisma = {
    $transaction: vi.fn((arg: unknown) =>
      Array.isArray(arg)
        ? Promise.all(arg)
        : (arg as (t: typeof tx) => unknown)(tx),
    ),
    user: {
      count: vi.fn().mockResolvedValue(1),
      findMany: vi.fn().mockResolvedValue([{ id: PERSON, name: 'Deepa' }]),
    },
    automationRule: { findMany: vi.fn(), count: vi.fn(), findFirst: vi.fn() },
    automationRun: {
      findMany: vi.fn(),
      count: vi.fn(),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    automationRuleChange: { findMany: vi.fn(), count: vi.fn() },
  };
  tx.automationRule.create.mockImplementation(() => Promise.resolve(row()));
  return { service: new AutomationRulesService(prisma as never), prisma, tx };
}

const createDto = (over: object = {}) =>
  ({
    name: 'Deepa rule',
    event: 'submission.stage_changed',
    conditions: [
      {
        field: 'stage',
        op: 'IN',
        values: ['INTERVIEW_SCHEDULED', 'INTERVIEW_SCHEDULED'],
      },
    ],
    actions: [{ type: 'NOTIFY', userId: PERSON, text: 'Hi' }],
    ...over,
  }) as never;

const query = { page: 2, pageSize: 10, archived: undefined } as never;

describe('AutomationRulesService.list', () => {
  it('shows live rules of the agency by default, newest first', async () => {
    const { service, prisma } = setup();
    prisma.automationRule.findMany.mockResolvedValue([row()]);
    prisma.automationRule.count.mockResolvedValue(11);
    const page = await service.list(ME, query);
    const where = { createdBy: { agencyId: AGENCY }, archivedAt: null };
    expect(prisma.automationRule.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where,
        skip: 10,
        take: 10,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      }),
    );
    expect(prisma.automationRule.count).toHaveBeenCalledWith({ where });
    expect(page).toMatchObject({ total: 11, page: 2, pageSize: 10 });
    expect(page.items[0]).toMatchObject({
      id: RULE,
      createdByName: 'Deepa Owner',
      archivedAt: null,
      lastRunAt: null,
    });
  });

  it('shows archived rules only when asked', async () => {
    const { service, prisma } = setup();
    prisma.automationRule.findMany.mockResolvedValue([]);
    prisma.automationRule.count.mockResolvedValue(0);
    await service.list(ME, { page: 1, pageSize: 10, archived: true } as never);
    const where = {
      createdBy: { agencyId: AGENCY },
      archivedAt: { not: null },
    };
    expect(prisma.automationRule.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where }),
    );
    expect(prisma.automationRule.count).toHaveBeenCalledWith({ where });
  });

  it('names an action person who cannot be found "Unknown person" and gives lastRunAt as ISO', async () => {
    const { service, prisma } = setup();
    prisma.automationRule.findMany.mockResolvedValue([row()]);
    prisma.automationRule.count.mockResolvedValue(1);
    prisma.user.findMany.mockResolvedValue([]);
    prisma.automationRun.groupBy.mockResolvedValue([
      { ruleId: RULE, _max: { createdAt: new Date('2026-12-05T01:00:00Z') } },
    ]);
    const page = await service.list(ME, query);
    expect(page.items[0].actions[0].userName).toBe('Unknown person');
    expect(page.items[0].lastRunAt).toBe('2026-12-05T01:00:00.000Z');
    expect(prisma.automationRun.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({ where: { ruleId: { in: [RULE] } } }),
    );
  });

  it('maps archivedAt to ISO for an archived rule', async () => {
    const { service, prisma } = setup();
    prisma.automationRule.findMany.mockResolvedValue([
      row({ archivedAt: new Date('2026-12-02T00:00:00Z') }),
    ]);
    prisma.automationRule.count.mockResolvedValue(1);
    const page = await service.list(ME, query);
    expect(page.items[0].archivedAt).toBe('2026-12-02T00:00:00.000Z');
  });
});

describe('AutomationRulesService.create', () => {
  it('locks, counts live rules of the agency, writes the rule and a CREATED change with a null before', async () => {
    const { service, tx } = setup();
    tx.automationRule.count.mockResolvedValue(AUTOMATION_RULES_MAX - 1);
    const result = await service.create(ME, createDto());
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(String(tx.$executeRaw.mock.calls[0][0])).toContain(
      'automation_rules',
    );
    expect(tx.$executeRaw.mock.calls[0].slice(1)).toEqual([AGENCY]);
    expect(tx.automationRule.count).toHaveBeenCalledWith({
      where: { archivedAt: null, createdBy: { agencyId: AGENCY } },
    });
    expect(tx.automationRule.create).toHaveBeenCalledWith({
      data: {
        name: 'Deepa rule',
        event: 'submission.stage_changed',
        // Duplicate values count once.
        conditions: [
          { field: 'stage', op: 'IN', values: ['INTERVIEW_SCHEDULED'] },
        ],
        // No dueInDays means no due date.
        actions: [
          { type: 'NOTIFY', userId: PERSON, text: 'Hi', dueInDays: null },
        ],
        createdById: ME.id,
      },
      select: expect.any(Object),
    });
    const change = tx.automationRuleChange.create.mock.calls[0][0].data;
    expect(change).toMatchObject({
      ruleId: RULE,
      kind: 'CREATED',
      changedById: ME.id,
      before: Prisma.DbNull,
    });
    expect(change.after).toMatchObject({
      name: 'Deepa rule',
      event: 'submission.stage_changed',
      active: true,
      archived: false,
    });
    expect(result.id).toBe(RULE);
  });

  it('refuses at the cap with a 422 and writes nothing', async () => {
    const { service, tx } = setup();
    tx.automationRule.count.mockResolvedValue(AUTOMATION_RULES_MAX);
    const error = await service
      .create(ME, createDto())
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UnprocessableEntityException);
    expect((error as Error).message).toBe(
      `You can have at most ${AUTOMATION_RULES_MAX} rules. Archive one you no longer use first.`,
    );
    expect(tx.automationRule.create).not.toHaveBeenCalled();
    expect(tx.automationRuleChange.create).not.toHaveBeenCalled();
  });

  it('refuses a condition the event cannot filter before any database call', async () => {
    const { service, prisma } = setup();
    await expect(
      service.create(ME, createDto({ event: 'candidate.created' })),
    ).rejects.toThrow('This event cannot be filtered. Remove the conditions.');
    expect(prisma.user.count).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses a due date on an action that is not a task before any database call', async () => {
    const { service, prisma } = setup();
    await expect(
      service.create(
        ME,
        createDto({
          actions: [
            { type: 'NOTIFY', userId: PERSON, text: 'Hi', dueInDays: 2 },
          ],
        }),
      ),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.user.count).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses a person who is archived or in another agency, counting duplicates once', async () => {
    const { service, prisma } = setup();
    prisma.user.count.mockResolvedValue(1);
    await expect(
      service.create(
        ME,
        createDto({
          actions: [
            { type: 'NOTIFY', userId: PERSON, text: 'a' },
            { type: 'NOTIFY', userId: PERSON, text: 'b' },
            { type: 'NOTIFY', userId: 'person-2', text: 'c' },
          ],
        }),
      ),
    ).rejects.toThrow('Choose people who are still active.');
    expect(prisma.user.count).toHaveBeenCalledWith({
      where: {
        id: { in: [PERSON, 'person-2'] },
        agencyId: AGENCY,
        archivedAt: null,
      },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('accepts when every distinct person is active', async () => {
    const { service, prisma } = setup();
    prisma.user.count.mockResolvedValue(1);
    await expect(
      service.create(
        ME,
        createDto({
          actions: [
            { type: 'NOTIFY', userId: PERSON, text: 'a' },
            { type: 'NOTIFY', userId: PERSON, text: 'b' },
          ],
        }),
      ),
    ).resolves.toBeDefined();
  });
});

describe('AutomationRulesService.update', () => {
  it('reads the rule under the lock, in the transaction, and never outside it', async () => {
    const { service, prisma, tx } = setup();
    const order: string[] = [];
    tx.$queryRaw.mockImplementation(() => {
      order.push('lock');
      return Promise.resolve([]);
    });
    tx.automationRule.findFirst.mockImplementation(() => {
      order.push('read');
      return Promise.resolve(row());
    });
    tx.automationRule.updateMany.mockImplementation(() => {
      order.push('write');
      return Promise.resolve({ count: 1 });
    });
    await service.update(ME, RULE, { name: 'Renamed' } as never);
    expect(order).toEqual(['lock', 'read', 'write']);
    expect(prisma.automationRule.findFirst).not.toHaveBeenCalled();
  });

  it('writes back the values read under the lock when the dto omits them', async () => {
    const { service, prisma, tx } = setup();
    // A parallel update changed the conditions after any earlier read.
    prisma.automationRule.findFirst.mockResolvedValue(row({ conditions: [] }));
    tx.automationRule.findFirst.mockResolvedValue(
      row({
        conditions: [{ field: 'stage', op: 'NOT_IN', values: ['DROPPED'] }],
      }),
    );
    await service.update(ME, RULE, { name: 'Renamed' } as never);
    expect(tx.automationRule.updateMany).toHaveBeenCalledWith({
      where: { id: RULE, archivedAt: null, createdBy: { agencyId: AGENCY } },
      data: {
        name: 'Renamed',
        event: 'submission.stage_changed',
        conditions: [{ field: 'stage', op: 'NOT_IN', values: ['DROPPED'] }],
        actions: [
          { type: 'NOTIFY', userId: PERSON, text: 'Hi', dueInDays: null },
        ],
      },
    });
    // Nothing about people changed, so nobody is re-checked.
    expect(tx.user.count).not.toHaveBeenCalled();
  });

  it('omits name from the write when the dto has none', async () => {
    const { service, tx } = setup();
    await service.update(ME, RULE, {
      event: 'candidate.created',
      conditions: [],
    } as never);
    const data = tx.automationRule.updateMany.mock.calls[0][0].data;
    expect(data).not.toHaveProperty('name');
    expect(data.event).toBe('candidate.created');
    expect(data.conditions).toEqual([]);
  });

  it('checks the stored conditions against a changed event', async () => {
    const { service, tx } = setup();
    // The stored stage condition no longer suits an event that cannot be filtered.
    await expect(
      service.update(ME, RULE, { event: 'invoice.issued' } as never),
    ).rejects.toThrow('This event cannot be filtered. Remove the conditions.');
    expect(tx.automationRule.updateMany).not.toHaveBeenCalled();
  });

  it('validates new actions against active people of the agency', async () => {
    const { service, tx } = setup();
    tx.user.count.mockResolvedValue(0);
    await expect(
      service.update(ME, RULE, {
        actions: [{ type: 'NOTIFY', userId: 'gone', text: 'x' }],
      } as never),
    ).rejects.toThrow('Choose people who are still active.');
    expect(tx.user.count).toHaveBeenCalledWith({
      where: { id: { in: ['gone'] }, agencyId: AGENCY, archivedAt: null },
    });
    expect(tx.automationRule.updateMany).not.toHaveBeenCalled();
  });

  it('refuses a bad action before it checks people', async () => {
    const { service, tx } = setup();
    await expect(
      service.update(ME, RULE, {
        actions: [{ type: 'NOTIFY', userId: PERSON, text: 'x', dueInDays: 3 }],
      } as never),
    ).rejects.toThrow('Only a task has a due date.');
    expect(tx.user.count).not.toHaveBeenCalled();
  });

  it.each([
    ['unknown or another agency', null],
    ['archived', row({ archivedAt: new Date() })],
    ['of an event no longer in the list', row({ event: 'bogus.event' })],
  ])('gives 404 for a rule that is %s', async (_, found) => {
    const { service, tx } = setup();
    tx.automationRule.findFirst.mockResolvedValue(found);
    await expect(
      service.update(ME, RULE, { name: 'x' } as never),
    ).rejects.toThrow(NOT_FOUND);
    expect(tx.automationRule.updateMany).not.toHaveBeenCalled();
    expect(tx.automationRuleChange.create).not.toHaveBeenCalled();
  });

  it('scopes the lock read to the agency', async () => {
    const { service, tx } = setup();
    await service.update(ME, RULE, { name: 'x' } as never);
    expect(tx.automationRule.findFirst).toHaveBeenCalledWith({
      where: { id: RULE, createdBy: { agencyId: AGENCY } },
      select: expect.any(Object),
    });
  });

  it('gives 404 and logs nothing when the write touches no row', async () => {
    const { service, tx } = setup();
    tx.automationRule.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.update(ME, RULE, { name: 'x' } as never),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.automationRuleChange.create).not.toHaveBeenCalled();
  });

  it('logs UPDATED with the rule before and after', async () => {
    const { service, tx } = setup();
    tx.automationRule.findUniqueOrThrow.mockResolvedValue(
      row({ name: 'Renamed' }),
    );
    const result = await service.update(ME, RULE, { name: 'Renamed' } as never);
    const change = tx.automationRuleChange.create.mock.calls[0][0].data;
    expect(change).toMatchObject({
      ruleId: RULE,
      kind: 'UPDATED',
      changedById: ME.id,
    });
    expect(change.before.name).toBe('Deepa rule');
    expect(change.after.name).toBe('Renamed');
    expect(result.name).toBe('Renamed');
  });
});

describe('AutomationRulesService.setActive', () => {
  it('pauses a live active rule and logs PAUSED', async () => {
    const { service, tx } = setup();
    tx.automationRule.findFirst
      .mockResolvedValueOnce(row()) // locked before
      .mockResolvedValueOnce(row({ active: false })); // found after
    const result = await service.setActive(ME, RULE, false);
    expect(tx.automationRule.updateMany).toHaveBeenCalledWith({
      where: {
        id: RULE,
        archivedAt: null,
        active: true,
        createdBy: { agencyId: AGENCY },
      },
      data: { active: false },
    });
    const change = tx.automationRuleChange.create.mock.calls[0][0].data;
    expect(change.kind).toBe('PAUSED');
    expect(change.before.active).toBe(true);
    expect(change.after.active).toBe(false);
    expect(result.active).toBe(false);
  });

  it('resumes a paused rule and logs RESUMED', async () => {
    const { service, tx } = setup();
    tx.automationRule.findFirst
      .mockResolvedValueOnce(row({ active: false }))
      .mockResolvedValueOnce(row());
    await service.setActive(ME, RULE, true);
    expect(tx.automationRule.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ active: false }),
        data: { active: true },
      }),
    );
    expect(tx.automationRuleChange.create.mock.calls[0][0].data.kind).toBe(
      'RESUMED',
    );
  });

  it('writes no log for a repeat pause and still returns the rule', async () => {
    const { service, tx } = setup();
    tx.automationRule.updateMany.mockResolvedValue({ count: 0 });
    tx.automationRule.findFirst.mockResolvedValue(row({ active: false }));
    const result = await service.setActive(ME, RULE, false);
    expect(tx.automationRuleChange.create).not.toHaveBeenCalled();
    expect(result.active).toBe(false);
  });

  it('gives 404 for an unknown, foreign or archived rule', async () => {
    const { service, tx } = setup();
    tx.automationRule.updateMany.mockResolvedValue({ count: 0 });
    tx.automationRule.findFirst.mockResolvedValue(null);
    await expect(service.setActive(ME, RULE, false)).rejects.toThrow(NOT_FOUND);
    expect(tx.automationRule.findFirst).toHaveBeenLastCalledWith({
      where: { id: RULE, archivedAt: null, createdBy: { agencyId: AGENCY } },
      select: expect.any(Object),
    });
  });
});

describe('AutomationRulesService.archive', () => {
  it('pauses and archives the rule, and logs ARCHIVED with before and after', async () => {
    const { service, tx } = setup();
    tx.automationRule.findUniqueOrThrow.mockResolvedValue(
      row({ active: false, archivedAt: new Date('2026-12-06T00:00:00Z') }),
    );
    const result = await service.archive(ME, RULE);
    const call = tx.automationRule.updateMany.mock.calls[0][0];
    expect(call.where).toEqual({
      id: RULE,
      archivedAt: null,
      createdBy: { agencyId: AGENCY },
    });
    expect(call.data.active).toBe(false);
    expect(call.data.archivedAt).toBeInstanceOf(Date);
    const change = tx.automationRuleChange.create.mock.calls[0][0].data;
    expect(change.kind).toBe('ARCHIVED');
    expect(change.before.archived).toBe(false);
    expect(change.after.archived).toBe(true);
    expect(result.archivedAt).toBe('2026-12-06T00:00:00.000Z');
  });

  it('gives 404 and logs nothing when it is already archived', async () => {
    const { service, tx } = setup();
    tx.automationRule.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.archive(ME, RULE)).rejects.toThrow(NOT_FOUND);
    expect(tx.automationRuleChange.create).not.toHaveBeenCalled();
  });

  it('gives 404 for a rule of another agency, found by no lock read', async () => {
    const { service, tx } = setup();
    tx.automationRule.findFirst.mockResolvedValue(null);
    await expect(service.archive(ME, RULE)).rejects.toThrow(NOT_FOUND);
    expect(tx.automationRuleChange.create).not.toHaveBeenCalled();
  });
});

describe('AutomationRulesService.runs', () => {
  const run = {
    id: 'run-1',
    ruleId: RULE,
    event: 'candidate.created',
    subjectId: 'cand-1',
    status: 'SUCCEEDED',
    results: [{ type: 'NOTIFY', ok: true, message: 'Notice sent.' }],
    createdAt: new Date('2026-12-05T00:00:00Z'),
    rule: { name: 'Deepa rule' },
  };

  it('limits to the agency without filters, with one where for list and count', async () => {
    const { service, prisma } = setup();
    prisma.automationRun.findMany.mockResolvedValue([run]);
    prisma.automationRun.count.mockResolvedValue(1);
    const page = await service.runs(ME, { page: 1, pageSize: 20 } as never);
    const where = { rule: { createdBy: { agencyId: AGENCY } } };
    expect(prisma.automationRun.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where, skip: 0, take: 20 }),
    );
    expect(prisma.automationRun.count).toHaveBeenCalledWith({ where });
    expect(page.items[0]).toMatchObject({
      id: 'run-1',
      ruleName: 'Deepa rule',
      createdAt: '2026-12-05T00:00:00.000Z',
    });
  });

  it('adds the rule and status filters when given', async () => {
    const { service, prisma } = setup();
    prisma.automationRun.findMany.mockResolvedValue([]);
    prisma.automationRun.count.mockResolvedValue(0);
    await service.runs(ME, {
      page: 1,
      pageSize: 20,
      ruleId: RULE,
      status: 'BLOCKED',
    } as never);
    const where = {
      rule: { createdBy: { agencyId: AGENCY } },
      ruleId: RULE,
      status: 'BLOCKED',
    };
    expect(prisma.automationRun.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where }),
    );
    expect(prisma.automationRun.count).toHaveBeenCalledWith({ where });
  });
});

describe('AutomationRulesService.changes', () => {
  const step = (over: object = {}) => ({
    id: 'chg-1',
    kind: 'UPDATED',
    before: null,
    after: {
      name: 'Deepa rule',
      event: 'candidate.created',
      conditions: [],
      actions: [],
      active: true,
      archived: false,
    },
    createdAt: new Date('2026-12-05T00:00:00Z'),
    changedBy: { name: 'Deepa Owner' },
    ...over,
  });

  it('gives 404 for a rule outside the agency and reads no steps', async () => {
    const { service, prisma } = setup();
    prisma.automationRule.findFirst.mockResolvedValue(null);
    await expect(
      service.changes(ME, RULE, { page: 1, pageSize: 10 } as never),
    ).rejects.toThrow(NOT_FOUND);
    expect(prisma.automationRule.findFirst).toHaveBeenCalledWith({
      where: { id: RULE, createdBy: { agencyId: AGENCY } },
      select: { id: true },
    });
    expect(prisma.automationRuleChange.findMany).not.toHaveBeenCalled();
  });

  it('maps each step, keeping history readable for an archived rule', async () => {
    const { service, prisma } = setup();
    prisma.automationRule.findFirst.mockResolvedValue({ id: RULE });
    prisma.automationRuleChange.findMany.mockResolvedValue([
      step(),
      step({ id: 'chg-0', kind: 'CREATED', after: 'garbage' }),
    ]);
    prisma.automationRuleChange.count.mockResolvedValue(2);
    const page = await service.changes(ME, RULE, {
      page: 1,
      pageSize: 10,
    } as never);
    expect(prisma.automationRuleChange.count).toHaveBeenCalledWith({
      where: { ruleId: RULE },
    });
    expect(page.total).toBe(2);
    expect(page.items[0]).toMatchObject({
      id: 'chg-1',
      kind: 'UPDATED',
      before: null,
      changedByName: 'Deepa Owner',
      createdAt: '2026-12-05T00:00:00.000Z',
    });
    expect(page.items[0].after?.name).toBe('Deepa rule');
    // A malformed stored snapshot reads as none.
    expect(page.items[1].after).toBeNull();
  });
});

describe('AutomationRulesService names of action people (T-822, D-600)', () => {
  it('looks the names up only among people of the caller’s agency, so a stored action pointing elsewhere reads "Unknown person"', async () => {
    const { service, prisma } = setup();
    prisma.automationRule.findMany.mockResolvedValue([row()]);
    prisma.automationRule.count.mockResolvedValue(1);
    // The database applies the agency filter: a person of another agency is not returned.
    prisma.user.findMany.mockImplementation(
      (args: { where: { agencyId?: string } }) =>
        Promise.resolve(
          args.where.agencyId === AGENCY
            ? []
            : [{ id: PERSON, name: 'Deepa Elsewhere' }],
        ),
    );
    const page = await service.list(ME, query);
    expect(prisma.user.findMany).toHaveBeenCalledWith({
      where: { id: { in: [PERSON] }, agencyId: AGENCY },
      select: { id: true, name: true },
    });
    expect(page.items[0].actions[0].userName).toBe('Unknown person');
    expect(JSON.stringify(page)).not.toContain('Deepa Elsewhere');
  });

  it('every write that answers with the rule scopes the names the same way', async () => {
    const { service, prisma, tx } = setup();
    tx.automationRule.findFirst
      .mockResolvedValueOnce(row())
      .mockResolvedValueOnce(row({ active: false }));
    await service.setActive(ME, RULE, false);
    await service.create(ME, createDto());
    await service.update(ME, RULE, { name: 'x' } as never);
    await service.archive(ME, RULE);
    expect(prisma.user.findMany).toHaveBeenCalledTimes(4);
    for (const [args] of prisma.user.findMany.mock.calls) {
      expect(args.where.agencyId).toBe(AGENCY);
    }
  });

  it('an empty page answers no items, with the total and page echoed, and asks for no run dates', async () => {
    const { service, prisma } = setup();
    prisma.automationRule.findMany.mockResolvedValue([]);
    prisma.automationRule.count.mockResolvedValue(0);
    await expect(service.list(ME, query)).resolves.toEqual({
      items: [],
      total: 0,
      page: 2,
      pageSize: 10,
    });
    expect(prisma.automationRun.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({ where: { ruleId: { in: [] } } }),
    );
  });

  it('a rule that never ran shows lastRunAt null even when other rules did', async () => {
    const { service, prisma } = setup();
    prisma.automationRule.findMany.mockResolvedValue([row()]);
    prisma.automationRule.count.mockResolvedValue(1);
    prisma.automationRun.groupBy.mockResolvedValue([
      { ruleId: 'other-rule', _max: { createdAt: new Date() } },
    ]);
    const page = await service.list(ME, query);
    expect(page.items[0].lastRunAt).toBeNull();
  });

  it('a run row with a null newest date still shows lastRunAt null', async () => {
    const { service, prisma } = setup();
    prisma.automationRule.findMany.mockResolvedValue([row()]);
    prisma.automationRule.count.mockResolvedValue(1);
    prisma.automationRun.groupBy.mockResolvedValue([
      { ruleId: RULE, _max: { createdAt: null } },
    ]);
    expect((await service.list(ME, query)).items[0].lastRunAt).toBeNull();
  });
});

describe('AutomationRulesService.update edge cases (T-871)', () => {
  it('gives 404 and writes nothing for an archived rule', async () => {
    const { service, tx } = setup();
    tx.automationRule.findFirst.mockResolvedValue(
      row({ archivedAt: new Date('2026-12-02T00:00:00Z') }),
    );
    await expect(
      service.update(ME, RULE, { name: 'x' } as never),
    ).rejects.toThrow(NOT_FOUND);
    expect(tx.automationRule.updateMany).not.toHaveBeenCalled();
    expect(tx.automationRuleChange.create).not.toHaveBeenCalled();
  });

  it('gives 404 and writes nothing when the stored event is not an automation event', async () => {
    const { service, tx } = setup();
    tx.automationRule.findFirst.mockResolvedValue(row({ event: 'old.event' }));
    await expect(
      service.update(ME, RULE, { name: 'x' } as never),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.automationRule.updateMany).not.toHaveBeenCalled();
    expect(tx.automationRuleChange.create).not.toHaveBeenCalled();
  });

  it('gives 404 and writes nothing for a rule the agency does not own', async () => {
    const { service, tx } = setup();
    tx.automationRule.findFirst.mockResolvedValue(null);
    await expect(
      service.update(ME, RULE, { name: 'x' } as never),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.automationRule.updateMany).not.toHaveBeenCalled();
  });

  it('conditions sent as an empty list clear the stored ones', async () => {
    const { service, tx } = setup();
    await service.update(ME, RULE, { conditions: [] } as never);
    expect(tx.automationRule.updateMany).toHaveBeenCalledWith({
      where: { id: RULE, archivedAt: null, createdBy: { agencyId: AGENCY } },
      data: expect.objectContaining({ conditions: [] }),
    });
  });

  it('new conditions keep first-seen order and count a repeated value once', async () => {
    const { service, tx } = setup();
    await service.update(ME, RULE, {
      conditions: [
        {
          field: 'stage',
          op: 'IN',
          values: ['SELECTED', 'INTERVIEW_SCHEDULED', 'SELECTED'],
        },
      ],
    } as never);
    expect(
      tx.automationRule.updateMany.mock.calls[0][0].data.conditions,
    ).toEqual([
      {
        field: 'stage',
        op: 'IN',
        values: ['SELECTED', 'INTERVIEW_SCHEDULED'],
      },
    ]);
  });

  it('refuses an archived person in new actions inside the transaction and writes nothing', async () => {
    const { service, tx } = setup();
    tx.user.count.mockResolvedValue(0);
    await expect(
      service.update(ME, RULE, {
        actions: [{ type: 'NOTIFY', userId: PERSON, text: 'Hi' }],
      } as never),
    ).rejects.toThrow('Choose people who are still active.');
    expect(tx.user.count).toHaveBeenCalledWith({
      where: { id: { in: [PERSON] }, agencyId: AGENCY, archivedAt: null },
    });
    expect(tx.automationRule.updateMany).not.toHaveBeenCalled();
    expect(tx.automationRuleChange.create).not.toHaveBeenCalled();
  });

  it('does not re-check the people of actions the dto leaves out', async () => {
    const { service, tx } = setup();
    await service.update(ME, RULE, { name: 'x' } as never);
    expect(tx.user.count).not.toHaveBeenCalled();
  });
});

describe('AutomationRulesService.setActive and runs edge cases (T-871)', () => {
  it('resuming a rule that is already active writes no change row and returns it', async () => {
    const { service, tx } = setup();
    tx.automationRule.updateMany.mockResolvedValue({ count: 0 });
    tx.automationRule.findFirst.mockResolvedValue(row({ active: true }));
    const result = await service.setActive(ME, RULE, true);
    expect(tx.automationRuleChange.create).not.toHaveBeenCalled();
    expect(result.active).toBe(true);
  });

  it('runs filtered by status only has no ruleId key, and list and count share the where', async () => {
    const { service, prisma } = setup();
    prisma.automationRun.findMany.mockResolvedValue([]);
    prisma.automationRun.count.mockResolvedValue(0);
    await service.runs(ME, {
      page: 1,
      pageSize: 20,
      status: 'FAILED',
    } as never);
    const where = {
      rule: { createdBy: { agencyId: AGENCY } },
      status: 'FAILED',
    };
    expect(prisma.automationRun.findMany.mock.calls[0][0].where).toEqual(where);
    expect(
      prisma.automationRun.findMany.mock.calls[0][0].where,
    ).not.toHaveProperty('ruleId');
    expect(prisma.automationRun.count).toHaveBeenCalledWith({ where });
  });

  it('create refuses an archived action person before it opens a transaction', async () => {
    const { service, prisma } = setup();
    prisma.user.count.mockResolvedValue(0);
    await expect(service.create(ME, createDto())).rejects.toThrow(
      'Choose people who are still active.',
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
