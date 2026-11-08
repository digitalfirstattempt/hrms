import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import {
  AUTOMATION_RULES_MAX,
  AUTOMATION_RUNS_PER_MINUTE,
  ROLES,
} from '@fa/shared';
import request from 'supertest';
import {
  AutomationRunnerService,
  running,
} from './../src/automation/automation-runner.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

type Person = { id: string; email: string };

/** T-871 (D-318 to D-321): Owner-only rules, run after the event, with a run log, approvals and loop protection. */
describe('Workflow automation (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let runner: AutomationRunnerService;
  let owner: Person;
  let ownerCookie: string;
  let worker: Person;
  let workerCookie: string;
  const ruleIds: string[] = [];

  const send = (
    method: 'get' | 'post' | 'patch',
    path: string,
    cookie: string,
    body?: object,
  ) =>
    request(app.getHttpServer())
      [method](`/api/v1${path}`)
      .set('X-Requested-With', 'fetch')
      .set('Cookie', cookie)
      .send(body);

  /** A rule on a stage move to DROPPED, so only the events this file sends (with its own ids) matter to it. */
  const makeRule = async (
    actions: object[],
    extra: Record<string, unknown> = {},
  ) => {
    const res = await send('post', '/automation-rules', ownerCookie, {
      name: 'Deepa rule',
      event: 'submission.stage_changed',
      conditions: [{ field: 'stage', op: 'IN', values: ['DROPPED'] }],
      actions,
      ...extra,
    }).expect(201);
    ruleIds.push(res.body.id);
    return res.body as { id: string };
  };

  const notice = (text = 'Look at this') => ({
    type: 'NOTIFY',
    userId: worker.id,
    text,
  });

  const fire = (submissionId: string, stage = 'DROPPED') =>
    runner.handle(
      'submission.stage_changed',
      { submissionId, stage },
      BOOTSTRAP_AGENCY_ID,
    );

  const runsOf = (ruleId: string, subjectId?: string) =>
    prisma.automationRun.findMany({
      where: { ruleId, ...(subjectId ? { subjectId } : {}) },
      orderBy: { createdAt: 'asc' },
    });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    runner = app.get(AutomationRunnerService);
    const o = await createDeepa('BOSS');
    owner = o;
    ownerCookie = await sessionFor(o);
    worker = await createDeepa('RECRUITER');
    workerCookie = await sessionFor(worker);
  });

  afterAll(async () => {
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.task.deleteMany({
      where: {
        OR: [{ createdById: { in: userIds } }, { assigneeId: { in: userIds } }],
      },
    });
    await prisma.automationApproval.deleteMany({
      where: { ruleId: { in: ruleIds } },
    });
    await prisma.automationRun.deleteMany({
      where: { ruleId: { in: ruleIds } },
    });
    await prisma.automationRuleChange.deleteMany({
      where: { ruleId: { in: ruleIds } },
    });
    await prisma.automationRule.deleteMany({ where: { id: { in: ruleIds } } });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it.each(ROLES.filter((r) => r !== 'BOSS'))(
    'a %s gets 403 on the rules and the run log',
    async (role) => {
      const cookie = await sessionFor(await createDeepa(role));
      const id = '00000000-0000-4000-8000-000000000000';
      await send('get', '/automation-rules', cookie).expect(403);
      await send('post', '/automation-rules', cookie, {}).expect(403);
      await send('patch', `/automation-rules/${id}`, cookie, {}).expect(403);
      for (const verb of ['pause', 'resume', 'archive']) {
        await send('post', `/automation-rules/${id}/${verb}`, cookie).expect(
          403,
        );
      }
      await send('get', '/automation-runs', cookie).expect(403);
      // Approvals are addressed to a person, so every role may open its own list.
      await send('get', '/automation-approvals', cookie).expect(200);
    },
  );

  it('needs a session', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/automation-rules')
      .expect(401);
  });

  it('refuses a rule that does not make sense, with a sentence', async () => {
    const base = {
      name: 'Deepa rule',
      event: 'submission.stage_changed',
      conditions: [],
      actions: [notice()],
    };
    const bad = async (patch: object, field?: string) => {
      const res = await send('post', '/automation-rules', ownerCookie, {
        ...base,
        ...patch,
      }).expect(400);
      if (field) expect(res.body.fields).toHaveProperty(field);
      return res.body;
    };
    await bad({ name: '  ' }, 'name');
    await bad({ event: 'nope' }, 'event');
    await bad({ actions: [] }, 'actions');
    await bad({ actions: [notice(), notice(), notice(), notice()] }, 'actions');
    await bad({ actions: [{ type: 'NOTIFY', userId: 'x', text: 'a' }] });
    await bad({ extra: true });
    // An event with no fields cannot be filtered; a stage must be a real stage; a field is used once.
    expect(
      (
        await bad({
          event: 'candidate.created',
          conditions: [{ field: 'stage', op: 'IN', values: ['DROPPED'] }],
        })
      ).message,
    ).toContain('This event cannot be filtered. Remove the conditions.');
    await bad({ conditions: [{ field: 'stage', op: 'IN', values: ['NOPE'] }] });
    await bad({
      conditions: [
        { field: 'stage', op: 'IN', values: ['DROPPED'] },
        { field: 'stage', op: 'NOT_IN', values: ['JOINED'] },
      ],
    });
    // Only a task has a due date, and only active people can be named.
    await bad({ actions: [{ ...notice(), dueInDays: 3 }] });
    await bad(
      { actions: [{ ...notice(), dueInDays: 99 }] },
      'actions.0.dueInDays',
    );
    const gone = await createDeepa('RECRUITER', null, {
      archivedAt: new Date(),
    });
    expect(
      (await bad({ actions: [{ ...notice(), userId: gone.id }] })).message,
    ).toBe('Choose people who are still active.');
  });

  it('creates, edits, pauses, resumes and archives a rule, logging each step', async () => {
    const rule = await makeRule([notice()]);
    const listed = await send('get', '/automation-rules', ownerCookie).expect(
      200,
    );
    const mine = listed.body.items.find(
      (r: { id: string }) => r.id === rule.id,
    );
    expect(mine).toMatchObject({
      name: 'Deepa rule',
      active: true,
      lastRunAt: null,
      actions: [{ userName: 'Deepa', type: 'NOTIFY' }],
    });
    const edited = await send(
      'patch',
      `/automation-rules/${rule.id}`,
      ownerCookie,
      {
        name: 'Renamed',
        conditions: [],
      },
    ).expect(200);
    expect(edited.body).toMatchObject({ name: 'Renamed', conditions: [] });
    // A condition that no longer suits the changed event is refused.
    await send('patch', `/automation-rules/${rule.id}`, ownerCookie, {
      event: 'candidate.created',
      conditions: [{ field: 'stage', op: 'IN', values: ['DROPPED'] }],
    }).expect(400);
    const paused = await send(
      'post',
      `/automation-rules/${rule.id}/pause`,
      ownerCookie,
    ).expect(200);
    expect(paused.body.active).toBe(false);
    await send(
      'post',
      `/automation-rules/${rule.id}/pause`,
      ownerCookie,
    ).expect(200);
    await send(
      'post',
      `/automation-rules/${rule.id}/resume`,
      ownerCookie,
    ).expect(200);
    await send(
      'post',
      `/automation-rules/${rule.id}/archive`,
      ownerCookie,
    ).expect(200);
    await send(
      'post',
      `/automation-rules/${rule.id}/archive`,
      ownerCookie,
    ).expect(404);
    await send('patch', `/automation-rules/${rule.id}`, ownerCookie, {
      name: 'x',
    }).expect(404);
    await send(
      'post',
      `/automation-rules/${rule.id}/resume`,
      ownerCookie,
    ).expect(404);
    const changes = await prisma.automationRuleChange.findMany({
      where: { ruleId: rule.id },
      orderBy: { createdAt: 'asc' },
      select: { kind: true, changedById: true },
    });
    expect(changes.map((c) => c.kind)).toEqual([
      'CREATED',
      'UPDATED',
      'PAUSED',
      'RESUMED',
      'ARCHIVED',
    ]);
    expect(changes.every((c) => c.changedById === owner.id)).toBe(true);
    const archived = await send(
      'get',
      '/automation-rules?archived=true',
      ownerCookie,
    ).expect(200);
    expect(
      archived.body.items.some((r: { id: string }) => r.id === rule.id),
    ).toBe(true);
  });

  it('runs a matching rule: a notice, a task and an approval, and logs one run', async () => {
    const approver = await createDeepa('MANAGER');
    const rule = await makeRule([
      notice('Candidate dropped'),
      {
        type: 'CREATE_TASK',
        userId: worker.id,
        text: 'Call them',
        dueInDays: 2,
      },
      {
        type: 'REQUEST_APPROVAL',
        userId: approver.id,
        text: 'Refund the fee?',
      },
    ]);
    const subject = randomUUID();
    await fire(subject);

    const runs = await runsOf(rule.id, subject);
    expect(runs).toHaveLength(1);
    expect(runs[0].status).toBe('SUCCEEDED');
    expect(runs[0].results).toEqual([
      { type: 'NOTIFY', ok: true, message: 'Notice sent.' },
      { type: 'CREATE_TASK', ok: true, message: 'Task created.' },
      { type: 'REQUEST_APPROVAL', ok: true, message: 'Approval asked.' },
    ]);
    const notices = await prisma.notification.findMany({
      where: { userId: worker.id, kind: 'AUTOMATION_NOTICE' },
    });
    expect(notices.map((n) => n.message)).toContain(
      'Candidate dropped (new stage: Dropped)',
    );
    const task = await prisma.task.findFirstOrThrow({
      where: { assigneeId: worker.id, title: 'Call them (new stage: Dropped)' },
    });
    expect(task.createdById).toBe(owner.id);
    expect(task.dueDate).not.toBeNull();
    const asked = await prisma.notification.findFirst({
      where: { userId: approver.id, kind: 'AUTOMATION_APPROVAL_ASKED' },
    });
    expect(asked?.message).toContain('Refund the fee?');

    const log = await send(
      'get',
      `/automation-runs?ruleId=${rule.id}&status=SUCCEEDED`,
      ownerCookie,
    ).expect(200);
    expect(log.body.total).toBe(1);
    expect(log.body.items[0]).toMatchObject({
      ruleName: 'Deepa rule',
      subjectId: subject,
      status: 'SUCCEEDED',
    });
    await send(
      'get',
      `/automation-runs?ruleId=${rule.id}&status=FAILED`,
      ownerCookie,
    )
      .expect(200)
      .expect((res) => expect(res.body.total).toBe(0));
    const listed = await send('get', '/automation-rules', ownerCookie).expect(
      200,
    );
    expect(
      listed.body.items.find((r: { id: string }) => r.id === rule.id).lastRunAt,
    ).not.toBeNull();
  });

  it('does not run when the conditions fail, the rule is paused or the event is not usable', async () => {
    const rule = await makeRule([notice()]);
    const subject = randomUUID();
    await fire(subject, 'JOINED');
    await runner.handle(
      'submission.stage_changed',
      { submissionId: subject },
      BOOTSTRAP_AGENCY_ID,
    );
    await runner.handle(
      'candidate.created',
      { nothing: 1 },
      BOOTSTRAP_AGENCY_ID,
    );
    await runner.handle(
      'something.else',
      { submissionId: subject },
      BOOTSTRAP_AGENCY_ID,
    );
    expect(await runsOf(rule.id)).toHaveLength(0);
    await send(
      'post',
      `/automation-rules/${rule.id}/pause`,
      ownerCookie,
    ).expect(200);
    await fire(subject);
    expect(await runsOf(rule.id)).toHaveLength(0);
  });

  it('runs from the event the controllers emit, after the action committed', async () => {
    const res = await send('post', '/automation-rules', ownerCookie, {
      name: 'New candidate',
      event: 'candidate.created',
      conditions: [],
      actions: [notice('A candidate arrived')],
    }).expect(201);
    ruleIds.push(res.body.id);
    const phone = `9${Math.floor(Math.random() * 1e9)
      .toString()
      .padStart(9, '0')}`;
    const made = await send('post', '/candidates', ownerCookie, {
      name: 'Deepa',
      phone,
    }).expect(201);
    const runs = await runsOf(res.body.id, made.body.id);
    expect(runs).toHaveLength(1);
    expect(runs[0].status).toBe('SUCCEEDED');
    // The run carries the id the event carried and nothing about the person.
    expect(JSON.stringify(runs[0])).not.toContain(phone);
  });

  it('runs on a joining scheduled and an invoice issued, and refuses conditions on them', async () => {
    for (const [event, key] of [
      ['joining.scheduled', 'joiningId'],
      ['invoice.issued', 'invoiceId'],
    ] as const) {
      const res = await send('post', '/automation-rules', ownerCookie, {
        name: `Deepa ${event}`,
        event,
        conditions: [],
        actions: [notice('New event')],
      }).expect(201);
      ruleIds.push(res.body.id);
      await send('post', '/automation-rules', ownerCookie, {
        name: 'Deepa filtered',
        event,
        conditions: [{ field: 'stage', op: 'IN', values: ['SELECTED'] }],
        actions: [notice('New event')],
      }).expect(400);
      const subject = randomUUID();
      await runner.handle(
        event,
        { [key]: subject, clientId: randomUUID() },
        BOOTSTRAP_AGENCY_ID,
      );
      const runs = await runsOf(res.body.id, subject);
      expect(runs).toHaveLength(1);
      expect(runs[0].status).toBe('SUCCEEDED');
      // An event with no usable id is ignored.
      await runner.handle(event, { other: subject }, BOOTSTRAP_AGENCY_ID);
      expect(await runsOf(res.body.id)).toHaveLength(1);
    }
  });

  it('reports a failed action and keeps going', async () => {
    const away = await createDeepa('RECRUITER');
    const rule = await makeRule([
      { type: 'CREATE_TASK', userId: away.id, text: 'Do it' },
      notice(),
    ]);
    // The person leaves after the rule was made.
    await prisma.user.update({
      where: { id: away.id },
      data: { archivedAt: new Date() },
    });
    const subject = randomUUID();
    await fire(subject);
    const [run] = await runsOf(rule.id, subject);
    expect(run.status).toBe('PARTIAL');
    expect(run.results).toEqual([
      {
        type: 'CREATE_TASK',
        ok: false,
        message: 'That person is no longer active.',
      },
      { type: 'NOTIFY', ok: true, message: 'Notice sent.' },
    ]);
  });

  it("fails every action when the rule's maker is no longer the Owner", async () => {
    const boss = await createDeepa('BOSS');
    const bossCookie = await sessionFor(boss);
    const res = await send('post', '/automation-rules', bossCookie, {
      name: 'Short lived',
      event: 'submission.stage_changed',
      conditions: [{ field: 'stage', op: 'IN', values: ['DROPPED'] }],
      actions: [notice()],
    }).expect(201);
    ruleIds.push(res.body.id);
    await prisma.user.update({
      where: { id: boss.id },
      data: { role: 'MANAGER' },
    });
    const subject = randomUUID();
    await fire(subject);
    const [run] = await runsOf(res.body.id, subject);
    expect(run.status).toBe('FAILED');
    expect(run.results).toEqual([
      {
        type: 'NOTIFY',
        ok: false,
        message: 'The person who made the rule can no longer run rules.',
      },
    ]);
  });

  it('turns a refused task into a failed action, not an error', async () => {
    // A Recruiter cannot be given a task by a rule whose maker is a Manager now; the rule is just made by an Owner, so assign
    // to a Recruiter outside the Owner's reach is impossible: use a person the task rules refuse instead.
    const accounts = await createDeepa('ACCOUNTS');
    const rule = await makeRule([
      { type: 'CREATE_TASK', userId: accounts.id, text: 'Check books' },
    ]);
    const subject = randomUUID();
    await fire(subject);
    const [run] = await runsOf(rule.id, subject);
    // Accounts has no Tasks module, so the task service refuses; the run says why.
    expect(run.status).toBe('FAILED');
    expect(JSON.stringify(run.results)).toContain('"ok":false');
  });

  describe('approvals', () => {
    let approver: Person;
    let approverCookie: string;
    let approvalId: string;

    beforeAll(async () => {
      const m = await createDeepa('MANAGER');
      approver = m;
      approverCookie = await sessionFor(m);
      const rule = await makeRule([
        { type: 'REQUEST_APPROVAL', userId: approver.id, text: 'Approve this' },
      ]);
      await fire(randomUUID());
      const row = await prisma.automationApproval.findFirstOrThrow({
        where: { ruleId: rule.id },
      });
      approvalId = row.id;
    });

    it('lists an approval to its approver and to the Owner only', async () => {
      const mine = await send(
        'get',
        '/automation-approvals?status=PENDING',
        approverCookie,
      ).expect(200);
      expect(mine.body.items.map((a: { id: string }) => a.id)).toEqual([
        approvalId,
      ]);
      expect(mine.body.items[0]).toMatchObject({
        title: 'Approve this (new stage: Dropped)',
        approverName: 'Deepa',
        status: 'PENDING',
      });
      const others = await send(
        'get',
        '/automation-approvals',
        workerCookie,
      ).expect(200);
      expect(others.body.total).toBe(0);
      const all = await send(
        'get',
        '/automation-approvals',
        ownerCookie,
      ).expect(200);
      expect(
        all.body.items.some((a: { id: string }) => a.id === approvalId),
      ).toBe(true);
    });

    it("is decided by the approver alone, once, and tells the rule's maker", async () => {
      // Someone else, even the Owner who made the rule, gets 404: it is not theirs to decide.
      await send(
        'post',
        `/automation-approvals/${approvalId}/decide`,
        workerCookie,
        {
          approve: true,
        },
      ).expect(404);
      await send(
        'post',
        `/automation-approvals/${approvalId}/decide`,
        ownerCookie,
        {
          approve: true,
        },
      ).expect(404);
      await send(
        'post',
        `/automation-approvals/${approvalId}/decide`,
        approverCookie,
        {},
      ).expect(400);
      const decided = await send(
        'post',
        `/automation-approvals/${approvalId}/decide`,
        approverCookie,
        { approve: false, note: '  Not this time ' },
      ).expect(200);
      expect(decided.body).toMatchObject({
        status: 'REJECTED',
        note: 'Not this time',
      });
      expect(decided.body.decidedAt).not.toBeNull();
      await send(
        'post',
        `/automation-approvals/${approvalId}/decide`,
        approverCookie,
        {
          approve: true,
        },
      ).expect(409);
      const told = await prisma.notification.findFirst({
        where: { userId: owner.id, kind: 'AUTOMATION_APPROVAL_DECIDED' },
      });
      expect(told?.message).toContain('rejected');
    });
  });

  describe('loop protection', () => {
    it('stops a rule that fires inside its own run', async () => {
      const rule = await makeRule([notice()]);
      const subject = randomUUID();
      await running.run(new Set([rule.id]), () => fire(subject));
      const [run] = await runsOf(rule.id, subject);
      expect(run.status).toBe('BLOCKED');
      const inLog = await send(
        'get',
        `/automation-runs?ruleId=${rule.id}&status=BLOCKED`,
        ownerCookie,
      ).expect(200);
      expect(inLog.body.total).toBe(1);
    });

    it('stops a rule that runs more than the limit in a minute, and says so once', async () => {
      const rule = await makeRule([notice('Burst')]);
      for (let i = 0; i < AUTOMATION_RUNS_PER_MINUTE + 5; i++) {
        await fire(randomUUID());
      }
      const runs = await runsOf(rule.id);
      expect(runs.filter((r) => r.status === 'SUCCEEDED')).toHaveLength(
        AUTOMATION_RUNS_PER_MINUTE,
      );
      expect(runs.filter((r) => r.status === 'BLOCKED')).toHaveLength(1);
    }, 60_000);

    it('never runs more than the limit when events arrive in parallel', async () => {
      const rule = await makeRule([notice('Parallel')]);
      await Promise.all(
        Array.from({ length: AUTOMATION_RUNS_PER_MINUTE + 15 }, () =>
          fire(randomUUID()),
        ),
      );
      const runs = await runsOf(rule.id);
      expect(runs.filter((r) => r.status === 'SUCCEEDED')).toHaveLength(
        AUTOMATION_RUNS_PER_MINUTE,
      );
      expect(runs.filter((r) => r.status === 'BLOCKED')).toHaveLength(1);
    }, 60_000);
  });

  describe('rule limit', () => {
    it('never lets parallel creates pass the cap', async () => {
      const live = () =>
        prisma.automationRule.count({ where: { archivedAt: null } });
      const before = await live();
      const room = Math.max(AUTOMATION_RULES_MAX - before, 0);
      const created: string[] = [];
      try {
        const results = await Promise.all(
          Array.from({ length: room + 6 }, (_, i) =>
            send('post', '/automation-rules', ownerCookie, {
              name: `Deepa cap ${i}`,
              event: 'submission.stage_changed',
              conditions: [{ field: 'stage', op: 'IN', values: ['DROPPED'] }],
              actions: [notice()],
            }),
          ),
        );
        for (const r of results) {
          if (r.status === 201) {
            created.push(r.body.id);
            ruleIds.push(r.body.id);
          }
        }
        expect(results.filter((r) => r.status === 201)).toHaveLength(room);
        expect(results.filter((r) => r.status === 422)).toHaveLength(6);
        expect(await live()).toBe(AUTOMATION_RULES_MAX);
      } finally {
        // Keep the shared database's live rules low again for the other files.
        await prisma.automationRule.updateMany({
          where: { id: { in: created } },
          data: { archivedAt: new Date() },
        });
      }
    }, 60_000);
  });
});
