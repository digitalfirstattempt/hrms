import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import {
  actionProblem,
  conditionProblem,
  contextOf,
  parseActions,
  parseConditions,
  withContext,
} from './../src/automation/automation-rule.js';
import { parseResults } from './../src/automation/automation-run-response.js';
import {
  AutomationRunnerService,
  statusOf,
} from './../src/automation/automation-runner.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

describe('Automation: pure rules (e2e suite)', () => {
  it('reads stored conditions and actions and drops malformed entries', () => {
    expect(parseConditions(null)).toEqual([]);
    expect(parseConditions('x')).toEqual([]);
    expect(
      parseConditions([
        null,
        [],
        { field: 'stage', op: 'IN', values: ['DROPPED'] },
        { field: 'nope', op: 'IN', values: [] },
        { field: 'stage', op: 'XX', values: [] },
        { field: 'stage', op: 'IN', values: 'DROPPED' },
        { field: 'stage', op: 'IN', values: [1] },
      ]),
    ).toEqual([{ field: 'stage', op: 'IN', values: ['DROPPED'] }]);
    expect(parseActions(undefined)).toEqual([]);
    expect(
      parseActions([
        5,
        { type: 'NOTIFY', userId: 'u', text: 't' },
        { type: 'CREATE_TASK', userId: 'u', text: 't', dueInDays: 3 },
        { type: 'BAD', userId: 'u', text: 't' },
        { type: 'NOTIFY', userId: 1, text: 't' },
        { type: 'NOTIFY', userId: 'u', text: 1 },
      ]),
    ).toEqual([
      { type: 'NOTIFY', userId: 'u', text: 't', dueInDays: null },
      { type: 'CREATE_TASK', userId: 'u', text: 't', dueInDays: 3 },
    ]);
    expect(parseResults('x')).toEqual([]);
    expect(
      parseResults([
        1,
        null,
        { type: 'NOTIFY', ok: true, message: 'Sent.' },
        { type: 'NOTIFY', ok: 'yes', message: 'x' },
        { type: 'NOTIFY', ok: true, message: 1 },
        { type: 'GONE', ok: true, message: 'x' },
      ]),
    ).toEqual([{ type: 'NOTIFY', ok: true, message: 'Sent.' }]);
  });

  it('explains why conditions and actions do not suit the event', () => {
    const stage = (values: string[]) => ({
      field: 'stage' as const,
      op: 'IN' as const,
      values,
    });
    expect(
      conditionProblem('submission.stage_changed', [stage(['DROPPED'])]),
    ).toBeNull();
    expect(conditionProblem('candidate.created', [stage(['DROPPED'])])).toBe(
      'This event cannot be filtered. Remove the conditions.',
    );
    expect(
      conditionProblem('submission.stage_changed', [
        stage(['DROPPED']),
        stage(['JOINED']),
      ]),
    ).toBe('Use new stage once.');
    expect(
      conditionProblem('submission.stage_changed', [stage(['NOWHERE'])]),
    ).toBe('Choose values from the list.');
    expect(
      actionProblem([{ type: 'NOTIFY', userId: 'u', text: 't', dueInDays: 2 }]),
    ).toBe('Only a task has a due date.');
    expect(
      actionProblem([
        { type: 'NOTIFY', userId: 'u', text: 't', dueInDays: null },
        { type: 'CREATE_TASK', userId: 'u', text: 't', dueInDays: 2 },
      ]),
    ).toBeNull();
  });

  it('adds the new stage to a message and keeps it within the limit', () => {
    expect(contextOf({ stage: 'DROPPED' })).toBe(' (new stage: Dropped)');
    expect(contextOf({ stage: 'NOWHERE' })).toBe('');
    expect(contextOf({})).toBe('');
    expect(withContext('Hello', ' (x)')).toBe('Hello (x)');
    const long = withContext('a'.repeat(1000), ' (x)');
    expect(long.endsWith('…')).toBe(true);
    expect(long.length).toBeLessThan(1000);
  });

  it('gives a run the right overall status', () => {
    const ok = { type: 'NOTIFY' as const, ok: true, message: '' };
    const bad = { ...ok, ok: false };
    expect(statusOf([ok, ok])).toBe('SUCCEEDED');
    expect(statusOf([bad, bad])).toBe('FAILED');
    expect(statusOf([ok, bad])).toBe('PARTIAL');
    expect(statusOf([])).toBe('FAILED');
  });
});

