import {
  BadRequestException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { vi } from 'vitest';
import { inAgency } from '../common/agency.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { toRunResponse } from './automation-run-response.js';
import { AutomationRulesService } from './automation-rules.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const owner = { agencyId: AGENCY, id: 'owner1' };
const USER = 'user-aaaa';

function ruleRow(over: Record<string, unknown> = {}) {
  return {
    id: 'r1',
    name: 'Tell Deepa',
    event: 'submission.stage_changed',
    conditions: [{ field: 'stage', op: 'IN', values: ['SELECTED'] }],
    actions: [{ type: 'NOTIFY', userId: USER, text: 'Selected', dueInDays: null }],
    active: true,
    archivedAt: null as Date | null,
    createdAt: new Date('2026-11-01T00:00:00Z'),
    createdBy: { name: 'Boss' },
    ...over,
  };
}

function build() {
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    automationRule: {
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue(ruleRow()),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: vi.fn().mockResolvedValue(ruleRow()),
      findFirst: vi.fn().mockResolvedValue(ruleRow()),
    },
    automationRuleChange: { create: vi.fn().mockResolvedValue({}) },
  };
  const prisma = {
    automationRule: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      findFirst: vi.fn(),
    },
    automationRun: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    user: {
      count: vi.fn().mockResolvedValue(1),
      findMany: vi.fn().mockResolvedValue([{ id: USER, name: 'Deepa' }]),
    },
    $transaction: vi.fn((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (t: typeof tx) => unknown)(tx)
        : Promise.all(arg as Promise<unknown>[]),
    ),
  };
  return {
    svc: new AutomationRulesService(prisma as unknown as PrismaService),
    tx,
    prisma,
  };
}

const createDto = {
  name: 'Tell Deepa',
  event: 'submission.stage_changed' as const,
  conditions: [{ field: 'stage' as const, op: 'IN' as const, values: ['SELECTED', 'SELECTED'] }],
  actions: [{ type: 'NOTIFY' as const, userId: USER, text: 'Selected' }],
};
const query = { page: 1, pageSize: 20 };

describe('AutomationRulesService.list', () => {
  it("lists live rules of the Owner's agency, or archived ones on request", async () => {
    const { svc, prisma } = build();
    await svc.list(owner, query);
    expect(prisma.automationRule.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { createdBy: inAgency(owner), archivedAt: null },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      }),
    );
    await svc.list(owner, { ...query, archived: true });
    expect(prisma.automationRule.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { createdBy: inAgency(owner), archivedAt: { not: null } },
      }),
    );
  });

  it('names each action person, the last run time and falls back for an unknown person or no run', async () => {
    const { svc, prisma } = build();
    prisma.automationRule.findMany.mockResolvedValue([
      ruleRow(),
      ruleRow({
        id: 'r2',
        archivedAt: new Date('2026-11-05T00:00:00Z'),
        actions: [{ type: 'NOTIFY', userId: 'gone', text: 'x', dueInDays: 2 }],
        conditions: 'garbage',
      }),
    ]);
    prisma.automationRule.count.mockResolvedValue(2);
    prisma.automationRun.groupBy.mockResolvedValue([
      { ruleId: 'r1', _max: { createdAt: new Date('2026-11-07T10:00:00Z') } },
    ]);
    const page = await svc.list(owner, query);
    expect(page.total).toBe(2);
    expect(page.items[0]).toMatchObject({
      createdByName: 'Boss',
      lastRunAt: '2026-11-07T10:00:00.000Z',
      archivedAt: null,
      createdAt: '2026-11-01T00:00:00.000Z',
    });
    expect(page.items[0]?.actions[0]?.userName).toBe('Deepa');
    expect(page.items[1]?.actions[0]?.userName).toBe('Unknown person');
    expect(page.items[1]?.lastRunAt).toBeNull();
    expect(page.items[1]?.archivedAt).toBe('2026-11-05T00:00:00.000Z');
    // a malformed stored conditions column reads as none
    expect(page.items[1]?.conditions).toEqual([]);
  });
});

