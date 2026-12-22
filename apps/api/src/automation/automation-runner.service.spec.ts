import { BadRequestException } from '@nestjs/common';
import { AUTOMATION_RULES_MAX, AUTOMATION_RUNS_PER_MINUTE } from '@fa/shared';
import { createNotifications } from '../common/create-notifications.js';
import {
  AutomationRunnerService,
  running,
  statusOf,
  subjectOf,
  type AutomationRunResult,
} from './automation-runner.service.js';

vi.mock('../common/create-notifications.js', () => ({
  createNotifications: vi.fn(),
}));

const AGENCY = '00000000-0000-4000-8000-000000000001';
const now = new Date('2026-12-06T10:00:00Z');

const creator = (over: object = {}) => ({
  id: 'owner-1',
  name: 'Deepa Owner',
  role: 'BOSS',
  agencyId: AGENCY,
  archivedAt: null,
  ...over,
});
const action = (over: object = {}) => ({
  type: 'NOTIFY',
  userId: 'person-1',
  text: 'Candidate moved',
  dueInDays: null,
  ...over,
});
const rule = (over: Record<string, unknown> = {}) => ({
  id: 'rule-1',
  name: 'Deepa rule',
  conditions: [],
  actions: [action()],
  createdBy: creator(),
  ...over,
});

function setup() {
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    automationRun: {
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn().mockResolvedValue({ id: 'run-1' }),
    },
    automationApproval: { create: vi.fn().mockResolvedValue({}) },
  };
  const prisma = {
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    pipelineStageRule: { findMany: vi.fn().mockResolvedValue([]) },
    automationRule: { findMany: vi.fn().mockResolvedValue([rule()]) },
    automationRun: {
      create: vi.fn().mockResolvedValue({}),
      update: vi.fn().mockResolvedValue({}),
    },
    user: { findFirst: vi.fn().mockResolvedValue({ id: 'person-1' }) },
  };
  const tasks = { create: vi.fn().mockResolvedValue({}) };
  const webhooks = { listen: vi.fn() };
  const service = new AutomationRunnerService(
    prisma as never,
    tasks as never,
    webhooks as never,
  );
  const logger = (
    service as unknown as { logger: { error: (message: string) => void } }
  ).logger;
  const logError = vi
    .spyOn(logger, 'error')
    .mockImplementation(() => undefined);
  return { service, prisma, tx, tasks, webhooks, logError };
}

const stageEvent = { submissionId: 'sub-1', stage: 'SELECTED' };

beforeEach(() => {
  vi.mocked(createNotifications).mockReset().mockResolvedValue(1);
});

describe('subjectOf', () => {
  it.each([
    ['candidate.created', 'candidateId'],
    ['joining.scheduled', 'joiningId'],
    ['invoice.issued', 'invoiceId'],
  ] as const)('%s reads %s', (event, key) => {
    expect(subjectOf(event, { [key]: 'x-1', other: 'no' })).toEqual({
      id: 'x-1',
      facts: {},
    });
    expect(subjectOf(event, { other: 'x-1' })).toBeNull();
    expect(subjectOf(event, { [key]: 12 })).toBeNull();
  });

  it('a stage move needs a string submission id and a string stage', () => {
    expect(subjectOf('submission.stage_changed', stageEvent)).toEqual({
      id: 'sub-1',
      facts: { stage: 'SELECTED' },
    });
    expect(
      subjectOf('submission.stage_changed', { submissionId: 'sub-1' }),
    ).toBeNull();
    expect(
      subjectOf('submission.stage_changed', {
        submissionId: 'sub-1',
        stage: 4,
      }),
    ).toBeNull();
    expect(
      subjectOf('submission.stage_changed', { stage: 'SELECTED' }),
    ).toBeNull();
  });
});

describe('statusOf', () => {
  const r = (ok: boolean): AutomationRunResult => ({
    type: 'NOTIFY',
    ok,
    message: '',
  });
  it.each([
    [[r(true), r(true)], 'SUCCEEDED'],
    [[r(false), r(false)], 'FAILED'],
    [[r(true), r(false)], 'PARTIAL'],
    [[], 'FAILED'],
  ] as const)('maps %j to %s', (results, status) => {
    expect(statusOf(results)).toBe(status);
  });
});

describe('AutomationRunnerService.onModuleInit', () => {
  it('registers a listener that hands the event on to handle', async () => {
    const s = setup();
    s.service.onModuleInit();
    const listener = s.webhooks.listen.mock.calls[0][0] as (
      e: string,
      d: object,
      a: string,
    ) => Promise<void>;
    await listener('candidate.created', { candidateId: 'c1' }, AGENCY);
    expect(s.prisma.automationRule.findMany).toHaveBeenCalledTimes(1);
  });
});

