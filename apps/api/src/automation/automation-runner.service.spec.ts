import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { vi } from 'vitest';
import { inAgency } from '../common/agency.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { WebhookDeliveryService } from '../integrations/webhook-delivery.service.js';
import type { TasksService } from '../tasks/tasks.service.js';
import { AutomationApprovalsService } from './automation-approvals.service.js';
import {
  AutomationRunnerService,
  running,
  statusOf,
  subjectOf,
} from './automation-runner.service.js';
import { contextOf, withContext } from './automation-rule.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
/** 13 Nov 2026 India. */
const NOW = new Date('2026-11-13T06:00:00Z');
const OWNER = {
  id: 'owner1',
  name: 'Boss',
  role: 'BOSS' as const,
  agencyId: AGENCY,
  archivedAt: null as Date | null,
};

function rule(over: Record<string, unknown> = {}) {
  return {
    id: 'r1',
    name: 'Tell Deepa',
    conditions: [] as object[],
    actions: [{ type: 'NOTIFY', userId: 'u1', text: 'Hello', dueInDays: null }] as object[],
    createdBy: OWNER,
    ...over,
  };
}

function build(rules: object[] = [rule()]) {
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    automationRun: {
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn().mockResolvedValue({ id: 'run1' }),
    },
    automationApproval: { create: vi.fn().mockResolvedValue({}) },
    user: {
      findMany: vi.fn().mockResolvedValue([{ id: 'u1', mutedNotificationKinds: [] }]),
    },
    notification: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
  };
  const prisma = {
    automationRule: { findMany: vi.fn().mockResolvedValue(rules) },
    automationRun: {
      create: vi.fn().mockResolvedValue({}),
      update: vi.fn().mockResolvedValue({}),
    },
    user: {
      findFirst: vi.fn().mockResolvedValue({ id: 'u1' }),
      findMany: tx.user.findMany,
    },
    notification: tx.notification,
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const tasks = { create: vi.fn().mockResolvedValue({}) };
  let listener: ((e: string, d: object, a: string) => Promise<void>) | undefined;
  const webhooks = {
    listen: vi.fn((fn: typeof listener) => {
      listener = fn;
    }),
  };
  const svc = new AutomationRunnerService(
    prisma as unknown as PrismaService,
    tasks as unknown as TasksService,
    webhooks as unknown as WebhookDeliveryService,
  );
  return { svc, prisma, tx, tasks, webhooks, listener: () => listener };
}

const stageEvent = { submissionId: 's1', stage: 'SELECTED' };

describe('subjectOf', () => {
  it.each([
    ['candidate.created', { candidateId: 'c1' }, 'c1'],
    ['joining.scheduled', { joiningId: 'j1' }, 'j1'],
    ['invoice.issued', { invoiceId: 'i1' }, 'i1'],
  ] as const)('reads the id of %s', (event, data, id) => {
    expect(subjectOf(event, data)).toEqual({ id, facts: {} });
  });

  it.each([
    ['candidate.created', { candidateId: 5 }],
    ['joining.scheduled', {}],
    ['invoice.issued', { invoiceId: null }],
    ['submission.stage_changed', { submissionId: 's1' }],
    ['submission.stage_changed', { stage: 'SELECTED' }],
  ] as const)('ignores an unusable %s', (event, data) => {
    expect(subjectOf(event, data as never)).toBeNull();
  });

  it('carries the new stage as a fact of a stage move', () => {
    expect(subjectOf('submission.stage_changed', stageEvent)).toEqual({
      id: 's1',
      facts: { stage: 'SELECTED' },
    });
  });
});

describe('statusOf', () => {
  const r = (ok: boolean) => ({ type: 'NOTIFY' as const, ok, message: '' });
  it('is SUCCEEDED when every action worked, PARTIAL between, FAILED when none or no actions', () => {
    expect(statusOf([r(true), r(true)])).toBe('SUCCEEDED');
    expect(statusOf([r(true), r(false)])).toBe('PARTIAL');
    expect(statusOf([r(false)])).toBe('FAILED');
    expect(statusOf([])).toBe('FAILED');
  });
});