describe('AutomationRulesService.create', () => {
  it('refuses a condition that does not suit the event', async () => {
    const { svc, prisma } = build();
    await expect(
      svc.create(owner, { ...createDto, event: 'candidate.created' }),
    ).rejects.toThrow('This event cannot be filtered');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses a due date on anything but a task', async () => {
    const { svc } = build();
    await expect(
      svc.create(owner, {
        ...createDto,
        actions: [{ type: 'NOTIFY', userId: USER, text: 'x', dueInDays: 3 }],
      }),
    ).rejects.toThrow('Only a task has a due date.');
  });

  it('refuses a person who is not active in the agency, before opening the transaction', async () => {
    const { svc, prisma } = build();
    prisma.user.count.mockResolvedValue(0);
    await expect(svc.create(owner, createDto)).rejects.toThrow(
      'Choose people who are still active.',
    );
    expect(prisma.user.count).toHaveBeenCalledWith({
      where: { id: { in: [USER] }, ...inAgency(owner), archivedAt: null },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('counts a person named by two actions once', async () => {
    const { svc, prisma } = build();
    await svc.create(owner, {
      ...createDto,
      actions: [
        { type: 'NOTIFY', userId: USER, text: 'a' },
        { type: 'CREATE_TASK', userId: USER, text: 'b', dueInDays: 2 },
      ],
    });
    expect(prisma.user.count).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: { in: [USER] } }),
    });
  });

  it('refuses the 51st live rule with 422', async () => {
    const { svc, tx } = build();
    tx.automationRule.count.mockResolvedValue(50);
    await expect(svc.create(owner, createDto)).rejects.toBeInstanceOf(
      UnprocessableEntityException,
    );
    expect(tx.automationRule.create).not.toHaveBeenCalled();
    expect(tx.automationRule.count).toHaveBeenCalledWith({
      where: { archivedAt: null, createdBy: inAgency(owner) },
    });
  });

  it('writes the rule with de-duplicated condition values, the caller as creator and a CREATED change row under the table lock', async () => {
    const { svc, tx } = build();
    const out = await svc.create(owner, createDto);
    expect(tx.$executeRaw).toHaveBeenCalledOnce();
    expect(tx.automationRule.create).toHaveBeenCalledWith({
      data: {
        name: 'Tell Deepa',
        event: 'submission.stage_changed',
        conditions: [{ field: 'stage', op: 'IN', values: ['SELECTED'] }],
        actions: [{ type: 'NOTIFY', userId: USER, text: 'Selected', dueInDays: null }],
        createdById: 'owner1',
      },
      select: expect.anything(),
    });
    expect(tx.automationRuleChange.create).toHaveBeenCalledWith({
      data: { ruleId: 'r1', kind: 'CREATED', changedById: 'owner1' },
    });
    expect(out.id).toBe('r1');
  });
});