describe('AutomationRunnerService.handle', () => {
  it('ignores an event that is not an automation event', async () => {
    const s = setup();
    await s.service.handle('foo.bar', { candidateId: 'c1' }, AGENCY, now);
    expect(s.prisma.automationRule.findMany).not.toHaveBeenCalled();
  });

  it('ignores an event with no usable subject id', async () => {
    const s = setup();
    await s.service.handle('candidate.created', {}, AGENCY, now);
    expect(s.prisma.automationRule.findMany).not.toHaveBeenCalled();
  });

  it('loads only live, active rules of the event and agency, oldest first, capped', async () => {
    const s = setup();
    await s.service.handle('submission.stage_changed', stageEvent, AGENCY, now);
    expect(s.prisma.automationRule.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          event: 'submission.stage_changed',
          active: true,
          archivedAt: null,
          createdBy: { agencyId: AGENCY },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: AUTOMATION_RULES_MAX,
      }),
    );
  });

  it('skips a rule whose conditions do not hold and runs the one that holds', async () => {
    const s = setup();
    s.prisma.automationRule.findMany.mockResolvedValue([
      rule({
        id: 'rule-no',
        conditions: [{ field: 'stage', op: 'IN', values: ['JOINED'] }],
      }),
      rule({
        id: 'rule-yes',
        conditions: [{ field: 'stage', op: 'IN', values: ['SELECTED'] }],
      }),
    ]);
    await s.service.handle('submission.stage_changed', stageEvent, AGENCY, now);
    expect(s.prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(s.tx.automationRun.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ ruleId: 'rule-yes' }),
      }),
    );
  });

  it('one rule throwing does not stop the next, and only the error name is logged', async () => {
    const s = setup();
    s.prisma.automationRule.findMany.mockResolvedValue([
      rule({ id: 'rule-a' }),
      rule({ id: 'rule-b' }),
    ]);
    s.prisma.$transaction.mockRejectedValueOnce(
      new TypeError('secret detail in message'),
    );
    await s.service.handle(
      'candidate.created',
      { candidateId: 'c1' },
      AGENCY,
      now,
    );
    expect(s.logError).toHaveBeenCalledTimes(1);
    expect(s.logError).toHaveBeenCalledWith('Rule run failed: TypeError');
    expect(s.prisma.automationRun.update).toHaveBeenCalledTimes(1);
    expect(s.prisma.automationRun.update.mock.calls[0][0].where.id).toBe(
      'run-1',
    );
  });

  it('logs "unknown error" for a thrown non-Error', async () => {
    const s = setup();
    s.prisma.$transaction.mockRejectedValueOnce('boom');
    await s.service.handle(
      'candidate.created',
      { candidateId: 'c1' },
      AGENCY,
      now,
    );
    expect(s.logError).toHaveBeenCalledWith('Rule run failed: unknown error');
  });

  it('a failed final status write is logged and does not throw, leaving the run FAILED', async () => {
    const s = setup();
    s.prisma.automationRun.update.mockRejectedValue(new Error('db'));
    await expect(
      s.service.handle('candidate.created', { candidateId: 'c1' }, AGENCY, now),
    ).resolves.toBeUndefined();
    expect(s.tx.automationRun.create.mock.calls[0][0].data).toMatchObject({
      status: 'FAILED',
      results: [],
    });
    expect(s.logError).toHaveBeenCalledWith('Rule run failed: Error');
  });
});