describe('context helpers', () => {
  it('names the new stage for a stage move and nothing otherwise', () => {
    expect(contextOf({ stage: 'SELECTED' })).toMatch(/new stage: Selected/);
    expect(contextOf({ stage: 'NOT_A_STAGE' })).toBe('');
    expect(contextOf({})).toBe('');
  });

  it('keeps an action text within the limit with an ellipsis', () => {
    expect(withContext('Hello', ' (x)')).toBe('Hello (x)');
    const long = withContext('a'.repeat(300), ' (x)');
    expect(long.endsWith('…')).toBe(true);
    expect(long.length).toBeLessThan(300);
  });
});

describe('AutomationRunnerService.onModuleInit', () => {
  it('listens on the webhook emission point and hands events to handle', async () => {
    const { svc, webhooks, listener, prisma } = build([]);
    svc.onModuleInit();
    expect(webhooks.listen).toHaveBeenCalledOnce();
    await listener()?.('candidate.created', { candidateId: 'c1' }, AGENCY);
    expect(prisma.automationRule.findMany).toHaveBeenCalled();
  });
});

describe('AutomationRunnerService.handle', () => {
  it('ignores an event that is not on the list or has no usable subject, without reading rules', async () => {
    const { svc, prisma } = build();
    await svc.handle('payment.received', { x: 1 }, AGENCY, NOW);
    await svc.handle('candidate.created', {}, AGENCY, NOW);
    expect(prisma.automationRule.findMany).not.toHaveBeenCalled();
  });

  it("reads only live rules of the event's agency, oldest first, capped", async () => {
    const { svc, prisma } = build([]);
    await svc.handle('submission.stage_changed', stageEvent, AGENCY, NOW);
    expect(prisma.automationRule.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          event: 'submission.stage_changed',
          active: true,
          archivedAt: null,
          createdBy: { agencyId: AGENCY },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: 50,
      }),
    );
  });

  it('skips a rule whose conditions do not hold for the stage it moved to', async () => {
    const { svc, prisma } = build([
      rule({ conditions: [{ field: 'stage', op: 'IN', values: ['JOINED'] }] }),
    ]);
    await svc.handle('submission.stage_changed', stageEvent, AGENCY, NOW);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('runs a rule whose NOT IN condition holds', async () => {
    const { svc, prisma } = build([
      rule({ conditions: [{ field: 'stage', op: 'NOT_IN', values: ['JOINED'] }] }),
    ]);
    await svc.handle('submission.stage_changed', stageEvent, AGENCY, NOW);
    expect(prisma.automationRun.update).toHaveBeenCalledOnce();
  });

  it('notifies the person with the stage added to the text, under the run lock, and ends SUCCEEDED', async () => {
    const { svc, prisma, tx } = build();
    await svc.handle('submission.stage_changed', stageEvent, AGENCY, NOW);
    expect(tx.$executeRaw).toHaveBeenCalledOnce();
    expect(tx.automationRun.findMany).toHaveBeenCalledWith({
      where: { ruleId: 'r1', createdAt: { gte: new Date('2026-11-13T05:59:00Z') } },
      orderBy: { createdAt: 'desc' },
      take: 30,
      select: { status: true },
    });
    expect(prisma.user.findFirst).toHaveBeenCalledWith({
      where: { id: 'u1', ...inAgency(OWNER), archivedAt: null },
      select: { id: true },
    });
    expect(tx.notification.createMany).toHaveBeenCalledWith({
      data: [
        {
          userId: 'u1',
          kind: 'AUTOMATION_NOTICE',
          message: 'Hello (new stage: Selected)',
        },
      ],
      skipDuplicates: undefined,
    });
    expect(prisma.automationRun.update).toHaveBeenCalledWith({
      where: { id: 'run1' },
      data: {
        status: 'SUCCEEDED',
        results: [{ type: 'NOTIFY', ok: true, message: 'Notice sent.' }],
      },
    });
  });

  it('creates a task for the person due in the given days from the India day, naming the rule', async () => {
    const { svc, tasks } = build([
      rule({
        actions: [{ type: 'CREATE_TASK', userId: 'u1', text: 'Call', dueInDays: 3 }],
      }),
    ]);
    await svc.handle('candidate.created', { candidateId: 'c1' }, AGENCY, NOW);
    expect(tasks.create).toHaveBeenCalledWith(OWNER, {
      title: 'Call',
      notes: 'Made by the rule "Tell Deepa".',
      assigneeId: 'u1',
      dueDate: '2026-11-16',
    });
  });

  it('gives a task with no due days no due date', async () => {
    const { svc, tasks } = build([
      rule({ actions: [{ type: 'CREATE_TASK', userId: 'u1', text: 'Call' }] }),
    ]);
    await svc.handle('candidate.created', { candidateId: 'c1' }, AGENCY, NOW);
    expect(tasks.create).toHaveBeenCalledWith(
      OWNER,
      expect.objectContaining({ dueDate: null }),
    );
  });

  it('counts the India day, not UTC, for a task due today', async () => {
    const { svc, tasks } = build([
      rule({ actions: [{ type: 'CREATE_TASK', userId: 'u1', text: 'Call', dueInDays: 0 }] }),
    ]);
    await svc.handle(
      'candidate.created',
      { candidateId: 'c1' },
      AGENCY,
      new Date('2026-11-13T19:00:00Z'),
    );
    expect(tasks.create).toHaveBeenCalledWith(
      OWNER,
      expect.objectContaining({ dueDate: '2026-11-14' }),
    );
  });

  it('asks for an approval and tells the approver in one transaction', async () => {
    const { svc, tx } = build([
      rule({ actions: [{ type: 'REQUEST_APPROVAL', userId: 'u1', text: 'Approve offer' }] }),
    ]);
    await svc.handle('joining.scheduled', { joiningId: 'j1' }, AGENCY, NOW);
    expect(tx.automationApproval.create).toHaveBeenCalledWith({
      data: {
        ruleId: 'r1',
        runId: 'run1',
        subjectId: 'j1',
        title: 'Approve offer',
        approverId: 'u1',
      },
    });
    expect(tx.notification.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [
          {
            userId: 'u1',
            kind: 'AUTOMATION_APPROVAL_ASKED',
            message: 'Approval asked: Approve offer',
          },
        ],
      }),
    );
  });

  it('records a refusal as the action result: the person is no longer active', async () => {
    const { svc, prisma } = build();
    prisma.user.findFirst.mockResolvedValue(null);
    await svc.handle('candidate.created', { candidateId: 'c1' }, AGENCY, NOW);
    expect(prisma.automationRun.update).toHaveBeenCalledWith({
      where: { id: 'run1' },
      data: {
        status: 'FAILED',
        results: [{ type: 'NOTIFY', ok: false, message: 'That person is no longer active.' }],
      },
    });
  });

  it.each([
    ['archived', { archivedAt: new Date() }],
    ['no longer the Owner', { role: 'MANAGER' as const }],
  ])('does nothing when the rule creator is %s', async (_n, over) => {
    const { svc, prisma } = build([rule({ createdBy: { ...OWNER, ...over } })]);
    await svc.handle('candidate.created', { candidateId: 'c1' }, AGENCY, NOW);
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
    expect(prisma.automationRun.update).toHaveBeenCalledWith({
      where: { id: 'run1' },
      data: {
        status: 'FAILED',
        results: [
          {
            type: 'NOTIFY',
            ok: false,
            message: 'The person who made the rule can no longer run rules.',
          },
        ],
      },
    });
  });

  it('turns an HTTP refusal of an action into its result and an unknown error into a safe sentence', async () => {
    const http = build([
      rule({ actions: [{ type: 'CREATE_TASK', userId: 'u1', text: 'x' }] }),
    ]);
    http.tasks.create.mockRejectedValue(new BadRequestException('Pick a later date.'));
    await http.svc.handle('candidate.created', { candidateId: 'c1' }, AGENCY, NOW);
    expect(http.prisma.automationRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          results: [{ type: 'CREATE_TASK', ok: false, message: 'Pick a later date.' }],
        }),
      }),
    );
    const other = build([
      rule({ actions: [{ type: 'CREATE_TASK', userId: 'u1', text: 'x' }] }),
    ]);
    other.tasks.create.mockRejectedValue(new Error('db password is hunter2'));
    await other.svc.handle('candidate.created', { candidateId: 'c1' }, AGENCY, NOW);
    expect(other.prisma.automationRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          results: [
            { type: 'CREATE_TASK', ok: false, message: 'The action could not be done.' },
          ],
        }),
      }),
    );
  });

  it('ends PARTIAL when one of two actions works', async () => {
    const { svc, prisma } = build([
      rule({
        actions: [
          { type: 'NOTIFY', userId: 'u1', text: 'a' },
          { type: 'NOTIFY', userId: 'u2', text: 'b' },
        ],
      }),
    ]);
    prisma.user.findFirst
      .mockResolvedValueOnce({ id: 'u1' })
      .mockResolvedValueOnce(null);
    await svc.handle('candidate.created', { candidateId: 'c1' }, AGENCY, NOW);
    expect(prisma.automationRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'PARTIAL' }),
      }),
    );
  });

  it('never throws when a rule fails, and goes on to the next rule', async () => {
    const { svc, prisma } = build([rule({ id: 'bad' }), rule({ id: 'good' })]);
    prisma.$transaction.mockRejectedValueOnce(new Error('boom'));
    await expect(
      svc.handle('candidate.created', { candidateId: 'c1' }, AGENCY, NOW),
    ).resolves.toBeUndefined();
    expect(prisma.automationRun.update).toHaveBeenCalledOnce();
  });

  it('logs a non-Error failure without throwing', async () => {
    const { svc, prisma } = build();
    prisma.$transaction.mockRejectedValueOnce('weird');
    await expect(
      svc.handle('candidate.created', { candidateId: 'c1' }, AGENCY, NOW),
    ).resolves.toBeUndefined();
  });
});