describe('AutomationRulesService.update', () => {
  const current = {
    event: 'submission.stage_changed',
    conditions: [{ field: 'stage', op: 'IN', values: ['SELECTED'] }],
    actions: [{ type: 'NOTIFY', userId: USER, text: 'Selected', dueInDays: null }],
  };

  it('answers 404 for a rule of another agency, an archived one or one with an unknown stored event', async () => {
    const { svc, prisma } = build();
    prisma.automationRule.findFirst.mockResolvedValue(null);
    await expect(svc.update(owner, 'r1', { name: 'x' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.automationRule.findFirst).toHaveBeenCalledWith({
      where: { id: 'r1', archivedAt: null, createdBy: inAgency(owner) },
      select: { event: true, conditions: true, actions: true },
    });
    prisma.automationRule.findFirst.mockResolvedValue({ ...current, event: 'removed.event' });
    await expect(svc.update(owner, 'r1', { name: 'x' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('re-checks the stored conditions against a new event', async () => {
    const { svc, prisma } = build();
    prisma.automationRule.findFirst.mockResolvedValue(current);
    await expect(
      svc.update(owner, 'r1', { event: 'invoice.issued' }),
    ).rejects.toThrow('This event cannot be filtered');
  });

  it('keeps stored conditions and actions when only the name changes, and does not re-check people', async () => {
    const { svc, prisma, tx } = build();
    prisma.automationRule.findFirst.mockResolvedValue(current);
    await svc.update(owner, 'r1', { name: 'New name' });
    expect(prisma.user.count).not.toHaveBeenCalled();
    expect(tx.automationRule.updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', archivedAt: null, createdBy: inAgency(owner) },
      data: {
        name: 'New name',
        event: 'submission.stage_changed',
        conditions: current.conditions,
        actions: current.actions,
      },
    });
    expect(tx.automationRuleChange.create).toHaveBeenCalledWith({
      data: { ruleId: 'r1', kind: 'UPDATED', changedById: 'owner1' },
    });
  });

  it('leaves the name alone when none is sent, and checks the people of new actions', async () => {
    const { svc, prisma, tx } = build();
    prisma.automationRule.findFirst.mockResolvedValue(current);
    await svc.update(owner, 'r1', {
      conditions: [],
      actions: [{ type: 'CREATE_TASK', userId: USER, text: 'Call', dueInDays: 2 }],
    });
    expect(prisma.user.count).toHaveBeenCalledOnce();
    const data = (
      tx.automationRule.updateMany.mock.calls[0]![0] as { data: Record<string, unknown> }
    ).data;
    expect(data).not.toHaveProperty('name');
    expect(data.conditions).toEqual([]);
  });

  it('refuses new actions that name an inactive person', async () => {
    const { svc, prisma } = build();
    prisma.automationRule.findFirst.mockResolvedValue(current);
    prisma.user.count.mockResolvedValue(0);
    await expect(
      svc.update(owner, 'r1', {
        actions: [{ type: 'NOTIFY', userId: 'gone', text: 'x' }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('answers 404 when the rule was archived between the read and the write', async () => {
    const { svc, prisma, tx } = build();
    prisma.automationRule.findFirst.mockResolvedValue(current);
    tx.automationRule.updateMany.mockResolvedValue({ count: 0 });
    await expect(svc.update(owner, 'r1', { name: 'x' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(tx.automationRuleChange.create).not.toHaveBeenCalled();
  });
});

describe('AutomationRulesService.setActive', () => {
  it('pauses an active rule and logs PAUSED', async () => {
    const { svc, tx } = build();
    await svc.setActive(owner, 'r1', false);
    expect(tx.automationRule.updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', archivedAt: null, active: true, createdBy: inAgency(owner) },
      data: { active: false },
    });
    expect(tx.automationRuleChange.create).toHaveBeenCalledWith({
      data: { ruleId: 'r1', kind: 'PAUSED', changedById: 'owner1' },
    });
  });

  it('resumes a paused rule and logs RESUMED', async () => {
    const { svc, tx } = build();
    await svc.setActive(owner, 'r1', true);
    expect(tx.automationRuleChange.create).toHaveBeenCalledWith({
      data: { ruleId: 'r1', kind: 'RESUMED', changedById: 'owner1' },
    });
  });

  it('writes nothing for a step that changes nothing', async () => {
    const { svc, tx } = build();
    tx.automationRule.updateMany.mockResolvedValue({ count: 0 });
    await svc.setActive(owner, 'r1', true);
    expect(tx.automationRuleChange.create).not.toHaveBeenCalled();
  });

  it('answers 404 when the rule is not found in the agency or is archived', async () => {
    const { svc, tx } = build();
    tx.automationRule.updateMany.mockResolvedValue({ count: 0 });
    tx.automationRule.findFirst.mockResolvedValue(null);
    await expect(svc.setActive(owner, 'r1', true)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('AutomationRulesService.archive', () => {
  it('pauses and archives in one step and logs ARCHIVED', async () => {
    const { svc, tx } = build();
    await svc.archive(owner, 'r1');
    expect(tx.automationRule.updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', archivedAt: null, createdBy: inAgency(owner) },
      data: { active: false, archivedAt: expect.any(Date) },
    });
    expect(tx.automationRuleChange.create).toHaveBeenCalledWith({
      data: { ruleId: 'r1', kind: 'ARCHIVED', changedById: 'owner1' },
    });
  });

  it('answers 404 for a rule already archived or of another agency', async () => {
    const { svc, tx } = build();
    tx.automationRule.updateMany.mockResolvedValue({ count: 0 });
    await expect(svc.archive(owner, 'r1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('AutomationRulesService.runs and toRunResponse', () => {
  it('filters the run log by agency, rule and status', async () => {
    const { svc, prisma } = build();
    await svc.runs(owner, { ...query, ruleId: 'r1', status: 'FAILED' });
    expect(prisma.automationRun.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { rule: { createdBy: inAgency(owner) }, ruleId: 'r1', status: 'FAILED' },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      }),
    );
    await svc.runs(owner, query);
    expect(prisma.automationRun.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { rule: { createdBy: inAgency(owner) } } }),
    );
  });

  it('keeps only well-formed results and falls back to the first event for a removed one', () => {
    const base = {
      id: 'x1',
      ruleId: 'r1',
      subjectId: 's1',
      status: 'PARTIAL' as const,
      createdAt: new Date('2026-11-01T00:00:00Z'),
      rule: { name: 'Tell Deepa' },
    };
    const out = toRunResponse({
      ...base,
      event: 'invoice.issued',
      results: [
        { type: 'NOTIFY', ok: true, message: 'Told Deepa' },
        { type: 'NOTIFY', ok: 'yes', message: 'bad ok' },
        { type: 'UNKNOWN', ok: true, message: 'bad type' },
        null,
        'text',
      ],
    });
    expect(out.event).toBe('invoice.issued');
    expect(out.results).toEqual([{ type: 'NOTIFY', ok: true, message: 'Told Deepa' }]);
    expect(out.createdAt).toBe('2026-11-01T00:00:00.000Z');
    const old = toRunResponse({ ...base, event: 'removed.event', results: 'not a list' });
    expect(old.event).toBe('candidate.created');
    expect(old.results).toEqual([]);
  });
});