describe('Automation: branches (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let runner: AutomationRunnerService;
  let agencyId: string;
  let otherAgencyId: string;
  let boss: TestUser;
  let otherBoss: TestUser;
  let worker: TestUser;
  let approver: TestUser;
  const ruleIds: string[] = [];

  const send = async (
    user: TestUser,
    method: 'get' | 'post' | 'patch',
    path: string,
    body?: object,
  ) =>
    request(app.getHttpServer())
      [method](`/api/v1${path}`)
      .set('X-Requested-With', 'fetch')
      .set('Cookie', await sessionFor(user))
      .send(body);

  const notify = (text = 'Look') => ({
    type: 'NOTIFY',
    userId: worker.id,
    text,
  });
  const make = async (user: TestUser, body: object = {}) => {
    const res = await send(user, 'post', '/automation-rules', {
      name: 'Deepa rule',
      event: 'submission.stage_changed',
      conditions: [{ field: 'stage', op: 'IN', values: ['DROPPED'] }],
      actions: [notify()],
      ...body,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    ruleIds.push(res.body.id);
    return res.body as { id: string };
  };

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    runner = app.get(AutomationRunnerService);
    const own = await prisma.agency.create({
      data: { name: 'Deepa Automation Staffing' },
      select: { id: true },
    });
    const other = await prisma.agency.create({
      data: { name: 'Deepa Automation Elsewhere' },
      select: { id: true },
    });
    agencyId = own.id;
    otherAgencyId = other.id;
    boss = await createDeepa('BOSS', null, { agencyId });
    worker = await createDeepa('RECRUITER', null, { agencyId });
    approver = await createDeepa('MANAGER', boss.id, { agencyId });
    otherBoss = await createDeepa('BOSS', null, { agencyId: otherAgencyId });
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
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteAgencySubscriptions(prisma, [agencyId, otherAgencyId]);
    await prisma.agency.deleteMany({
      where: { id: { in: [agencyId, otherAgencyId] } },
    });
    await app.close();
  });

  it('edits one part of a rule at a time, keeps the rest, and logs each edit', async () => {
    const rule = await make(boss);
    const patch = (body: object, id = rule.id) =>
      send(boss, 'patch', `/automation-rules/${id}`, body);

    const renamed = await patch({ name: 'Deepa renamed' });
    expect(renamed.status).toBe(200);
    expect(renamed.body).toMatchObject({
      name: 'Deepa renamed',
      event: 'submission.stage_changed',
      conditions: [{ field: 'stage', op: 'IN', values: ['DROPPED'] }],
      createdByName: 'Deepa',
    });
    expect(renamed.body.actions[0]).toMatchObject({ userName: 'Deepa' });

    const actions = await patch({
      actions: [
        { type: 'CREATE_TASK', userId: worker.id, text: 'Call', dueInDays: 1 },
        { type: 'REQUEST_APPROVAL', userId: approver.id, text: 'Ok?' },
      ],
    });
    expect(actions.status).toBe(200);
    expect(actions.body.actions.map((a: { type: string }) => a.type)).toEqual([
      'CREATE_TASK',
      'REQUEST_APPROVAL',
    ]);
    expect(actions.body.name).toBe('Deepa renamed');

    const conditions = await patch({
      conditions: [
        { field: 'stage', op: 'NOT_IN', values: ['JOINED', 'JOINED'] },
      ],
    });
    expect(conditions.status).toBe(200);
    expect(conditions.body.conditions).toEqual([
      { field: 'stage', op: 'NOT_IN', values: ['JOINED'] },
    ]);

    const filtered = await patch({ event: 'candidate.created' });
    expect(filtered.status).toBe(400);
    expect(filtered.body.message).toBe(
      'This event cannot be filtered. Remove the conditions.',
    );
    const open = await patch({ event: 'invoice.issued', conditions: [] });
    expect(open.status).toBe(200);
    expect(open.body.event).toBe('invoice.issued');
    const dueOnNotice = await patch({
      actions: [{ type: 'NOTIFY', userId: worker.id, text: 'x', dueInDays: 3 }],
    });
    expect(dueOnNotice.status).toBe(400);
    expect(dueOnNotice.body.message).toBe('Only a task has a due date.');
    const stranger = await patch({
      actions: [{ type: 'NOTIFY', userId: otherBoss.id, text: 'x' }],
    });
    expect(stranger.status).toBe(400);

    const log = await prisma.automationRuleChange.findMany({
      where: { ruleId: rule.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(log.map((l) => l.kind)).toEqual([
      'CREATED',
      'UPDATED',
      'UPDATED',
      'UPDATED',
      'UPDATED',
    ]);
    expect(log.every((l) => l.changedById === boss.id)).toBe(true);
  });

  it('keeps rules inside their agency: another Owner gets 404 on every step', async () => {
    const rule = await make(boss);
    expect(
      (
        await send(otherBoss, 'patch', `/automation-rules/${rule.id}`, {
          name: 'X',
        })
      ).status,
    ).toBe(404);
    for (const verb of ['pause', 'resume', 'archive']) {
      const res = await send(
        otherBoss,
        'post',
        `/automation-rules/${rule.id}/${verb}`,
      );
      expect(res.status, verb).toBe(404);
    }
    expect(
      (await send(otherBoss, 'patch', `/automation-rules/${randomUUID()}`, {}))
        .status,
    ).toBe(404);
    const theirs = await send(otherBoss, 'get', '/automation-rules');
    expect(theirs.body.items.map((r: { id: string }) => r.id)).not.toContain(
      rule.id,
    );
    const stillThere = await prisma.automationRule.findUniqueOrThrow({
      where: { id: rule.id },
    });
    expect(stillThere).toMatchObject({ active: true, archivedAt: null });
  });

  it('pauses and resumes once each, archives once, and lists archived rules apart', async () => {
    const rule = await make(boss, { name: 'Deepa archive me' });
    const step = (verb: string) =>
      send(boss, 'post', `/automation-rules/${rule.id}/${verb}`);
    expect((await step('resume')).status).toBe(200);
    expect((await step('pause')).body.active).toBe(false);
    expect((await step('pause')).status).toBe(200);
    expect((await step('resume')).body.active).toBe(true);
    const kinds = (
      await prisma.automationRuleChange.findMany({ where: { ruleId: rule.id } })
    ).map((l) => l.kind);
    expect(kinds.filter((k) => k === 'PAUSED')).toHaveLength(1);
    expect(kinds.filter((k) => k === 'RESUMED')).toHaveLength(1);

    const archived = await step('archive');
    expect(archived.status).toBe(200);
    expect(archived.body.archivedAt).not.toBeNull();
    expect((await step('archive')).status).toBe(404);
    expect((await step('pause')).status).toBe(404);
    const live = await send(boss, 'get', '/automation-rules?pageSize=100');
    expect(live.body.items.map((r: { id: string }) => r.id)).not.toContain(
      rule.id,
    );
    const old = await send(
      boss,
      'get',
      '/automation-rules?archived=true&pageSize=100',
    );
    expect(old.body.items.map((r: { id: string }) => r.id)).toContain(rule.id);
    expect(
      (await send(boss, 'get', '/automation-rules?archived=maybe')).status,
    ).toBe(400);
  });

  it('names a person who is no longer in the database "Unknown person", and an old run event reads as a new candidate', async () => {
    const rule = await prisma.automationRule.create({
      data: {
        name: 'Deepa legacy',
        event: 'submission.stage_changed',
        conditions: [],
        actions: [{ type: 'NOTIFY', userId: randomUUID(), text: 'Gone' }],
        createdById: boss.id,
      },
    });
    ruleIds.push(rule.id);
    await prisma.automationRun.create({
      data: {
        ruleId: rule.id,
        event: 'removed.event',
        subjectId: randomUUID(),
        status: 'FAILED',
        results: [{ type: 'NOTIFY', ok: false, message: 'Gone.' }, 'junk'],
      },
    });
    const rules = await send(boss, 'get', '/automation-rules?pageSize=100');
    const row = rules.body.items.find((r: { id: string }) => r.id === rule.id);
    expect(row.actions[0].userName).toBe('Unknown person');
    const runs = await send(boss, 'get', `/automation-runs?ruleId=${rule.id}`);
    expect(runs.body.items[0]).toMatchObject({
      event: 'candidate.created',
      status: 'FAILED',
      results: [{ type: 'NOTIFY', ok: false, message: 'Gone.' }],
    });
    expect(
      (await send(boss, 'get', '/automation-runs?status=NOPE')).status,
    ).toBe(400);
    expect(
      (await send(boss, 'get', '/automation-runs?ruleId=nope')).status,
    ).toBe(400);
    const theirs = await send(
      otherBoss,
      'get',
      `/automation-runs?ruleId=${rule.id}`,
    );
    expect(theirs.body.total).toBe(0);
  });

  it('an Owner who made the rule decides their own approval without a notice, and the approver is told otherwise', async () => {
    const rule = await make(boss, {
      actions: [
        { type: 'REQUEST_APPROVAL', userId: boss.id, text: 'Self approval' },
        {
          type: 'REQUEST_APPROVAL',
          userId: approver.id,
          text: 'Other approval',
        },
      ],
    });
    await runner.handle(
      'submission.stage_changed',
      { submissionId: randomUUID(), stage: 'DROPPED' },
      agencyId,
    );
    const approvals = await prisma.automationApproval.findMany({
      where: { ruleId: rule.id },
      orderBy: { title: 'asc' },
    });
    expect(approvals.map((a) => a.title)).toEqual([
      'Other approval (new stage: Dropped)',
      'Self approval (new stage: Dropped)',
    ]);
    const self = approvals[1];
    const decided = await send(
      boss,
      'post',
      `/automation-approvals/${self.id}/decide`,
      {
        approve: true,
      },
    );
    expect(decided.status).toBe(200);
    expect(decided.body).toMatchObject({ status: 'APPROVED', note: null });
    expect(
      await prisma.notification.count({
        where: { userId: boss.id, kind: 'AUTOMATION_APPROVAL_DECIDED' },
      }),
    ).toBe(0);
    const other = await send(
      approver,
      'post',
      `/automation-approvals/${approvals[0].id}/decide`,
      {
        approve: true,
        note: 'Fine',
      },
    );
    expect(other.status).toBe(200);
    expect(
      await prisma.notification.findFirst({
        where: { userId: boss.id, kind: 'AUTOMATION_APPROVAL_DECIDED' },
      }),
    ).toMatchObject({ message: expect.stringContaining('approved') });
    expect(
      (
        await send(worker, 'post', `/automation-approvals/${self.id}/decide`, {
          approve: true,
        })
      ).status,
    ).toBe(404);
    expect(
      (await send(boss, 'get', '/automation-approvals?status=NOPE')).status,
    ).toBe(400);
  });
});
