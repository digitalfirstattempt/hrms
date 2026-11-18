import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { INestApplication } from '@nestjs/common';
import { RETENTION_CLASSES, RETENTION_DEFAULT_DAYS, ROLES } from '@fa/shared';
import request from 'supertest';
import { Prisma } from './../src/generated/prisma/client.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(Date.now() - days * DAY);

type Policy = {
  dataClass: string;
  days: number;
  defaultDays: number;
  minDays: number;
  expired: number;
};

/** T-869 (D-207, D-208): Owner-only retention policies and the purge that hard-deletes expired operational data. */
describe('Data retention (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const get = (path: string, cookie: string) =>
    request(app.getHttpServer()).get(`/api/v1${path}`).set('Cookie', cookie);
  const write = (
    method: 'put' | 'post',
    path: string,
    cookie: string,
    body?: object,
  ) =>
    request(app.getHttpServer())
      [method](`/api/v1${path}`)
      .set('X-Requested-With', 'fetch')
      .set('Cookie', cookie)
      .send(body);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    await prisma.retentionRun.deleteMany({
      where: { ranById: { in: userIds } },
    });
    await prisma.retentionPolicyChange.deleteMany({
      where: { changedById: { in: userIds } },
    });
    await prisma.retentionPolicy.deleteMany({
      where: { updatedById: { in: userIds } },
    });
    await prisma.automationApproval.deleteMany({
      where: { rule: { createdById: { in: userIds } } },
    });
    await prisma.automationRun.deleteMany({
      where: { rule: { createdById: { in: userIds } } },
    });
    await prisma.automationRule.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.webhookDelivery.deleteMany({
      where: { integration: { createdById: { in: userIds } } },
    });
    await prisma.integration.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.vendorOnboardingDraft.deleteMany({
      where: { ownerId: { in: userIds } },
    });
    await prisma.vendor.deleteMany({ where: { createdById: { in: userIds } } });
    const migrationRuns = await prisma.migrationRun.findMany({
      where: { createdById: { in: userIds } },
      select: { id: true },
    });
    const migrationLinks = await prisma.migrationRecord.findMany({
      where: { runId: { in: migrationRuns.map((r) => r.id) } },
      select: { recordId: true },
    });
    await prisma.migrationRecord.deleteMany({
      where: { runId: { in: migrationRuns.map((r) => r.id) } },
    });
    await prisma.migrationRun.deleteMany({
      where: { id: { in: migrationRuns.map((r) => r.id) } },
    });
    await prisma.clientChange.deleteMany({
      where: { clientId: { in: migrationLinks.map((l) => l.recordId) } },
    });
    await prisma.clientApprovalChange.deleteMany({
      where: { clientId: { in: migrationLinks.map((l) => l.recordId) } },
    });
    await prisma.client.deleteMany({
      where: { id: { in: migrationLinks.map((l) => l.recordId) } },
    });
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.loginRecord.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it.each(ROLES.filter((r) => r !== 'BOSS'))(
    'a %s gets 403 on every route',
    async (role) => {
      const cookie = await sessionFor(await createDeepa(role));
      await get('/retention/policies', cookie).expect(403);
      await get('/retention/runs', cookie).expect(403);
      await write('put', '/retention/policies/LOGIN_RECORDS', cookie, {
        days: 60,
      }).expect(403);
      await write('post', '/retention/purge', cookie).expect(403);
    },
  );

  it('lists every class at its default with what is expired, 401 without a session', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/retention/policies')
      .expect(401);
    const cookie = await sessionFor(await createDeepa('BOSS'));
    const policies = (await get('/retention/policies', cookie).expect(200))
      .body as Policy[];
    expect(policies.map((p) => p.dataClass)).toEqual([...RETENTION_CLASSES]);
    for (const p of policies) {
      // A policy the Owner set in the shared database may differ from the default, never fall outside the range.
      expect(p.days).toBeGreaterThanOrEqual(p.minDays);
      expect(p.expired).toBeGreaterThanOrEqual(0);
      expect(p.defaultDays).toBe(
        RETENTION_DEFAULT_DAYS[
          p.dataClass as keyof typeof RETENTION_DEFAULT_DAYS
        ],
      );
    }
  });

  it('sets a keep time, logs the change, and refuses days out of range or a class that is not retention data', async () => {
    const owner = await createDeepa('BOSS');
    const cookie = await sessionFor(owner);
    const put = (cls: string, days: unknown) =>
      write('put', `/retention/policies/${cls}`, cookie, { days });

    await put('LOGIN_RECORDS', 29).expect(400);
    await put('LOGIN_RECORDS', 3651).expect(400);
    await put('LOGIN_RECORDS', 45.5).expect(400);
    await put('LOGIN_RECORDS', '60').expect(400);
    await put('CANDIDATES', 60).expect(404);
    await write('put', '/retention/policies/LOGIN_RECORDS', cookie, {}).expect(
      400,
    );

    const original = (
      (await get('/retention/policies', cookie).expect(200)).body as Policy[]
    ).find((p) => p.dataClass === 'LOGIN_RECORDS')!.days;
    const target = original === 120 ? 121 : 120;
    const saved = (await put('LOGIN_RECORDS', target).expect(200))
      .body as Policy;
    expect(saved).toMatchObject({ dataClass: 'LOGIN_RECORDS', days: target });
    // The same value again writes nothing.
    await put('LOGIN_RECORDS', target).expect(200);
    const changes = await prisma.retentionPolicyChange.findMany({
      where: { changedById: owner.id },
    });
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      dataClass: 'LOGIN_RECORDS',
      fromDays: original,
      toDays: target,
    });
    // Back to where it was so the shared database keeps its keep time.
    await put('LOGIN_RECORDS', original).expect(200);
  });

  it('purge deletes only expired rows, never unread notices or live sessions, and records who did it', async () => {
    const owner = await createDeepa('BOSS');
    const person = await createDeepa('RECRUITER');
    const cookie = await sessionFor(owner);
    const base = { userId: person.id, ip: '::1', userAgent: 'Retention/1.0' };
    const oldRecord = await prisma.loginRecord.create({
      data: {
        ...base,
        email: person.email,
        result: 'SUCCESS',
        createdAt: ago(3700),
      },
    });
    const newRecord = await prisma.loginRecord.create({
      data: {
        ...base,
        email: person.email,
        result: 'SUCCESS',
        createdAt: ago(10),
      },
    });
    const endedOld = await prisma.userSession.create({
      data: {
        ...base,
        expiresAt: new Date(Date.now() + DAY),
        lastSeenAt: ago(3701),
        revokedAt: ago(3700),
      },
    });
    const endedRecently = await prisma.userSession.create({
      data: {
        ...base,
        expiresAt: new Date(Date.now() + DAY),
        lastSeenAt: new Date(),
        revokedAt: ago(2),
      },
    });
    const live = await prisma.userSession.create({
      data: {
        ...base,
        expiresAt: new Date(Date.now() + DAY),
        lastSeenAt: new Date(),
      },
    });
    const notice = {
      userId: person.id,
      kind: 'TASK_ASSIGNED' as const,
      message: 'Deepa has a task.',
    };
    const readOld = await prisma.notification.create({
      data: { ...notice, readAt: ago(3700), createdAt: ago(3800) },
    });
    const readNew = await prisma.notification.create({
      data: { ...notice, readAt: ago(5), createdAt: ago(300) },
    });
    const unreadOld = await prisma.notification.create({
      data: { ...notice, createdAt: ago(400) },
    });

    // The Owner sees these rows as expired before pressing the button.
    const before = (await get('/retention/policies', cookie).expect(200))
      .body as Policy[];
    expect(
      before.find((p) => p.dataClass === 'LOGIN_RECORDS')?.expired,
    ).toBeGreaterThanOrEqual(1);

    const out = (await write('post', '/retention/purge', cookie).expect(200))
      .body as { dataClass: string; deleted: number }[];
    expect(out.map((o) => o.dataClass)).toEqual([...RETENTION_CLASSES]);

    const exists = async (
      table: 'loginRecord' | 'userSession' | 'notification',
      id: string,
    ) =>
      (await (
        prisma[table] as unknown as {
          findUnique: (a: object) => Promise<unknown>;
        }
      ).findUnique({ where: { id } })) !== null;
    expect(await exists('loginRecord', oldRecord.id)).toBe(false);
    expect(await exists('loginRecord', newRecord.id)).toBe(true);
    expect(await exists('userSession', endedOld.id)).toBe(false);
    expect(await exists('userSession', endedRecently.id)).toBe(true);
    expect(await exists('userSession', live.id)).toBe(true);
    expect(await exists('notification', readOld.id)).toBe(false);
    expect(await exists('notification', readNew.id)).toBe(true);
    expect(await exists('notification', unreadOld.id)).toBe(true);

    // One run row per class under this Owner, even where nothing was deleted.
    const runs = await prisma.retentionRun.findMany({
      where: { ranById: owner.id },
    });
    expect(runs).toHaveLength(RETENTION_CLASSES.length);
    expect(runs.every((r) => r.trigger === 'MANUAL')).toBe(true);
    expect(
      runs.find((r) => r.dataClass === 'READ_NOTIFICATIONS')?.deleted,
    ).toBeGreaterThanOrEqual(1);

    const page = (
      await get('/retention/runs?page=1&pageSize=2', cookie).expect(200)
    ).body as {
      items: { ranByName: string | null; trigger: string }[];
      total: number;
      pageSize: number;
    };
    expect(page.items).toHaveLength(2);
    expect(page.total).toBeGreaterThanOrEqual(RETENTION_CLASSES.length);
    expect(page.items[0]).toMatchObject({ trigger: 'MANUAL' });
    await get('/retention/runs?pageSize=101', cookie).expect(400);
  });

  it('a shorter keep time deletes more, by the Owner’s days', async () => {
    const owner = await createDeepa('BOSS');
    const person = await createDeepa('RECRUITER');
    const cookie = await sessionFor(owner);
    const put = (days: number) =>
      write('put', '/retention/policies/LOGIN_RECORDS', cookie, { days });
    const original = (
      (await get('/retention/policies', cookie).expect(200)).body as Policy[]
    ).find((p) => p.dataClass === 'LOGIN_RECORDS')!.days;
    const record = await prisma.loginRecord.create({
      data: {
        userId: person.id,
        email: person.email,
        result: 'WRONG_PASSWORD',
        ip: '::1',
        userAgent: 'Retention/2.0',
        createdAt: ago(50),
      },
    });
    try {
      await put(60).expect(200);
      await write('post', '/retention/purge', cookie).expect(200);
      expect(
        await prisma.loginRecord.findUnique({ where: { id: record.id } }),
      ).not.toBeNull();
      await put(30).expect(200);
      await write('post', '/retention/purge', cookie).expect(200);
      expect(
        await prisma.loginRecord.findUnique({ where: { id: record.id } }),
      ).toBeNull();
    } finally {
      await put(original).expect(200);
    }
  });

  it('purges old automation runs with their decided approvals, keeps recent runs and runs with a pending approval (T-1001)', async () => {
    const owner = await createDeepa('BOSS');
    const cookie = await sessionFor(owner);
    const rule = await prisma.automationRule.create({
      data: {
        name: 'Deepa retention rule',
        event: 'submission.stage_changed',
        conditions: [],
        actions: [],
        active: false,
        createdById: owner.id,
      },
    });
    const run = (daysAgo: number) =>
      prisma.automationRun.create({
        data: {
          ruleId: rule.id,
          event: 'submission.stage_changed',
          subjectId: 'deepa',
          status: 'SUCCEEDED',
          results: [],
          createdAt: ago(daysAgo),
        },
      });
    const approval = (runId: string, status: 'PENDING' | 'APPROVED') =>
      prisma.automationApproval.create({
        data: {
          ruleId: rule.id,
          runId,
          subjectId: 'deepa',
          title: 'Deepa approval',
          approverId: owner.id,
          status,
          decidedAt: status === 'PENDING' ? null : ago(399),
          createdAt: ago(400),
        },
      });
    const oldPlain = await run(4000);
    const oldDecided = await run(4000);
    const decided = await approval(oldDecided.id, 'APPROVED');
    const oldPending = await run(4000);
    const pending = await approval(oldPending.id, 'PENDING');
    const recent = await run(2);

    const out = (await write('post', '/retention/purge', cookie).expect(200))
      .body as { dataClass: string; deleted: number }[];
    expect(
      out.find((o) => o.dataClass === 'AUTOMATION_RUNS')?.deleted,
    ).toBeGreaterThanOrEqual(2);

    const runExists = async (id: string) =>
      (await prisma.automationRun.findUnique({ where: { id } })) !== null;
    expect(await runExists(oldPlain.id)).toBe(false);
    expect(await runExists(oldDecided.id)).toBe(false);
    expect(
      await prisma.automationApproval.findUnique({ where: { id: decided.id } }),
    ).toBeNull();
    expect(await runExists(oldPending.id)).toBe(true);
    expect(
      await prisma.automationApproval.findUnique({ where: { id: pending.id } }),
    ).not.toBeNull();
    expect(await runExists(recent.id)).toBe(true);
    const row = await prisma.retentionRun.findFirst({
      where: { ranById: owner.id, dataClass: 'AUTOMATION_RUNS' },
    });
    expect(row?.deleted).toBeGreaterThanOrEqual(2);
  });

  it('keeps an old run whose approval was decided recently, by the decision age and not the run age (T-1001)', async () => {
    const owner = await createDeepa('BOSS');
    const cookie = await sessionFor(owner);
    const rule = await prisma.automationRule.create({
      data: {
        name: 'Deepa late decision rule',
        event: 'submission.stage_changed',
        conditions: [],
        actions: [],
        active: false,
        createdById: owner.id,
      },
    });
    const old = await prisma.automationRun.create({
      data: {
        ruleId: rule.id,
        event: 'submission.stage_changed',
        subjectId: 'deepa',
        status: 'SUCCEEDED',
        results: [],
        createdAt: ago(4000),
      },
    });
    const lateApproval = await prisma.automationApproval.create({
      data: {
        ruleId: rule.id,
        runId: old.id,
        subjectId: 'deepa',
        title: 'Deepa late approval',
        approverId: owner.id,
        status: 'APPROVED',
        decidedAt: ago(10),
        createdAt: ago(4000),
      },
    });
    await write('post', '/retention/purge', cookie).expect(200);
    expect(
      await prisma.automationRun.findUnique({ where: { id: old.id } }),
    ).not.toBeNull();
    expect(
      await prisma.automationApproval.findUnique({
        where: { id: lateApproval.id },
      }),
    ).not.toBeNull();
    // Once the decision is older than the keep time, the run and its approval go together.
    await prisma.automationApproval.update({
      where: { id: lateApproval.id },
      data: { decidedAt: ago(400) },
    });
    await write('post', '/retention/purge', cookie).expect(200);
    expect(
      await prisma.automationRun.findUnique({ where: { id: old.id } }),
    ).toBeNull();
    expect(
      await prisma.automationApproval.findUnique({
        where: { id: lateApproval.id },
      }),
    ).toBeNull();
  });

  it('purges delivered and failed webhook deliveries past the keep time, never waiting ones or recent ones (T-988)', async () => {
    const owner = await createDeepa('BOSS');
    const cookie = await sessionFor(owner);
    const integration = await prisma.integration.create({
      data: {
        name: 'Deepa retention hook',
        targetUrl: 'https://example.com/hook',
        events: ['candidate.created'],
        secretCipher: 'cipher',
        secretHint: 'whsec_...abcd',
        // Inactive, so the live runner (and `runDue` in the integrations spec) never sends the PENDING rows left here.
        active: false,
        createdById: owner.id,
      },
    });
    const delivery = (
      status: 'PENDING' | 'DELIVERED' | 'FAILED',
      daysAgo: number,
      attempts = 1,
    ) =>
      prisma.webhookDelivery.create({
        data: {
          integrationId: integration.id,
          event: 'candidate.created',
          payload: { candidateId: 'deepa' },
          status,
          attempts,
          nextAttemptAt: ago(daysAgo),
          createdAt: ago(daysAgo),
          updatedAt: ago(daysAgo),
        },
      });
    const oldDelivered = await delivery('DELIVERED', 400);
    const oldFailed = await delivery('FAILED', 400, 5);
    const oldPending = await delivery('PENDING', 400, 2);
    const recentDelivered = await delivery('DELIVERED', 3);
    const recentFailed = await delivery('FAILED', 3, 5);
    // Old by creation but finished yesterday, e.g. a failed row the Owner retried: the keep time counts from the finish.
    const lateFinish = await prisma.webhookDelivery.create({
      data: {
        integrationId: integration.id,
        event: 'candidate.created',
        payload: { candidateId: 'deepa' },
        status: 'DELIVERED',
        attempts: 2,
        nextAttemptAt: ago(400),
        createdAt: ago(400),
      },
    });

    const before = (await get('/retention/policies', cookie).expect(200))
      .body as Policy[];
    const policy = before.find((p) => p.dataClass === 'WEBHOOK_DELIVERIES');
    expect(policy).toMatchObject({
      days: RETENTION_DEFAULT_DAYS.WEBHOOK_DELIVERIES,
      minDays: 7,
    });
    expect(policy?.expired).toBeGreaterThanOrEqual(2);
    // The shortest keep time is a week, checked by the API.
    await write('put', '/retention/policies/WEBHOOK_DELIVERIES', cookie, {
      days: 6,
    }).expect(400);

    const out = (await write('post', '/retention/purge', cookie).expect(200))
      .body as { dataClass: string; deleted: number }[];
    expect(
      out.find((o) => o.dataClass === 'WEBHOOK_DELIVERIES')?.deleted,
    ).toBeGreaterThanOrEqual(2);

    const exists = async (id: string) =>
      (await prisma.webhookDelivery.findUnique({ where: { id } })) !== null;
    expect(await exists(oldDelivered.id)).toBe(false);
    expect(await exists(oldFailed.id)).toBe(false);
    expect(await exists(oldPending.id)).toBe(true);
    expect(await exists(recentDelivered.id)).toBe(true);
    expect(await exists(recentFailed.id)).toBe(true);
    expect(await exists(lateFinish.id)).toBe(true);
    const run = await prisma.retentionRun.findFirst({
      where: { ranById: owner.id, dataClass: 'WEBHOOK_DELIVERIES' },
    });
    expect(run).toMatchObject({
      trigger: 'MANUAL',
      days: RETENTION_DEFAULT_DAYS.WEBHOOK_DELIVERIES,
    });
    expect(run?.deleted).toBeGreaterThanOrEqual(2);

    // The delivery log and retry still work on what is left; a purged delivery is simply not found.
    await write(
      'post',
      `/integrations/${integration.id}/deliveries/${recentFailed.id}/retry`,
      cookie,
    ).expect(200);
    await write(
      'post',
      `/integrations/${integration.id}/deliveries/${oldFailed.id}/retry`,
      cookie,
    ).expect(404);
  });

  it('purges ended vendor drafts past the keep time, never open or recent ones, and a submitted draft keeps its vendor (T-1190)', async () => {
    const owner = await createDeepa('BOSS');
    const cookie = await sessionFor(owner);
    const newVendor = () =>
      prisma.vendor.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: 'Deepa retention vendor',
          city: 'Pune',
          contactName: 'Deepa',
          contactPhone: '9876543210',
          ownerId: owner.id,
          createdById: owner.id,
        },
      });
    const vendor = await newVendor();
    const recentVendor = await newVendor();
    const draft = (data: {
      submittedAt?: Date;
      vendorId?: string;
      discardedAt?: Date;
      expiresAt: Date;
    }) =>
      prisma.vendorOnboardingDraft.create({
        data: { ownerId: owner.id, data: {}, ...data },
      });
    const oldSubmitted = await draft({
      submittedAt: ago(400),
      vendorId: vendor.id,
      expiresAt: ago(380),
    });
    const oldDiscarded = await draft({
      discardedAt: ago(400),
      expiresAt: ago(380),
    });
    const oldExpired = await draft({ expiresAt: ago(400) });
    const recentSubmitted = await draft({
      submittedAt: ago(3),
      vendorId: recentVendor.id,
      expiresAt: ago(-10),
    });
    // Ended, but idle expiry is long past: a discard yesterday restarts nothing, the age runs from the discard.
    const lateDiscard = await draft({
      discardedAt: ago(2),
      expiresAt: ago(400),
    });
    const recentExpired = await draft({ expiresAt: ago(3) });
    // The cutoff itself: an hour inside the 90 day keep time stays, an hour past it goes (a discard and an expiry each).
    const hours = (h: number) => new Date(Date.now() - h * 3600 * 1000);
    const insideDiscard = await draft({
      discardedAt: hours(90 * 24 - 1),
      expiresAt: ago(400),
    });
    const pastDiscard = await draft({
      discardedAt: hours(90 * 24 + 1),
      expiresAt: ago(400),
    });
    const insideExpired = await draft({ expiresAt: hours(90 * 24 - 1) });
    const pastExpired = await draft({ expiresAt: hours(90 * 24 + 1) });
    // Open: old by creation, still inside its idle expiry. Never matched.
    const open = await draft({ expiresAt: ago(-5) });
    await prisma.vendorOnboardingDraft.update({
      where: { id: open.id },
      data: { createdAt: ago(400) },
    });

    const before = (await get('/retention/policies', cookie).expect(200))
      .body as Policy[];
    const policy = before.find(
      (p) => p.dataClass === 'VENDOR_ONBOARDING_DRAFTS',
    );
    expect(policy).toMatchObject({
      days: RETENTION_DEFAULT_DAYS.VENDOR_ONBOARDING_DRAFTS,
      minDays: 7,
    });
    expect(policy?.expired).toBeGreaterThanOrEqual(3);
    // Owner-only keep time, bounded at both ends.
    await write('put', '/retention/policies/VENDOR_ONBOARDING_DRAFTS', cookie, {
      days: 6,
    }).expect(400);
    await write('put', '/retention/policies/VENDOR_ONBOARDING_DRAFTS', cookie, {
      days: 3651,
    }).expect(400);
    const manager = await sessionFor(await createDeepa('MANAGER', owner.id));
    await write(
      'put',
      '/retention/policies/VENDOR_ONBOARDING_DRAFTS',
      manager,
      {
        days: 30,
      },
    ).expect(403);

    const out = (await write('post', '/retention/purge', cookie).expect(200))
      .body as { dataClass: string; deleted: number }[];
    expect(
      out.find((o) => o.dataClass === 'VENDOR_ONBOARDING_DRAFTS')?.deleted,
    ).toBeGreaterThanOrEqual(5);

    const exists = async (id: string) =>
      (await prisma.vendorOnboardingDraft.findUnique({ where: { id } })) !==
      null;
    expect(await exists(oldSubmitted.id)).toBe(false);
    expect(await exists(oldDiscarded.id)).toBe(false);
    expect(await exists(oldExpired.id)).toBe(false);
    expect(await exists(recentSubmitted.id)).toBe(true);
    expect(await exists(lateDiscard.id)).toBe(true);
    expect(await exists(recentExpired.id)).toBe(true);
    expect(await exists(open.id)).toBe(true);
    expect(await exists(insideDiscard.id)).toBe(true);
    expect(await exists(insideExpired.id)).toBe(true);
    expect(await exists(pastDiscard.id)).toBe(false);
    expect(await exists(pastExpired.id)).toBe(false);
    // The submitted draft's vendor is a business record: it stays.
    expect(
      await prisma.vendor.findUnique({ where: { id: vendor.id } }),
    ).not.toBeNull();
    const run = await prisma.retentionRun.findFirst({
      where: { ranById: owner.id, dataClass: 'VENDOR_ONBOARDING_DRAFTS' },
    });
    expect(run).toMatchObject({
      trigger: 'MANUAL',
      days: RETENTION_DEFAULT_DAYS.VENDOR_ONBOARDING_DRAFTS,
    });
    expect(run?.deleted).toBeGreaterThanOrEqual(5);

    // The vendor's onboarding views still work without the purged draft: no "Draft started" event, and the start
    // day falls back to the vendor's own creation time (D-520).
    const vendorRow = await prisma.vendor.findUniqueOrThrow({
      where: { id: vendor.id },
      select: { createdAt: true },
    });
    const detail = (
      await get(`/vendor-onboarding/${vendor.id}`, cookie).expect(200)
    ).body as { startedAt: string };
    expect(detail.startedAt).toBe(vendorRow.createdAt.toISOString());
    const timeline = (
      await get(`/vendor-onboarding/${vendor.id}/timeline`, cookie).expect(200)
    ).body as { items: { source: string }[] };
    expect(timeline.items.some((e) => e.source === 'DRAFT')).toBe(false);
    await get('/vendor-onboarding?q=Deepa%20retention%20vendor', cookie).expect(
      200,
    );
  });

  it('clears the stored row details of an old migration import, keeps its counts, report and undo (T-1060)', async () => {
    const owner = await createDeepa('BOSS');
    const cookie = await sessionFor(owner);
    const tag = Math.random().toString(36).slice(2, 8);
    const importFile = async (id: string, name: string) => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/data-migration/import')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .field('entity', 'CLIENT')
        .field('mapping', JSON.stringify({ externalId: 'Id', name: 'Company' }))
        .attach(
          'file',
          Buffer.from(`Id,Company\n${id},${name}\n${id}-bad,\n`),
          'clients.csv',
        )
        .expect(200);
      return (res.body as { runId: string }).runId;
    };
    const oldRun = await importFile(`R-${tag}-1`, `Deepa Old ${tag}`);
    const recentRun = await importFile(`R-${tag}-2`, `Deepa Recent ${tag}`);
    await prisma.migrationRun.update({
      where: { id: oldRun },
      data: { createdAt: ago(100) },
    });
    // A run that stopped before it saved any detail: nothing to clear, so it is never marked purged.
    const emptyRun = await prisma.migrationRun.create({
      data: {
        entity: 'CLIENT',
        fileName: 'stopped.csv',
        headers: ['Id'],
        sourceRows: 5,
        createdRows: 0,
        skippedRows: 0,
        failedRows: 0,
        outcomes: [],
        createdById: owner.id,
        createdAt: ago(100),
      },
    });
    // A run whose `outcomes` is not a list (a JSON null): the retention list and purge must still answer, never 500 (the match
    // is a type-safe comparison, not `jsonb_array_length`).
    const oddRun = await prisma.migrationRun.create({
      data: {
        entity: 'CLIENT',
        fileName: 'odd.csv',
        headers: ['Id'],
        sourceRows: 1,
        createdRows: 1,
        skippedRows: 0,
        failedRows: 0,
        outcomes: Prisma.JsonNull,
        createdById: owner.id,
        createdAt: ago(100),
      },
    });
    const runBefore = await prisma.migrationRun.findUniqueOrThrow({
      where: { id: oldRun },
    });
    expect((runBefore.outcomes as unknown as unknown[]).length).toBeGreaterThan(
      0,
    );

    const before = (await get('/retention/policies', cookie).expect(200))
      .body as Policy[];
    const policy = before.find((p) => p.dataClass === 'MIGRATION_OUTCOMES');
    expect(policy).toMatchObject({
      days: RETENTION_DEFAULT_DAYS.MIGRATION_OUTCOMES,
      minDays: 7,
    });
    expect(policy?.expired).toBeGreaterThanOrEqual(1);
    await write('put', '/retention/policies/MIGRATION_OUTCOMES', cookie, {
      days: 6,
    }).expect(400);

    const out = (await write('post', '/retention/purge', cookie).expect(200))
      .body as { dataClass: string; deleted: number }[];
    expect(
      out.find((o) => o.dataClass === 'MIGRATION_OUTCOMES')?.deleted,
    ).toBeGreaterThanOrEqual(1);

    const purged = await prisma.migrationRun.findUniqueOrThrow({
      where: { id: oldRun },
    });
    expect(purged.outcomes).toEqual([]);
    expect(purged.outcomesPurgedAt).not.toBeNull();
    expect({
      s: purged.sourceRows,
      c: purged.createdRows,
      k: purged.skippedRows,
      f: purged.failedRows,
      h: purged.headers,
    }).toEqual({
      s: runBefore.sourceRows,
      c: runBefore.createdRows,
      k: runBefore.skippedRows,
      f: runBefore.failedRows,
      h: runBefore.headers,
    });
    const kept = await prisma.migrationRun.findUniqueOrThrow({
      where: { id: recentRun },
    });
    expect(kept.outcomesPurgedAt).toBeNull();
    expect((kept.outcomes as unknown as unknown[]).length).toBeGreaterThan(0);
    const empty = await prisma.migrationRun.findUniqueOrThrow({
      where: { id: emptyRun.id },
    });
    expect(empty.outcomesPurgedAt).toBeNull();
    const odd = await prisma.migrationRun.findUniqueOrThrow({
      where: { id: oddRun.id },
    });
    expect(odd.outcomes).toEqual([]);
    expect(odd.outcomesPurgedAt).not.toBeNull();

    // The purge is recorded in the retention run.
    const record = await prisma.retentionRun.findFirst({
      where: { ranById: owner.id, dataClass: 'MIGRATION_OUTCOMES' },
    });
    expect(record).toMatchObject({
      trigger: 'MANUAL',
      days: RETENTION_DEFAULT_DAYS.MIGRATION_OUTCOMES,
    });
    expect(record?.deleted).toBeGreaterThanOrEqual(1);

    // The Audit Center says "cleared", not "deleted", for this class (D-560).
    const audit = (
      await get(
        `/audit-events?actorId=${owner.id}&area=SETTINGS&q=imports%20cleared`,
        cookie,
      ).expect(200)
    ).body as { items: { action: string; detail: string | null }[] };
    const cleared = audit.items.find((e) =>
      e.detail?.startsWith('Migration Outcomes:'),
    );
    expect(cleared?.action).toBe('Expired data cleared by the Owner');
    expect(cleared?.detail).toMatch(/imports cleared, older than 90 days$/);

    // A second purge finds nothing more to clear in that run.
    await write('post', '/retention/purge', cookie).expect(200);
    const again = await prisma.migrationRun.findUniqueOrThrow({
      where: { id: oldRun },
    });
    expect(again.outcomesPurgedAt?.toISOString()).toBe(
      purged.outcomesPurgedAt?.toISOString(),
    );

    // The run history still lists it with its counts and the purge time, not as "incomplete".
    const runs = (
      await get('/data-migration/runs?pageSize=100', cookie).expect(200)
    ).body as {
      items: {
        id: string;
        created: number;
        skipped: number;
        failed: number;
        incomplete: boolean;
        detailsPurgedAt: string | null;
      }[];
    };
    const listed = runs.items.find((r) => r.id === oldRun);
    expect(listed).toMatchObject({
      created: 1,
      failed: 1,
      incomplete: false,
      detailsPurgedAt: purged.outcomesPurgedAt?.toISOString(),
    });
    expect(runs.items.find((r) => r.id === recentRun)?.detailsPurgedAt).toBe(
      null,
    );

    // The report is the header plus a "Details purged" line with the counts, never "Incomplete".
    const csv = (
      await get(`/data-migration/runs/${oldRun}/report`, cookie).expect(200)
    ).text;
    expect(csv).toContain('Details purged');
    expect(csv).toContain('2 source rows, 1 created, 0 skipped, 1 failed');
    expect(csv).not.toContain('Incomplete');
    const fullCsv = (
      await get(`/data-migration/runs/${recentRun}/report`, cookie).expect(200)
    ).text;
    expect(fullCsv).toContain(`R-${tag}-2`);

    // Undo reads the record links and the counts, never the details, so a purged run still undoes (D-561).
    const undone = (
      await write('post', `/data-migration/runs/${oldRun}/undo`, cookie, {
        reason: 'Wrong file.',
      }).expect(200)
    ).body as { undoneRows: number; detailsPurgedAt: string | null };
    expect(undone.undoneRows).toBe(1);
    expect(undone.detailsPurgedAt).not.toBeNull();
  });
});