describe('AutomationRunnerService run rows', () => {
  const handle = (s: ReturnType<typeof setup>) =>
    s.service.handle('candidate.created', { candidateId: 'c1' }, AGENCY, now);

  it('writes the run row FAILED first, under a per-rule lock, then sets the outcome in order', async () => {
    const s = setup();
    s.prisma.automationRule.findMany.mockResolvedValue([
      rule({ actions: [action({ text: 'one' }), action({ text: 'two' })] }),
    ]);
    await handle(s);
    expect(String(s.tx.$executeRaw.mock.calls[0][0])).toContain(
      'pg_advisory_xact_lock',
    );
    expect(s.tx.automationRun.findMany).toHaveBeenCalledWith({
      where: {
        ruleId: 'rule-1',
        createdAt: { gte: new Date(now.getTime() - 60_000) },
      },
      orderBy: { createdAt: 'desc' },
      take: AUTOMATION_RUNS_PER_MINUTE,
      select: { status: true },
    });
    expect(s.tx.automationRun.create).toHaveBeenCalledWith({
      data: {
        ruleId: 'rule-1',
        event: 'candidate.created',
        subjectId: 'c1',
        status: 'FAILED',
        results: [],
      },
      select: { id: true },
    });
    expect(s.prisma.automationRun.update).toHaveBeenCalledWith({
      where: { id: 'run-1' },
      data: {
        status: 'SUCCEEDED',
        results: [
          { type: 'NOTIFY', ok: true, message: 'Notice sent.' },
          { type: 'NOTIFY', ok: true, message: 'Notice sent.' },
        ],
      },
    });
  });

  it('records PARTIAL when one action fails and one works', async () => {
    const s = setup();
    s.prisma.automationRule.findMany.mockResolvedValue([
      rule({ actions: [action(), action({ userId: 'gone' })] }),
    ]);
    s.prisma.user.findFirst
      .mockResolvedValueOnce({ id: 'person-1' })
      .mockResolvedValueOnce(null);
    await handle(s);
    const data = s.prisma.automationRun.update.mock.calls[0][0].data;
    expect(data.status).toBe('PARTIAL');
    expect(data.results[1]).toEqual({
      type: 'NOTIFY',
      ok: false,
      message: 'That person is no longer active.',
    });
  });

  it('stops a rule already in its own call chain with one BLOCKED row, no lock and no action', async () => {
    const s = setup();
    await running.run(new Set(['rule-1']), () => handle(s));
    expect(s.prisma.automationRun.create).toHaveBeenCalledWith({
      data: {
        ruleId: 'rule-1',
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
    expect(s.prisma.$transaction).not.toHaveBeenCalled();
    expect(s.prisma.user.findFirst).not.toHaveBeenCalled();
    expect(createNotifications).not.toHaveBeenCalled();
  });

  it('lets another rule run inside the chain of a different rule', async () => {
    const s = setup();
    await running.run(new Set(['rule-other']), () => handle(s));
    expect(s.prisma.automationRun.update).toHaveBeenCalledTimes(1);
  });

  it('at the per-minute cap writes one BLOCKED row when none is in the window, and no action', async () => {
    const s = setup();
    s.tx.automationRun.findMany.mockResolvedValue(
      Array.from({ length: AUTOMATION_RUNS_PER_MINUTE }, () => ({
        status: 'SUCCEEDED',
      })),
    );
    await handle(s);
    expect(s.tx.automationRun.create).toHaveBeenCalledTimes(1);
    expect(s.tx.automationRun.create.mock.calls[0][0].data.status).toBe(
      'BLOCKED',
    );
    expect(s.prisma.automationRun.update).not.toHaveBeenCalled();
    expect(createNotifications).not.toHaveBeenCalled();
  });

  it('at the cap writes no second BLOCKED row when one is already in the window', async () => {
    const s = setup();
    s.tx.automationRun.findMany.mockResolvedValue([
      { status: 'BLOCKED' },
      ...Array.from({ length: AUTOMATION_RUNS_PER_MINUTE - 1 }, () => ({
        status: 'SUCCEEDED',
      })),
    ]);
    await handle(s);
    expect(s.tx.automationRun.create).not.toHaveBeenCalled();
    expect(s.prisma.automationRun.update).not.toHaveBeenCalled();
  });

  it('one below the cap still runs', async () => {
    const s = setup();
    s.tx.automationRun.findMany.mockResolvedValue(
      Array.from({ length: AUTOMATION_RUNS_PER_MINUTE - 1 }, () => ({
        status: 'SUCCEEDED',
      })),
    );
    await handle(s);
    expect(s.prisma.automationRun.update).toHaveBeenCalledTimes(1);
  });
});

describe('AutomationRunnerService actions', () => {
  const handle = (s: ReturnType<typeof setup>, at: Date = now) =>
    s.service.handle('submission.stage_changed', stageEvent, AGENCY, at);
  const lastResults = (s: ReturnType<typeof setup>) =>
    s.prisma.automationRun.update.mock.calls.at(-1)?.[0].data;

  it.each([
    ['archived', creator({ archivedAt: new Date() })],
    ['no longer the Owner', creator({ role: 'MANAGER' })],
  ])(
    'refuses every action when the person who made the rule is %s',
    async (_, by) => {
      const s = setup();
      s.prisma.automationRule.findMany.mockResolvedValue([
        rule({ createdBy: by }),
      ]);
      await handle(s);
      expect(s.prisma.user.findFirst).not.toHaveBeenCalled();
      expect(createNotifications).not.toHaveBeenCalled();
      expect(lastResults(s)).toEqual({
        status: 'FAILED',
        results: [
          {
            type: 'NOTIFY',
            ok: false,
            message: 'The person who made the rule can no longer run rules.',
          },
        ],
      });
    },
  );

  it('refuses a person who is inactive, archived or outside the agency, looking them up in the creator agency', async () => {
    const s = setup();
    s.prisma.user.findFirst.mockResolvedValue(null);
    await handle(s);
    expect(s.prisma.user.findFirst).toHaveBeenCalledWith({
      where: { id: 'person-1', agencyId: AGENCY, archivedAt: null },
      select: { id: true },
    });
    expect(createNotifications).not.toHaveBeenCalled();
    expect(lastResults(s).results[0].message).toBe(
      'That person is no longer active.',
    );
  });

  it('NOTIFY sends a bell notice with the event context added to the text', async () => {
    const s = setup();
    await handle(s);
    expect(createNotifications).toHaveBeenCalledWith(s.prisma, [
      {
        userId: 'person-1',
        kind: 'AUTOMATION_NOTICE',
        message: 'Candidate moved (new stage: Selected)',
      },
    ]);
    expect(lastResults(s).results[0]).toEqual({
      type: 'NOTIFY',
      ok: true,
      message: 'Notice sent.',
    });
  });

  it('CREATE_TASK with no dueInDays has no due date and says who made it', async () => {
    const s = setup();
    s.prisma.automationRule.findMany.mockResolvedValue([
      rule({ actions: [action({ type: 'CREATE_TASK', text: 'Call them' })] }),
    ]);
    await handle(s);
    expect(s.tasks.create).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'owner-1', role: 'BOSS' }),
      {
        title: 'Call them (new stage: Selected)',
        notes: 'Made by the rule "Deepa rule".',
        assigneeId: 'person-1',
        dueDate: null,
      },
    );
    expect(lastResults(s).results[0].message).toBe('Task created.');
  });

  it('CREATE_TASK due date counts from the India day, not the UTC day', async () => {
    const s = setup();
    s.prisma.automationRule.findMany.mockResolvedValue([
      rule({ actions: [action({ type: 'CREATE_TASK', dueInDays: 3 })] }),
    ]);
    // 20:00 UTC on 5 Dec is already 6 Dec 01:30 in India.
    await handle(s, new Date('2026-12-05T20:00:00Z'));
    expect(s.tasks.create.mock.calls[0][1].dueDate).toBe('2026-12-09');
  });

  it('CREATE_TASK with dueInDays 0 is due today in India', async () => {
    const s = setup();
    s.prisma.automationRule.findMany.mockResolvedValue([
      rule({ actions: [action({ type: 'CREATE_TASK', dueInDays: 0 })] }),
    ]);
    await handle(s, new Date('2026-12-05T20:00:00Z'));
    expect(s.tasks.create.mock.calls[0][1].dueDate).toBe('2026-12-06');
  });

  it('CREATE_TASK keeps the message of an HttpException as the action result', async () => {
    const s = setup();
    s.prisma.automationRule.findMany.mockResolvedValue([
      rule({ actions: [action({ type: 'CREATE_TASK' })] }),
    ]);
    s.tasks.create.mockRejectedValue(
      new BadRequestException('Pick a valid date.'),
    );
    await handle(s);
    expect(lastResults(s)).toEqual({
      status: 'FAILED',
      results: [
        { type: 'CREATE_TASK', ok: false, message: 'Pick a valid date.' },
      ],
    });
    expect(s.logError).not.toHaveBeenCalled();
  });

  it('a non-HTTP failure is a generic sentence and the log has only the error name', async () => {
    const s = setup();
    s.prisma.automationRule.findMany.mockResolvedValue([
      rule({ actions: [action({ type: 'CREATE_TASK' })] }),
    ]);
    s.tasks.create.mockRejectedValue(new Error('password=hunter2'));
    await handle(s);
    expect(lastResults(s).results[0].message).toBe(
      'The action could not be done.',
    );
    expect(s.logError).toHaveBeenCalledWith('Rule action failed: Error');
  });

  it('REQUEST_APPROVAL writes the approval and the notice in one transaction', async () => {
    const s = setup();
    s.prisma.automationRule.findMany.mockResolvedValue([
      rule({
        actions: [action({ type: 'REQUEST_APPROVAL', text: 'Approve offer' })],
      }),
    ]);
    await handle(s);
    expect(s.tx.automationApproval.create).toHaveBeenCalledWith({
      data: {
        ruleId: 'rule-1',
        runId: 'run-1',
        subjectId: 'sub-1',
        title: 'Approve offer (new stage: Selected)',
        approverId: 'person-1',
      },
    });
    expect(createNotifications).toHaveBeenCalledWith(s.tx, [
      {
        userId: 'person-1',
        kind: 'AUTOMATION_APPROVAL_ASKED',
        message: 'Approval asked: Approve offer (new stage: Selected)',
      },
    ]);
    expect(lastResults(s).results[0].message).toBe('Approval asked.');
  });

  it('REQUEST_APPROVAL is ok false when the notice write fails inside the transaction', async () => {
    const s = setup();
    s.prisma.automationRule.findMany.mockResolvedValue([
      rule({ actions: [action({ type: 'REQUEST_APPROVAL' })] }),
    ]);
    vi.mocked(createNotifications).mockRejectedValue(
      new Error('notice failed'),
    );
    await handle(s);
    expect(lastResults(s).results[0]).toEqual({
      type: 'REQUEST_APPROVAL',
      ok: false,
      message: 'The action could not be done.',
    });
  });

  it('an event with no stage adds no context to the text', async () => {
    const s = setup();
    await s.service.handle(
      'candidate.created',
      { candidateId: 'c1' },
      AGENCY,
      now,
    );
    expect(vi.mocked(createNotifications).mock.calls[0][1][0].message).toBe(
      'Candidate moved',
    );
  });
});

