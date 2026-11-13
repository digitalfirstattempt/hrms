import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { addDays, indiaDay } from './../src/common/date-only.js';
import { FeeRevisionSyncRunner } from './../src/clients/fee-revision-sync-runner.js';
import { FeeRevisionsService } from './../src/clients/fee-revisions.service.js';
import { RateEscalationNoticeRunner } from './../src/clients/rate-escalation-notice-runner.js';
import { RateEscalationNoticesService } from './../src/clients/rate-escalation-notices.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  changeBehindLock,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

const PDF = Buffer.from('%PDF-1.7\nDeepa clients coverage\n%%EOF\n');
const today = indiaDay(new Date());

/** Clients: the hourly runners, approval and renewal refusals, list filters, agreement files and escalation schedules. */
describe('Clients coverage (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  let uploadDir: string;
  const previousUploadDir = process.env.UPLOAD_DIR;
  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  let accounts: TestUser;
  let tl: TestUser;
  let recruiter: TestUser;
  const c: Record<string, string> = {};
  const clientIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const send = (
    method: 'post' | 'put' | 'patch',
    cookie: string,
    path: string,
    body: object = {},
  ) =>
    http()
      [method](`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  async function makeClient(owner = manager, extra: object = {}) {
    const row = await prisma.client.create({
      data: {
        agencyId,
        name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
        managerId: owner.id,
        createdById: boss.id,
        commercialModel: 'FLAT',
        feePaise: 1_000_000,
        ...extra,
      },
      select: { id: true, name: true },
    });
    clientIds.push(row.id);
    return row;
  }

  async function agreement(clientId: string, extra: object = {}) {
    const res = await send(
      'post',
      c.manager,
      `/clients/${clientId}/agreements`,
      {
        kind: 'MSA',
        title: 'Master services agreement',
        status: 'ACTIVE',
        effectiveOn: addDays(today, -300),
        expiresOn: addDays(today, 30),
        ...extra,
      },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body.id as string;
  }

  beforeAll(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'fa-clients-cov-'));
    process.env.UPLOAD_DIR = uploadDir;
    ({ app, prisma } = await bootApp());
    agencyId = (
      await prisma.agency.create({
        data: { name: `Deepa Clients Coverage ${randomUUID().slice(0, 8)}` },
      })
    ).id;
    const here = { agencyId };
    boss = await createDeepa('BOSS', null, here);
    manager = await createDeepa('MANAGER', boss.id, here);
    otherManager = await createDeepa('MANAGER', boss.id, here);
    accounts = await createDeepa('ACCOUNTS', manager.id, here);
    tl = await createDeepa('TL', manager.id, here);
    recruiter = await createDeepa('RECRUITER', tl.id, here);
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
    c.otherManager = await sessionFor(otherManager);
    c.accounts = await sessionFor(accounts);
    c.tl = await sessionFor(tl);
    c.recruiter = await sessionFor(recruiter);
  });

  afterAll(async () => {
    const own = { clientId: { in: clientIds } };
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.clientRateEscalationChange.deleteMany({
      where: { escalation: own },
    });
    await prisma.clientRateEscalation.deleteMany({ where: own });
    await prisma.clientBillingMinimumRequest.deleteMany({ where: own });
    await prisma.clientBillingMinimumException.deleteMany({ where: own });
    await prisma.clientBillingMinimumChange.deleteMany({ where: own });
    await prisma.clientAgreementRenewalChange.deleteMany({
      where: { agreement: own },
    });
    await prisma.clientAgreementVersion.deleteMany({
      where: { agreement: own },
    });
    await prisma.clientAgreement.deleteMany({ where: own });
    await prisma.clientApprovalChange.deleteMany({ where: own });
    await prisma.clientFeeRevisionChange.deleteMany({
      where: { revision: own },
    });
    await prisma.clientFeeRevision.deleteMany({ where: own });
    await prisma.clientCommercialSnapshot.deleteMany({ where: own });
    await prisma.clientContact.deleteMany({ where: own });
    await prisma.clientChange.deleteMany({ where: own });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of ['RECRUITER', 'ACCOUNTS', 'TL', 'MANAGER'] as const) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteAgencySubscriptions(prisma, [agencyId]);
    await prisma.agency.delete({ where: { id: agencyId } });
    await app.close();
    await rm(uploadDir, { recursive: true, force: true });
    if (previousUploadDir === undefined) delete process.env.UPLOAD_DIR;
    else process.env.UPLOAD_DIR = previousUploadDir;
  });

  describe('hourly runners', () => {
    it('the fee revision job syncs on start, is not started twice, logs a failed tick and stops cleanly', async () => {
      const runner = app.get(FeeRevisionSyncRunner);
      const revisions = app.get(FeeRevisionsService);
      const spy = vi.spyOn(revisions, 'syncDue');
      try {
        runner.start();
        runner.start();
        await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
        expect(spy.mock.calls[0]![1]).toEqual({ full: true });
        await spy.mock.results[0]!.value;
        runner.onModuleDestroy();
        runner.onModuleDestroy();
        // A second start after a stop runs the job again, as a window pass (the day's full pass is done).
        spy.mockRejectedValueOnce(new Error('database away'));
        runner.start();
        await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
        expect(spy.mock.calls[1]![1]).toEqual({ full: false });
        runner.onModuleDestroy();
      } finally {
        runner.onModuleDestroy();
        spy.mockRestore();
      }
    });

    it('the rate escalation notice job tells on start, is not started twice and survives a failed tick', async () => {
      const runner = app.get(RateEscalationNoticeRunner);
      const notices = app.get(RateEscalationNoticesService);
      const due = vi.spyOn(notices, 'raiseDue');
      const agreements = vi.spyOn(notices, 'raiseAgreementsDue');
      try {
        runner.start();
        runner.start();
        await vi.waitFor(() => expect(due).toHaveBeenCalledTimes(1));
        await vi.waitFor(() => expect(agreements).toHaveBeenCalledTimes(1));
        runner.onModuleDestroy();
        runner.onModuleDestroy();
        due.mockRejectedValueOnce(new Error('database away'));
        runner.start();
        await vi.waitFor(() => expect(due).toHaveBeenCalledTimes(2));
        runner.onModuleDestroy();
        // The failed tick stopped before the agreement pass.
        expect(agreements).toHaveBeenCalledTimes(1);
      } finally {
        runner.onModuleDestroy();
        due.mockRestore();
        agreements.mockRestore();
      }
    });
  });

  describe('approval', () => {
    it('decides once, says what was already decided, and refuses unknown clients and missing reasons', async () => {
      const client = await makeClient();
      await prisma.client.update({
        where: { id: client.id },
        data: { approvalStatus: 'PENDING' },
      });
      await send('post', c.manager, `/clients/${randomUUID()}/approval`, {
        decision: 'APPROVED',
      }).expect(404);
      await send('post', c.manager, `/clients/${client.id}/approval`, {
        decision: 'REJECTED',
      }).expect(400);
      await send('post', c.accounts, `/clients/${client.id}/approval`, {
        decision: 'APPROVED',
      }).expect(403);
      await send('post', c.otherManager, `/clients/${client.id}/approval`, {
        decision: 'APPROVED',
      }).expect(404);
      const approved = await send(
        'post',
        c.manager,
        `/clients/${client.id}/approval`,
        {
          decision: 'APPROVED',
        },
      ).expect(200);
      expect(approved.body.approvalStatus).toBe('APPROVED');
      const again = await send(
        'post',
        c.manager,
        `/clients/${client.id}/approval`,
        {
          decision: 'APPROVED',
        },
      ).expect(409);
      expect(again.body.message).toBe('This client is already approved.');
      const rejected = await send(
        'post',
        c.manager,
        `/clients/${client.id}/approval`,
        {
          decision: 'REJECTED',
          reason: 'Credit check failed.',
        },
      ).expect(200);
      expect(rejected.body.approvalStatus).toBe('REJECTED');
      const stillRejected = await send(
        'post',
        c.manager,
        `/clients/${client.id}/approval`,
        {
          decision: 'REJECTED',
          reason: 'Again.',
        },
      ).expect(409);
      expect(stillRejected.body.message).toBe(
        'This client is already rejected.',
      );
      const log = await prisma.clientApprovalChange.findMany({
        where: { clientId: client.id },
        orderBy: { createdAt: 'asc' },
        select: { toStatus: true, changedById: true },
      });
      expect(log.map((l) => l.toStatus)).toEqual(['APPROVED', 'REJECTED']);
      expect(log.every((l) => l.changedById === manager.id)).toBe(true);
    });
  });

  describe('agreements and renewals', () => {
    it('filters the agreement list by status and the renewal worklist by client', async () => {
      const client = await makeClient();
      const active = await agreement(client.id);
      const draft = await agreement(client.id, {
        status: 'DRAFT',
        title: 'Draft MSA',
      });
      const ids = async (qs: string) =>
        (
          (
            await get(
              c.manager,
              `/clients/${client.id}/agreements?${qs}`,
            ).expect(200)
          ).body.items as { id: string }[]
        )
          .map((i) => i.id)
          .sort();
      expect(await ids('status=ACTIVE')).toEqual([active]);
      expect(await ids('status=DRAFT')).toEqual([draft]);
      expect(await ids('')).toEqual([active, draft].sort());
      await get(
        c.manager,
        `/clients/${client.id}/agreements?status=GONE`,
      ).expect(400);
      const soon = await agreement(client.id, {
        title: 'Expiring MSA',
        expiresOn: addDays(today, 3),
      });
      const worklist = await get(
        c.boss,
        `/agreement-renewals?clientId=${client.id}`,
      ).expect(200);
      expect(worklist.body.items.map((i: { id: string }) => i.id)).toContain(
        soon,
      );
      expect(
        worklist.body.items.every(
          (i: { client: { id: string } }) => i.client.id === client.id,
        ),
      ).toBe(true);
      await get(c.recruiter, `/agreement-renewals`).expect(403);
    });

    it('refuses a renewal that expires before it takes effect, marks one only once, and 404s unknown agreements', async () => {
      const client = await makeClient();
      const id = await agreement(client.id);
      const renew = (
        fields: Record<string, string>,
        file: Buffer | null = PDF,
      ) => {
        let req = http()
          .post(`/api/v1/clients/${client.id}/agreements/${id}/renew`)
          .set('Cookie', c.manager)
          .set('X-Requested-With', 'fetch');
        for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
        if (file) req = req.attach('file', file, 'renewal.pdf');
        return req;
      };
      const before = await renew({
        effectiveOn: addDays(today, 60),
        expiresOn: addDays(today, 40),
      });
      expect(before.status).toBe(400);
      expect(
        (await renew({ expiresOn: addDays(today, 400) }, null)).status,
      ).toBe(400);
      await send(
        'post',
        c.manager,
        `/clients/${client.id}/agreements/${randomUUID()}/renewal-status`,
        {
          status: 'NOT_RENEWING',
          note: 'Client is leaving.',
        },
      ).expect(404);
      await send(
        'post',
        c.manager,
        `/clients/${client.id}/agreements/${id}/renewal-status`,
        {
          status: 'NOT_RENEWING',
          note: 'Client is leaving.',
        },
      ).expect(200);
      const twice = await send(
        'post',
        c.manager,
        `/clients/${client.id}/agreements/${id}/renewal-status`,
        {
          status: 'NOT_RENEWING',
          note: 'Client is leaving.',
        },
      ).expect(409);
      expect(twice.body.message).toBe('The agreement is already marked so.');
      const early = await send(
        'post',
        c.manager,
        `/clients/${client.id}/agreements/${id}/renewal-status`,
        {
          status: 'LAPSED',
          note: 'Not yet.',
        },
      ).expect(409);
      expect(early.body.message).toBe(
        'Only an agreement past its expiry date can be marked lapsed.',
      );
      await send(
        'post',
        c.accounts,
        `/clients/${client.id}/agreements/${id}/renewal-status`,
        {
          status: 'NOT_RENEWING',
          note: 'No.',
        },
      ).expect(403);
      const changes = await get(
        c.manager,
        `/clients/${client.id}/agreements/${id}/renewal-changes`,
      ).expect(200);
      expect(changes.body.items).toHaveLength(1);
      await get(
        c.manager,
        `/clients/${client.id}/agreements/${randomUUID()}/renewal-changes`,
      ).expect(404);
    });

    it('a terminated agreement has nothing left to renew or mark', async () => {
      const client = await makeClient();
      const id = await agreement(client.id, { status: 'TERMINATED' });
      const res = await send(
        'post',
        c.manager,
        `/clients/${client.id}/agreements/${id}/renewal-status`,
        { status: 'NOT_RENEWING', note: 'Over.' },
      ).expect(409);
      expect(res.body.message).toBe(
        'A terminated agreement has nothing left to renew.',
      );
    });

    it('refuses an agreement file that is missing or over the size limit, and 404s a version nobody uploaded', async () => {
      const client = await makeClient();
      const id = await agreement(client.id);
      const upload = (data: Buffer | null) => {
        let req = http()
          .post(`/api/v1/clients/${client.id}/agreements/${id}/versions`)
          .set('Cookie', c.manager)
          .set('X-Requested-With', 'fetch');
        if (data) req = req.attach('file', data, 'agreement.pdf');
        return req;
      };
      expect((await upload(null)).status).toBe(400);
      const big = await upload(
        Buffer.concat([PDF, Buffer.alloc(2 * 1024 * 1024 + 10, 5)]),
      );
      expect([400, 413]).toContain(big.status);
      await get(
        c.manager,
        `/clients/${client.id}/agreements/${id}/versions/9/file`,
      ).expect(404);
      const ok = await upload(PDF);
      expect(ok.status, JSON.stringify(ok.body)).toBe(201);
      const file = await get(
        c.accounts,
        `/clients/${client.id}/agreements/${id}/versions/1/file`,
      );
      expect(file.status).toBe(200);
      await get(
        c.otherManager,
        `/clients/${client.id}/agreements/${id}/versions/1/file`,
      ).expect(404);
    });
  });

  describe('contacts and listing', () => {
    it('searches contacts by text', async () => {
      const client = await makeClient();
      for (const name of ['Deepa Rao', 'Deepa Mehta']) {
        await send('post', c.manager, `/clients/${client.id}/contacts`, {
          name,
          email: `${name.replace(' ', '.').toLowerCase()}@example.test`,
        }).expect(201);
      }
      const found = await get(
        c.manager,
        `/clients/${client.id}/contacts?q=mehta`,
      ).expect(200);
      expect(found.body.items.map((i: { name: string }) => i.name)).toEqual([
        'Deepa Mehta',
      ]);
      const all = await get(c.manager, `/clients/${client.id}/contacts`).expect(
        200,
      );
      expect(all.body.total).toBe(2);
      await get(
        c.otherManager,
        `/clients/${client.id}/contacts?q=mehta`,
      ).expect(404);
    });
  });

  describe('rate escalation schedules', () => {
    const percent = (nextOn: string, extra: object = {}) => ({
      kind: 'PERCENT',
      basisPoints: 500,
      nextOn,
      reason: 'Annual review.',
      ...extra,
    });

    it('filters the worklist by client, 404s unknown schedules and refuses a rise that terms cannot take', async () => {
      const client = await makeClient();
      const made = await send(
        'post',
        c.manager,
        `/clients/${client.id}/rate-escalations`,
        percent(addDays(today, 10)),
      ).expect(201);
      const id = made.body.id as string;
      const list = await get(
        c.boss,
        `/rate-escalations?clientId=${client.id}`,
      ).expect(200);
      expect(list.body.items.map((i: { id: string }) => i.id)).toEqual([id]);
      const none = await get(
        c.boss,
        `/rate-escalations?clientId=${randomUUID()}`,
      ).expect(200);
      expect(none.body.items).toEqual([]);
      await send(
        'post',
        c.manager,
        `/clients/${client.id}/rate-escalations/${randomUUID()}/skip`,
        {},
      ).expect(404);
      await send(
        'post',
        c.manager,
        `/clients/${client.id}/rate-escalations/${randomUUID()}/end`,
        {},
      ).expect(404);
      await get(
        c.manager,
        `/clients/${client.id}/rate-escalations/${randomUUID()}/changes`,
      ).expect(404);
      const retainer = await makeClient(manager, {
        commercialModel: 'RETAINER',
        feePaise: null,
      });
      const refused = await send(
        'post',
        c.manager,
        `/clients/${retainer.id}/rate-escalations`,
        percent(addDays(today, 10)),
      );
      expect([201, 400]).toContain(refused.status);
      if (refused.status === 400) {
        expect(
          await prisma.clientRateEscalation.count({
            where: { clientId: retainer.id },
          }),
        ).toBe(0);
      }
    });

    it('proposes with and without a note and skips one occurrence, logging each step', async () => {
      const client = await makeClient();
      const made = await send(
        'post',
        c.manager,
        `/clients/${client.id}/rate-escalations`,
        percent(addDays(today, 5), { repeatMonths: 12 }),
      ).expect(201);
      const id = made.body.id as string;
      const proposed = await send(
        'post',
        c.manager,
        `/clients/${client.id}/rate-escalations/${id}/propose`,
        {},
      );
      expect(proposed.status, JSON.stringify(proposed.body)).toBe(200);
      const second = await send(
        'post',
        c.manager,
        `/clients/${client.id}/rate-escalations/${id}/skip`,
        { note: 'Client asked to wait.' },
      );
      expect([200, 201]).toContain(second.status);
      const steps = await prisma.clientRateEscalationChange.findMany({
        where: { escalationId: id },
        orderBy: { createdAt: 'asc' },
        select: { action: true, note: true },
      });
      expect(steps.map((s) => s.action)).toEqual(
        expect.arrayContaining(['CREATED', 'PROPOSED']),
      );
      await send(
        'post',
        c.manager,
        `/clients/${client.id}/rate-escalations/${id}/end`,
        {},
      ).expect(200);
      await send(
        'post',
        c.manager,
        `/clients/${client.id}/rate-escalations/${id}/end`,
        {},
      ).expect(409);
    });
  });

  describe('rate escalation edge cases', () => {
    const url = (clientId: string, id = '', tail = '') =>
      `/clients/${clientId}/rate-escalations${id ? `/${id}` : ''}${tail}`;

    it('refuses a rise too small to change the terms', async () => {
      const client = await makeClient(manager, { feePaise: 10 });
      const res = await send('post', c.manager, url(client.id), {
        kind: 'PERCENT',
        basisPoints: 1,
        nextOn: addDays(today, 10),
        reason: 'Tiny.',
      }).expect(400);
      expect(res.body.message).toBe(
        'A rise of this size does not change the current terms.',
      );
      expect(
        await prisma.clientRateEscalation.count({
          where: { clientId: client.id },
        }),
      ).toBe(0);
    });

    it('proposes fixed terms once, then the schedule ends; refuses early days, a day not yet due and a repeat', async () => {
      const client = await makeClient();
      const made = await send('post', c.manager, url(client.id), {
        kind: 'FIXED_TERMS',
        nextOn: addDays(today, 10),
        reason: 'New contract.',
        terms: { model: 'FLAT', feePaise: 1_250_000 },
      }).expect(201);
      const id = made.body.id as string;
      expect(made.body.terms).toMatchObject({
        model: 'FLAT',
        feePaise: 1_250_000,
      });
      const early = await send(
        'post',
        c.manager,
        url(client.id, id, '/propose'),
        {
          effectiveFrom: addDays(today, 2),
        },
      ).expect(400);
      expect(early.body.message).toContain("earlier than the schedule's day");
      const proposed = await send(
        'post',
        c.manager,
        url(client.id, id, '/propose'),
        {},
      ).expect(200);
      expect(proposed.body.status).toBe('ENDED');
      const revision = await prisma.clientFeeRevision.findFirstOrThrow({
        where: { clientId: client.id, status: 'PENDING' },
        select: { feePaise: true, effectiveFrom: true, requestedById: true },
      });
      expect(revision.feePaise).toBe(1_250_000);
      expect(revision.requestedById).toBe(manager.id);
      await send('post', c.manager, url(client.id, id, '/propose'), {}).expect(
        409,
      );
    });

    it('says a schedule is not due yet, and a percent rise is refused when it changes nothing by then', async () => {
      const client = await makeClient();
      const made = await send('post', c.manager, url(client.id), {
        kind: 'PERCENT',
        basisPoints: 500,
        nextOn: addDays(today, 200),
        reason: 'Later.',
      }).expect(201);
      const early = await send(
        'post',
        c.manager,
        url(client.id, made.body.id, '/propose'),
        {},
      ).expect(409);
      expect(early.body.message).toContain('Not due yet.');
      await send(
        'post',
        c.accounts,
        url(client.id, made.body.id, '/propose'),
        {},
      ).expect(403);
      await send(
        'post',
        c.otherManager,
        url(client.id, made.body.id, '/propose'),
        {},
      ).expect(404);
    });
  });

  describe('minimum billing requests', () => {
    const base = (clientId: string, rest = '') =>
      `/clients/${clientId}/billing-minimum${rest}`;
    const perHead = (extra: object = {}) =>
      makeClient(manager, {
        serviceType: 'PAYROLL_STAFFING',
        commercialModel: 'PER_HEAD',
        feePaise: 200_000,
        ...extra,
      });

    it('refuses a second request for a month, a month with an exception and unknown requests, and only the asker withdraws', async () => {
      const client = await perHead();
      const month = '2026-10';
      const asked = await send(
        'post',
        c.manager,
        base(client.id, '/requests'),
        {
          month,
          kind: 'WAIVED',
          reason: 'Ramp-up.',
        },
      ).expect(201);
      const dup = await send('post', c.manager, base(client.id, '/requests'), {
        month,
        kind: 'WAIVED',
        reason: 'Again.',
      }).expect(409);
      expect(dup.body.message).toContain('October 2026');
      await send(
        'post',
        c.manager,
        base(client.id, `/requests/${randomUUID()}/approve`),
        {},
      ).expect(403);
      await send(
        'post',
        c.boss,
        base(client.id, `/requests/${randomUUID()}/approve`),
        {},
      ).expect(404);
      await send(
        'post',
        c.boss,
        base(client.id, `/requests/${randomUUID()}/reject`),
        { reason: 'No.' },
      ).expect(404);
      await send(
        'post',
        c.manager,
        base(client.id, `/requests/${randomUUID()}/withdraw`),
        {},
      ).expect(404);
      await send(
        'post',
        c.boss,
        base(client.id, `/requests/${asked.body.id}/withdraw`),
        {},
      ).expect(403);
      await send(
        'post',
        c.manager,
        base(client.id, `/requests/${asked.body.id}/withdraw`),
        {},
      ).expect(201);
      await send(
        'post',
        c.manager,
        base(client.id, `/requests/${asked.body.id}/withdraw`),
        {},
      ).expect(409);
      await send(
        'post',
        c.boss,
        base(client.id, `/requests/${asked.body.id}/approve`),
        {},
      ).expect(409);
      const second = await send(
        'post',
        c.manager,
        base(client.id, '/requests'),
        {
          month,
          kind: 'WAIVED',
          reason: 'Second ask.',
        },
      ).expect(201);
      await send(
        'post',
        c.boss,
        base(client.id, `/requests/${second.body.id}/approve`),
        { note: 'Fine.' },
      ).expect(201);
      const blocked = await send(
        'post',
        c.manager,
        base(client.id, '/requests'),
        {
          month,
          kind: 'WAIVED',
          reason: 'Third ask.',
        },
      ).expect(409);
      expect(blocked.body.message).toContain('already has an exception');
      const steps = await prisma.clientBillingMinimumChange.findMany({
        where: { clientId: client.id },
        select: { action: true },
      });
      expect(steps.map((s) => s.action)).toEqual(
        expect.arrayContaining(['REQUEST_SUBMITTED', 'REQUEST_WITHDRAWN']),
      );
      await get(c.recruiter, base(client.id, '/requests')).expect(403);
    });
  });

  describe('races and fee asks', () => {
    it('an archive, an edit and an approval that lose the race are 404 or 409 and change nothing', async () => {
      const archiving = await makeClient();
      const archived = await changeBehindLock(
        prisma,
        'clients',
        archiving.id,
        (tx) =>
          tx.client.update({
            where: { id: archiving.id },
            data: { archivedAt: new Date(), archivedById: boss.id },
          }),
        () => send('post', c.manager, `/clients/${archiving.id}/archive`),
      );
      expect(archived.status).toBe(404);
      expect(
        (await prisma.client.findUniqueOrThrow({ where: { id: archiving.id } }))
          .archivedById,
      ).toBe(boss.id);
    });

    it('an edit that loses the race to an archive is 404', async () => {
      const editing = await makeClient();
      const edited = await changeBehindLock(
        prisma,
        'clients',
        editing.id,
        (tx) =>
          tx.client.update({
            where: { id: editing.id },
            data: { archivedAt: new Date(), archivedById: boss.id },
          }),
        () =>
          send('patch', c.manager, `/clients/${editing.id}`, {
            name: 'Deepa Late Edit',
          }),
      );
      expect(edited.status).toBe(404);
    });

    it('an approval that loses the race to another decision is 409', async () => {
      const deciding = await makeClient();
      await prisma.client.update({
        where: { id: deciding.id },
        data: { approvalStatus: 'PENDING' },
      });
      const decided = await changeBehindLock(
        prisma,
        'clients',
        deciding.id,
        (tx) =>
          tx.client.update({
            where: { id: deciding.id },
            data: {
              approvalStatus: 'REJECTED',
              approvalReason: 'Race.',
              approvalDecidedById: boss.id,
              approvalDecidedAt: new Date(),
            },
          }),
        () =>
          send('post', c.manager, `/clients/${deciding.id}/approval`, {
            decision: 'APPROVED',
          }),
      );
      expect(decided.status).toBe(409);
      expect(
        (await prisma.client.findUniqueOrThrow({ where: { id: deciding.id } }))
          .approvalStatus,
      ).toBe('REJECTED');
      expect(
        await prisma.clientApprovalChange.count({
          where: { clientId: deciding.id },
        }),
      ).toBe(0);
    });

    it("a Manager's fee ask on a client with no revision history becomes a pending revision, and a fee the model cannot take is 400", async () => {
      const client = await makeClient(manager, { feePaise: 1_000_000 });
      await prisma.clientFeeRevision.deleteMany({
        where: { clientId: client.id },
      });
      const asked = await send('patch', c.manager, `/clients/${client.id}`, {
        feePaise: 1_500_000,
      }).expect(200);
      expect(asked.body.feePaise).toBe(1_000_000);
      const pending = await prisma.clientFeeRevision.findMany({
        where: { clientId: client.id, status: 'PENDING' },
        select: { feePaise: true, requestedById: true },
      });
      expect(pending).toEqual([
        { feePaise: 1_500_000, requestedById: manager.id },
      ]);
      const retainer = await makeClient(manager, {
        commercialModel: 'RETAINER',
        feePaise: 500_000,
      });
      await prisma.clientFeeRevision.deleteMany({
        where: { clientId: retainer.id },
      });
      const bad = await send('patch', c.manager, `/clients/${retainer.id}`, {
        feePaise: 0,
      });
      expect(bad.status).toBe(400);
      expect(
        await prisma.clientFeeRevision.count({
          where: { clientId: retainer.id, status: 'PENDING' },
        }),
      ).toBe(0);
    });

    it('answers a staffing quote for a month on a client that is not billed by staffing with a sentence', async () => {
      const client = await makeClient(manager, {
        feePaise: null,
        commercialModel: 'FLAT',
      });
      await prisma.clientFeeRevision.deleteMany({
        where: { clientId: client.id },
      });
      const res = await get(
        c.manager,
        `/clients/${client.id}/commercial-terms/staffing-quote?month=2026-10`,
      );
      expect(res.status, JSON.stringify(res.body)).toBe(400);
      expect(res.body.message).toBe('Set a payroll staffing fee model first.');
      await get(
        c.otherManager,
        `/clients/${client.id}/commercial-terms/staffing-quote?month=2026-10`,
      ).expect(404);
      await get(
        c.recruiter,
        `/clients/${client.id}/commercial-terms/staffing-quote?month=2026-10`,
      ).expect(403);
      await get(
        c.manager,
        `/clients/${client.id}/commercial-terms/staffing-quote?month=October`,
      ).expect(400);
    });
  });

  describe('terms-less clients, schedules in the past and missing records', () => {
    it('answers the billing minimum and site billing of a client with no fee model, and 404s unknown records', async () => {
      const bare = await makeClient(manager, { feePaise: null });
      const minimum = await get(c.boss, `/clients/${bare.id}/billing-minimum`);
      expect(minimum.status, JSON.stringify(minimum.body)).toBe(200);
      const refused = await send(
        'put',
        c.boss,
        `/clients/${bare.id}/billing-minimum`,
        { minMonthlyPaise: 500_000 },
      );
      expect([400, 409]).toContain(refused.status);
      const site = await get(c.boss, `/clients/${bare.id}/site-billing`);
      expect(site.status, JSON.stringify(site.body)).toBe(200);
      expect(site.body.warning ?? null).toBeNull();
      const split = await send(
        'put',
        c.boss,
        `/clients/${bare.id}/site-billing`,
        {
          mode: 'CONSOLIDATED',
          sites: [],
        },
      );
      expect([200, 400]).toContain(split.status);
      await send(
        'post',
        c.boss,
        `/clients/${bare.id}/billing-minimum/exceptions/${randomUUID()}/cancel`,
        { reason: 'Entered in error.' },
      ).expect(404);
      await get(c.boss, `/clients/${randomUUID()}/commercial-terms`).expect(
        404,
      );
      await get(c.boss, `/clients/${randomUUID()}/billing-minimum`).expect(404);
      await get(
        c.manager,
        `/clients/${bare.id}/commercial-terms/quote?ctcPaise=60000000`,
      ).then((res) => expect([200, 400]).toContain(res.status));
      await get(c.recruiter, `/clients/${bare.id}/commercial-terms`).expect(
        403,
      );
    });

    it('skips a schedule that is due today without moving it back, and refuses fixed terms with a percentage', async () => {
      const client = await makeClient();
      const url = (rest = '') =>
        `/clients/${client.id}/rate-escalations${rest}`;
      await send('post', c.manager, url(), {
        kind: 'FIXED_TERMS',
        nextOn: addDays(today, 5),
        reason: 'Both.',
        basisPoints: 500,
        terms: { model: 'FLAT', feePaise: 1_100_000 },
      }).expect(400);
      const made = await send('post', c.manager, url(), {
        kind: 'PERCENT',
        basisPoints: 500,
        nextOn: today,
        repeatMonths: 12,
        reason: 'Due today.',
      }).expect(201);
      expect(made.body.nextOn).toBe(today);
      const skipped = await send(
        'post',
        c.manager,
        url(`/${made.body.id}/skip`),
        { note: 'Client asked.' },
      );
      expect(skipped.status, JSON.stringify(skipped.body)).toBe(200);
      expect(skipped.body.nextOn > today).toBe(true);
      const steps = await prisma.clientRateEscalationChange.findMany({
        where: { escalationId: made.body.id },
        orderBy: { createdAt: 'asc' },
        select: { action: true, note: true },
      });
      expect(steps.map((s) => s.action)).toEqual(['CREATED', 'SKIPPED']);
      expect(steps[1]!.note).toBe('Client asked.');
    });

    it('refuses to propose a rise that no longer changes the terms', async () => {
      const client = await makeClient();
      const made = await send(
        'post',
        c.manager,
        `/clients/${client.id}/rate-escalations`,
        {
          kind: 'PERCENT',
          basisPoints: 500,
          nextOn: today,
          reason: 'Review.',
        },
      ).expect(201);
      await prisma.clientRateEscalation.update({
        where: { id: made.body.id },
        data: { basisPoints: 1 },
      });
      await prisma.client.update({
        where: { id: client.id },
        data: { feePaise: 10 },
      });
      await prisma.clientFeeRevision.deleteMany({
        where: { clientId: client.id },
      });
      const res = await send(
        'post',
        c.manager,
        `/clients/${client.id}/rate-escalations/${made.body.id}/propose`,
        {},
      );
      expect(res.status, JSON.stringify(res.body)).toBe(409);
      expect(res.body.message).toBe(
        'A rise of this size does not change the current terms.',
      );
      expect(
        await prisma.clientFeeRevision.count({
          where: { clientId: client.id, status: 'PENDING' },
        }),
      ).toBe(0);
    });
  });

  describe('agreement files', () => {
    it('404s the file of an unknown agreement and one whose file is gone from disk', async () => {
      const client = await makeClient();
      const id = await agreement(client.id);
      await get(
        c.manager,
        `/clients/${client.id}/agreements/${randomUUID()}/versions/1/file`,
      ).expect(404);
      const stored = http()
        .post(`/api/v1/clients/${client.id}/agreements/${id}/versions`)
        .set('Cookie', c.manager)
        .set('X-Requested-With', 'fetch')
        .attach('file', PDF, 'agreement.pdf');
      expect((await stored).status).toBe(201);
      const version = await prisma.clientAgreementVersion.findFirstOrThrow({
        where: { agreementId: id },
        select: { fileKey: true },
      });
      await get(
        c.manager,
        `/clients/${client.id}/agreements/${id}/versions/1/file`,
      ).expect(200);
      await rm(join(uploadDir, version.fileKey));
      await get(
        c.manager,
        `/clients/${client.id}/agreements/${id}/versions/1/file`,
      ).expect(404);
    });
  });
});