describe('AutomationRunnerService loop guard and rate cap', () => {
  it('blocks a rule that starts itself again while it is running and writes one BLOCKED row', async () => {
    const { svc, prisma } = build();
    await running.run(new Set(['r1']), () =>
      svc.handle('candidate.created', { candidateId: 'c1' }, AGENCY, NOW),
    );
    expect(prisma.automationRun.create).toHaveBeenCalledWith({
      data: {
        ruleId: 'r1',
        event: 'candidate.created',
        subjectId: 'c1',
        status: 'BLOCKED',
        results: [
          {
            type: 'NOTIFY',
            ok: false,
            message: 'The rule started itself again while it was running.',
          },
        ],
      },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('lets a different rule run inside the first and remembers the chain', async () => {
    const { svc, prisma } = build([rule({ id: 'r2' })]);
    await running.run(new Set(['r1']), () =>
      svc.handle('candidate.created', { candidateId: 'c1' }, AGENCY, NOW),
    );
    expect(prisma.automationRun.update).toHaveBeenCalledOnce();
  });

  it('stops the 31st run in a minute and writes the BLOCKED row once', async () => {
    const { svc, prisma, tx } = build();
    tx.automationRun.findMany.mockResolvedValue(
      Array.from({ length: 30 }, () => ({ status: 'SUCCEEDED' })),
    );
    await svc.handle('candidate.created', { candidateId: 'c1' }, AGENCY, NOW);
    expect(tx.automationRun.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        status: 'BLOCKED',
        results: [
          expect.objectContaining({
            ok: false,
            message: expect.stringContaining('ran 30 times in a minute'),
          }),
        ],
      }),
    });
    expect(prisma.automationRun.update).not.toHaveBeenCalled();
  });

  it('does not repeat the BLOCKED row while one is already in the last minute', async () => {
    const { svc, tx, prisma } = build();
    tx.automationRun.findMany.mockResolvedValue([
      { status: 'BLOCKED' },
      ...Array.from({ length: 29 }, () => ({ status: 'SUCCEEDED' })),
    ]);
    await svc.handle('candidate.created', { candidateId: 'c1' }, AGENCY, NOW);
    expect(tx.automationRun.create).not.toHaveBeenCalled();
    expect(prisma.automationRun.update).not.toHaveBeenCalled();
  });

  it('still runs at 29 runs in the minute', async () => {
    const { svc, tx, prisma } = build();
    tx.automationRun.findMany.mockResolvedValue(
      Array.from({ length: 29 }, () => ({ status: 'SUCCEEDED' })),
    );
    await svc.handle('candidate.created', { candidateId: 'c1' }, AGENCY, NOW);
    expect(prisma.automationRun.update).toHaveBeenCalledOnce();
  });
});

describe('AutomationApprovalsService', () => {
  const owner = { id: 'owner1', name: 'Boss', role: 'BOSS' as const, agencyId: AGENCY };
  const tl = { id: 'tl1', name: 'Deepa', role: 'TL' as const, agencyId: AGENCY };
  const row = (over: Record<string, unknown> = {}) => ({
    id: 'a1',
    title: 'Approve offer',
    approverId: 'tl1',
    status: 'PENDING',
    note: null,
    decidedAt: null as Date | null,
    createdAt: new Date('2026-11-01T00:00:00Z'),
    rule: { name: 'Offer rule', createdById: 'owner1' },
    approver: { name: 'Deepa' },
    ...over,
  });

  function setup() {
    const tx = {
      automationApproval: {
        findFirst: vi.fn().mockResolvedValue({ id: 'a1' }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: vi.fn().mockResolvedValue(row({ status: 'APPROVED', decidedAt: new Date('2026-11-02T00:00:00Z') })),
      },
      user: { findMany: vi.fn().mockResolvedValue([{ id: 'owner1', mutedNotificationKinds: [] }]) },
      notification: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
    };
    const prisma = {
      automationApproval: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
      $transaction: vi.fn((arg: unknown) =>
        typeof arg === 'function'
          ? (arg as (t: typeof tx) => unknown)(tx)
          : Promise.all(arg as Promise<unknown>[]),
      ),
    };
    return { svc: new AutomationApprovalsService(prisma as unknown as PrismaService), tx, prisma };
  }

  it("shows the Owner every approval of their agency's rules and anyone else only their own", async () => {
    const { svc, prisma } = setup();
    await svc.list(owner, { page: 1, pageSize: 20, status: 'PENDING' });
    expect(prisma.automationApproval.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { rule: { createdBy: inAgency(owner) }, status: 'PENDING' },
      }),
    );
    await svc.list(tl, { page: 1, pageSize: 20 });
    expect(prisma.automationApproval.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { approverId: 'tl1' } }),
    );
  });

  it('maps rows to the response with ISO times', async () => {
    const { svc, prisma } = setup();
    prisma.automationApproval.findMany.mockResolvedValue([
      row(),
      row({ id: 'a2', status: 'REJECTED', note: 'No', decidedAt: new Date('2026-11-03T00:00:00Z') }),
    ]);
    prisma.automationApproval.count.mockResolvedValue(2);
    const page = await svc.list(owner, { page: 1, pageSize: 20 });
    expect(page.items[0]).toMatchObject({
      ruleName: 'Offer rule',
      approverName: 'Deepa',
      decidedAt: null,
      createdAt: '2026-11-01T00:00:00.000Z',
    });
    expect(page.items[1]).toMatchObject({ status: 'REJECTED', note: 'No', decidedAt: '2026-11-03T00:00:00.000Z' });
  });

  it('answers 404 for an approval addressed to someone else', async () => {
    const { svc, tx } = setup();
    tx.automationApproval.findFirst.mockResolvedValue(null);
    await expect(svc.decide(owner, 'a1', { approve: true })).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.automationApproval.findFirst).toHaveBeenCalledWith({
      where: { id: 'a1', approverId: 'owner1' },
      select: { id: true },
    });
  });

  it('answers 409 when someone already decided it', async () => {
    const { svc, tx } = setup();
    tx.automationApproval.updateMany.mockResolvedValue({ count: 0 });
    await expect(svc.decide(tl, 'a1', { approve: true })).rejects.toBeInstanceOf(ConflictException);
  });

  it('approves a pending approval, stores the note and tells the rule maker', async () => {
    const { svc, tx } = setup();
    const out = await svc.decide(tl, 'a1', { approve: true, note: 'Fine' });
    expect(tx.automationApproval.updateMany).toHaveBeenCalledWith({
      where: { id: 'a1', approverId: 'tl1', status: 'PENDING' },
      data: { status: 'APPROVED', note: 'Fine', decidedAt: expect.any(Date) },
    });
    expect(tx.notification.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [
          {
            userId: 'owner1',
            kind: 'AUTOMATION_APPROVAL_DECIDED',
            message: 'Deepa approved: Approve offer',
          },
        ],
      }),
    );
    expect(out.status).toBe('APPROVED');
  });

  it('rejects with a null note and words the notice as rejected', async () => {
    const { svc, tx } = setup();
    await svc.decide(tl, 'a1', { approve: false });
    expect(tx.automationApproval.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'REJECTED', note: null }),
      }),
    );
    expect(tx.notification.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [expect.objectContaining({ message: 'Deepa rejected: Approve offer' })],
      }),
    );
  });

  it('tells nobody when the rule maker decides their own approval', async () => {
    const { svc, tx } = setup();
    tx.automationApproval.findUniqueOrThrow.mockResolvedValue(
      row({ approverId: 'owner1', status: 'APPROVED', decidedAt: new Date() }),
    );
    await svc.decide(owner, 'a1', { approve: true });
    expect(tx.notification.createMany).not.toHaveBeenCalled();
  });
});