describe('AutomationRunnerService person lookup (T-871)', () => {
  const handle = (s: ReturnType<typeof setup>) =>
    s.service.handle('submission.stage_changed', stageEvent, AGENCY, now);
  const lastResults = (s: ReturnType<typeof setup>) =>
    s.prisma.automationRun.update.mock.calls.at(-1)?.[0].data;

  it('a database error while looking up the person is that action’s result, and the run still gets its outcome', async () => {
    const s = setup();
    s.prisma.automationRule.findMany.mockResolvedValue([
      rule({ actions: [action(), action({ text: 'Second' })] }),
    ]);
    s.prisma.user.findFirst
      .mockRejectedValueOnce(new TypeError('connection string secret'))
      .mockResolvedValueOnce({ id: 'person-1' });
    await handle(s);
    expect(s.prisma.automationRun.update).toHaveBeenCalledTimes(1);
    expect(lastResults(s)).toEqual({
      status: 'PARTIAL',
      results: [
        {
          type: 'NOTIFY',
          ok: false,
          message: 'The action could not be done.',
        },
        { type: 'NOTIFY', ok: true, message: 'Notice sent.' },
      ],
    });
    expect(s.logError).toHaveBeenCalledTimes(1);
    expect(s.logError).toHaveBeenCalledWith('Rule action failed: TypeError');
    expect(createNotifications).toHaveBeenCalledTimes(1);
  });

  it('the only action failing on the lookup ends the run FAILED with its sentence', async () => {
    const s = setup();
    s.prisma.user.findFirst.mockRejectedValue(new Error('db down'));
    await handle(s);
    expect(lastResults(s)).toEqual({
      status: 'FAILED',
      results: [
        {
          type: 'NOTIFY',
          ok: false,
          message: 'The action could not be done.',
        },
      ],
    });
    expect(createNotifications).not.toHaveBeenCalled();
  });

  it('REQUEST_APPROVAL for an inactive person writes no approval and no notice', async () => {
    const s = setup();
    s.prisma.automationRule.findMany.mockResolvedValue([
      rule({ actions: [action({ type: 'REQUEST_APPROVAL' })] }),
    ]);
    s.prisma.user.findFirst.mockResolvedValue(null);
    await handle(s);
    expect(s.tx.automationApproval.create).not.toHaveBeenCalled();
    expect(createNotifications).not.toHaveBeenCalled();
    expect(lastResults(s)).toEqual({
      status: 'FAILED',
      results: [
        {
          type: 'REQUEST_APPROVAL',
          ok: false,
          message: 'That person is no longer active.',
        },
      ],
    });
  });

  it('CREATE_TASK for an inactive person creates no task', async () => {
    const s = setup();
    s.prisma.automationRule.findMany.mockResolvedValue([
      rule({ actions: [action({ type: 'CREATE_TASK', dueInDays: 2 })] }),
    ]);
    s.prisma.user.findFirst.mockResolvedValue(null);
    await handle(s);
    expect(s.tasks.create).not.toHaveBeenCalled();
    expect(lastResults(s).results[0]).toMatchObject({
      type: 'CREATE_TASK',
      ok: false,
    });
  });

  it('a candidate.created event with a numeric id reads no rule', async () => {
    const s = setup();
    await s.service.handle(
      'candidate.created',
      { candidateId: 7 },
      AGENCY,
      now,
    );
    expect(s.prisma.automationRule.findMany).not.toHaveBeenCalled();
  });
});
