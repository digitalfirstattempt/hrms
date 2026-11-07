import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { notificationKindHref } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
  deleteAgencySubscriptions,
} from './helpers.js';

type Step = {
  fromStatus: string | null;
  toStatus: string;
  note: string | null;
  byAgency: boolean;
  by: { name: string } | null;
  assignmentChanged: boolean;
  assignedTo: { id: string } | null;
};
type Req = {
  id: string;
  code: number;
  status: string;
  subject: string;
  assigned: boolean;
  assignedTo: { id: string } | null;
  resolutionNote: string | null;
  canAct: boolean;
  agency: { id: string };
  steps: Step[];
};
type Page = { items: Req[]; total: number };

// T-828 (F-095, D-700): SaaS support desk. An agency raises requests to the platform; the platform operator (the
// Owner of the bootstrap agency) takes, assigns and ends them across agencies; every step is kept, and an agency
// sees only its own.
describe('Support desk (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const agencyIds: string[] = [];
  let uploadDir: string;

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  let operator: TestUser;
  let operator2: TestUser;
  let plainOwner: TestUser;
  let alphaOwner: TestUser;
  let alphaManager: TestUser;
  let alphaManager2: TestUser;
  let alphaAccounts: TestUser;
  let alphaTl: TestUser;
  let alphaRecruiter: TestUser;
  let betaOwner: TestUser;
  let betaManager: TestUser;
  let alphaAgencyId: string;
  let betaAgencyId: string;
  const c: Record<string, string> = {};

  const raise = (cookie: string, subject: string) =>
    post(cookie, '/support-requests', {
      category: 'BILLING',
      subject,
      description: `Deepa ${run}: ${subject}`,
    });

  beforeAll(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'fa-t1542-uploads-'));
    process.env.UPLOAD_DIR = uploadDir;
    ({ app, prisma } = await bootApp());
    alphaAgencyId = (
      await prisma.agency.create({ data: { name: `Alpha ${run}` } })
    ).id;
    betaAgencyId = (
      await prisma.agency.create({ data: { name: `Beta ${run}` } })
    ).id;
    agencyIds.push(alphaAgencyId, betaAgencyId);
    // The platform operators are flagged Owners of the platform agency (D-770); `plainOwner` is an unflagged one.
    operator = await createDeepa('BOSS', null, { platformAdmin: true });
    operator2 = await createDeepa('BOSS', null, { platformAdmin: true });
    plainOwner = await createDeepa('BOSS', null, {});
    alphaOwner = await createDeepa('BOSS', null, { agencyId: alphaAgencyId });
    alphaManager = await createDeepa('MANAGER', null, {
      agencyId: alphaAgencyId,
    });
    alphaManager2 = await createDeepa('MANAGER', null, {
      agencyId: alphaAgencyId,
    });
    alphaAccounts = await createDeepa('ACCOUNTS', null, {
      agencyId: alphaAgencyId,
    });
    alphaTl = await createDeepa('TL', null, { agencyId: alphaAgencyId });
    alphaRecruiter = await createDeepa('RECRUITER', null, {
      agencyId: alphaAgencyId,
    });
    betaOwner = await createDeepa('BOSS', null, { agencyId: betaAgencyId });
    betaManager = await createDeepa('MANAGER', null, {
      agencyId: betaAgencyId,
    });
    const named: [string, TestUser][] = [
      ['operator', operator],
      ['operator2', operator2],
      ['plainOwner', plainOwner],
      ['alphaOwner', alphaOwner],
      ['alphaManager', alphaManager],
      ['alphaManager2', alphaManager2],
      ['alphaAccounts', alphaAccounts],
      ['alphaTl', alphaTl],
      ['alphaRecruiter', alphaRecruiter],
      ['betaOwner', betaOwner],
      ['betaManager', betaManager],
    ];
    for (const [key, user] of named) c[key] = await sessionFor(user);
  });

  afterAll(async () => {
    await prisma.supportRequestEvidence.deleteMany({
      where: { request: { agencyId: { in: agencyIds } } },
    });
    await prisma.supportRequestChange.deleteMany({
      where: { request: { agencyId: { in: agencyIds } } },
    });
    await prisma.supportRequest.deleteMany({
      where: { agencyId: { in: agencyIds } },
    });
    await deleteAgencySubscriptions(prisma, agencyIds);
    await prisma.subscriptionChange.deleteMany({
      where: { subscription: { agencyId: { in: agencyIds } } },
    });
    await prisma.agencySubscription.deleteMany({
      where: { agencyId: { in: agencyIds } },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.agency.deleteMany({ where: { id: { in: agencyIds } } });
    await app.close();
    await rm(uploadDir, { recursive: true, force: true });
  });

  it('exposes the access the caller has', async () => {
    const own = await get(c.alphaOwner, '/support-requests/access').expect(200);
    expect(own.body).toEqual({ agency: true, platform: false });
    const plat = await get(c.operator, '/support-requests/access').expect(200);
    expect(plat.body).toEqual({ agency: true, platform: true });
    await get(c.alphaTl, '/support-requests/access').expect(403);
  });

  it('raises a request in the caller’s agency, with its first history step', async () => {
    const res = await raise(c.alphaManager, `Plan ${run} one`).expect(201);
    const body = res.body as Req;
    expect(body.status).toBe('OPEN');
    expect(body.agency.id).toBe(alphaAgencyId);
    expect(body.assigned).toBe(false);
    expect(body.canAct).toBe(true);
    expect(body.steps).toHaveLength(1);
    expect(body.steps[0]).toMatchObject({
      fromStatus: null,
      toStatus: 'OPEN',
      byAgency: true,
    });
    const row = await prisma.supportRequest.findUniqueOrThrow({
      where: { id: body.id },
    });
    expect(row.agencyId).toBe(alphaAgencyId);
    expect(row.raisedById).toBe(alphaManager.id);
  });

  it('refuses an agency id in the body and blank or oversized text', async () => {
    await post(c.alphaManager, '/support-requests', {
      category: 'OTHER',
      subject: 'x',
      description: 'y',
      agencyId: betaAgencyId,
    }).expect(400);
    await post(c.alphaManager, '/support-requests', {
      category: 'OTHER',
      subject: '  ',
      description: 'y',
    }).expect(400);
    await post(c.alphaManager, '/support-requests', {
      category: 'NOPE',
      subject: 's',
      description: 'y',
    }).expect(400);
  });

  it('role matrix: a Team Lead and a Recruiter get 403 on the agency routes', async () => {
    for (const who of ['alphaTl', 'alphaRecruiter']) {
      await get(c[who], '/support-requests').expect(403);
      await raise(c[who], 'nope').expect(403);
    }
    await get(c.alphaTl, '/platform/support-requests').expect(403);
  });

  it('an Owner reads the agency’s requests, a Manager only their own, nobody the other agency’s', async () => {
    const mine = (await raise(c.alphaManager, `Mine ${run}`).expect(201))
      .body as Req;
    const theirs = (await raise(c.alphaManager2, `Theirs ${run}`).expect(201))
      .body as Req;
    const beta = (await raise(c.betaOwner, `Beta ${run}`).expect(201))
      .body as Req;

    const ownerList = (
      await get(c.alphaOwner, `/support-requests?q=${run}`).expect(200)
    ).body as Page;
    const ownerIds = ownerList.items.map((r) => r.id);
    expect(ownerIds).toEqual(expect.arrayContaining([mine.id, theirs.id]));
    expect(ownerIds).not.toContain(beta.id);

    const managerList = (
      await get(c.alphaManager, `/support-requests?q=${run}`).expect(200)
    ).body as Page;
    expect(managerList.items.map((r) => r.id)).toContain(mine.id);
    expect(managerList.items.map((r) => r.id)).not.toContain(theirs.id);

    await get(c.alphaManager, `/support-requests/${theirs.id}`).expect(404);
    await get(c.alphaOwner, `/support-requests/${beta.id}`).expect(404);
    await get(c.betaOwner, `/support-requests/${mine.id}`).expect(404);
    await get(c.alphaAccounts, `/support-requests/${mine.id}`).expect(404);
    await post(c.betaOwner, `/support-requests/${mine.id}/withdraw`).expect(
      404,
    );
    await post(
      c.alphaManager,
      `/support-requests/${theirs.id}/withdraw`,
    ).expect(404);
  });

  it('the platform operator reads every agency’s requests; an agency Owner is 403 on the platform routes', async () => {
    const a = (await raise(c.alphaOwner, `PlatA ${run}`).expect(201))
      .body as Req;
    const b = (await raise(c.betaOwner, `PlatB ${run}`).expect(201))
      .body as Req;
    const list = (
      await get(c.operator, `/platform/support-requests?q=${run}`).expect(200)
    ).body as Page;
    const ids = list.items.map((r) => r.id);
    expect(ids).toEqual(expect.arrayContaining([a.id, b.id]));
    const byAgency = (
      await get(
        c.operator,
        `/platform/support-requests?agencyId=${betaAgencyId}`,
      ).expect(200)
    ).body as Page;
    expect(byAgency.items.every((r) => r.agency.id === betaAgencyId)).toBe(
      true,
    );
    await get(c.operator, `/platform/support-requests/${b.id}`).expect(200);

    for (const who of [
      'alphaOwner',
      'betaOwner',
      'alphaManager',
      'plainOwner',
    ]) {
      await get(c[who], '/platform/support-requests').expect(403);
      await get(c[who], `/platform/support-requests/${a.id}`).expect(403);
      await get(c[who], '/platform/support-requests/operators').expect(403);
      await post(c[who], `/platform/support-requests/${a.id}/start`).expect(
        403,
      );
      await post(c[who], `/platform/support-requests/${a.id}/assign`, {
        assigneeId: null,
      }).expect(403);
      await post(c[who], `/platform/support-requests/${a.id}/resolve`, {
        outcome: 'RESOLVED',
        note: 'x',
      }).expect(403);
    }
    const unchanged = await prisma.supportRequest.findUniqueOrThrow({
      where: { id: a.id },
    });
    expect(unchanged.status).toBe('OPEN');
  });

  it('start, assign, resolve: each step is logged; the agency sees notes but not platform names', async () => {
    const created = (await raise(c.alphaOwner, `Flow ${run}`).expect(201))
      .body as Req;
    const id = created.id;

    const started = (
      await post(c.operator, `/platform/support-requests/${id}/start`, {
        note: 'Looking into it.',
      }).expect(200)
    ).body as Req;
    expect(started.status).toBe('IN_PROGRESS');
    expect(started.assignedTo?.id).toBe(operator.id);
    await post(c.operator, `/platform/support-requests/${id}/start`).expect(
      409,
    );

    // Reassign to a second operator; a non-operator is refused.
    await post(c.operator, `/platform/support-requests/${id}/assign`, {
      assigneeId: alphaOwner.id,
    }).expect(400);
    await post(c.operator, `/platform/support-requests/${id}/assign`, {
      assigneeId: operator.id,
    }).expect(409);
    const reassigned = (
      await post(c.operator, `/platform/support-requests/${id}/assign`, {
        assigneeId: operator2.id,
        note: 'Over to you.',
      }).expect(200)
    ).body as Req;
    expect(reassigned.status).toBe('IN_PROGRESS');
    expect(reassigned.assignedTo?.id).toBe(operator2.id);
    const mine = (
      await get(c.operator2, '/platform/support-requests?mine=true').expect(200)
    ).body as Page;
    expect(mine.items.map((r) => r.id)).toContain(id);

    const done = (
      await post(c.operator2, `/platform/support-requests/${id}/resolve`, {
        outcome: 'RESOLVED',
        note: 'Plan changed.',
      }).expect(200)
    ).body as Req;
    expect(done.status).toBe('RESOLVED');
    expect(done.resolutionNote).toBe('Plan changed.');
    expect(done.canAct).toBe(false);
    expect(done.steps.map((s) => s.toStatus)).toEqual([
      'OPEN',
      'IN_PROGRESS',
      'IN_PROGRESS',
      'RESOLVED',
    ]);
    expect(done.steps[2]).toMatchObject({
      assignmentChanged: true,
      note: 'Over to you.',
      byAgency: false,
    });
    expect(done.steps[2].by).not.toBeNull();

    // An ended request is final.
    await post(c.operator, `/platform/support-requests/${id}/assign`, {
      assigneeId: null,
    }).expect(409);
    await post(c.operator, `/platform/support-requests/${id}/resolve`, {
      outcome: 'CLOSED',
      note: 'again',
    }).expect(409);
    await post(c.alphaOwner, `/support-requests/${id}/withdraw`).expect(409);

    // The agency's view: notes and states, no platform person.
    const seen = (
      await get(c.alphaOwner, `/support-requests/${id}`).expect(200)
    ).body as Req;
    expect(seen.assigned).toBe(true);
    expect(seen.assignedTo).toBeNull();
    expect(seen.canAct).toBe(false);
    for (const step of seen.steps) {
      if (!step.byAgency) {
        expect(step.by).toBeNull();
        expect(step.assignedTo).toBeNull();
      }
    }
    expect(seen.steps[1].note).toBe('Looking into it.');
    expect(JSON.stringify(seen)).not.toContain(operator.id);
    expect(JSON.stringify(seen)).not.toContain(operator2.id);

    const rows = await prisma.supportRequestChange.count({
      where: { requestId: id },
    });
    expect(rows).toBe(4);
  });

  it('unassigning a live request keeps its status; the resolve note is required', async () => {
    const created = (await raise(c.alphaOwner, `Unassign ${run}`).expect(201))
      .body as Req;
    const id = created.id;
    await post(c.operator, `/platform/support-requests/${id}/resolve`, {
      outcome: 'RESOLVED',
      note: '   ',
    }).expect(400);
    await post(c.operator, `/platform/support-requests/${id}/assign`, {
      assigneeId: null,
    }).expect(409);
    await post(c.operator, `/platform/support-requests/${id}/assign`, {
      assigneeId: operator.id,
    }).expect(200);
    const back = (
      await post(c.operator, `/platform/support-requests/${id}/assign`, {
        assigneeId: null,
      }).expect(200)
    ).body as Req;
    expect(back.status).toBe('OPEN');
    expect(back.assigned).toBe(false);
    await post(c.operator, `/platform/support-requests/${id}/resolve`, {
      outcome: 'CLOSED',
      note: 'Not something we offer.',
    }).expect(200);
  });

  it('the agency withdraws its own request: an Owner any of the agency’s, a Manager their own', async () => {
    const own = (await raise(c.alphaManager, `Withdraw ${run}`).expect(201))
      .body as Req;
    const withdrawn = (
      await post(c.alphaManager, `/support-requests/${own.id}/withdraw`, {
        note: 'Sorted it out.',
      }).expect(200)
    ).body as Req;
    expect(withdrawn.status).toBe('CLOSED');
    expect(withdrawn.resolutionNote).toBe('Sorted it out.');
    expect(withdrawn.steps.at(-1)).toMatchObject({
      byAgency: true,
      toStatus: 'CLOSED',
    });
    await post(c.alphaManager, `/support-requests/${own.id}/withdraw`).expect(
      409,
    );

    const other = (
      await raise(c.alphaManager2, `OwnerWithdraw ${run}`).expect(201)
    ).body as Req;
    const res = (
      await post(c.alphaOwner, `/support-requests/${other.id}/withdraw`).expect(
        200,
      )
    ).body as Req;
    expect(res.resolutionNote).toBe('Withdrawn by the agency.');
    // The platform sees it ended, by the agency.
    const plat = (
      await get(c.operator, `/platform/support-requests/${other.id}`).expect(
        200,
      )
    ).body as Req;
    expect(plat.status).toBe('CLOSED');
    expect(plat.canAct).toBe(false);
  });

  it('two steps at once: only one decision wins', async () => {
    const created = (await raise(c.alphaOwner, `Race ${run}`).expect(201))
      .body as Req;
    const results = await Promise.all([
      post(c.operator, `/platform/support-requests/${created.id}/resolve`, {
        outcome: 'RESOLVED',
        note: 'one',
      }),
      post(c.operator2, `/platform/support-requests/${created.id}/resolve`, {
        outcome: 'CLOSED',
        note: 'two',
      }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(
      await prisma.supportRequestChange.count({
        where: { requestId: created.id },
      }),
    ).toBe(2);
  });

  it('filters by status and category, and the list is paginated', async () => {
    const res = (
      await get(
        c.alphaOwner,
        `/support-requests?status=OPEN&category=BILLING&pageSize=2&page=1&q=${run}`,
      ).expect(200)
    ).body as Page & { page: number; pageSize: number };
    expect(res.pageSize).toBe(2);
    expect(res.items.length).toBeLessThanOrEqual(2);
    expect(res.items.every((r) => r.status === 'OPEN')).toBe(true);
    await get(c.alphaOwner, '/support-requests?status=BOGUS').expect(400);
    await get(c.alphaOwner, '/support-requests?pageSize=100000').expect(400);
  });

  it('the operators list holds only platform Owners', async () => {
    const res = (
      await get(c.operator, '/platform/support-requests/operators').expect(200)
    ).body as { id: string }[];
    const ids = res.map((p) => p.id);
    expect(ids).toEqual(expect.arrayContaining([operator.id, operator2.id]));
    expect(ids).not.toContain(plainOwner.id);
    expect(ids).not.toContain(alphaOwner.id);
    expect(ids).not.toContain(betaOwner.id);
  });

  describe('attachments (T-1542, D-846)', () => {
    const PDF = Buffer.from('%PDF-1.7\nDeepa attachment\n%%EOF\n');
    const EXE = Buffer.from('MZ not a document');
    const attach = (cookie: string, path: string, data: Buffer, name: string) =>
      http()
        .post(`/api/v1${path}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .attach('file', data, name);
    type Files = {
      evidence: { id: string; byAgency: boolean; fileName: string }[];
    };

    it('the agency and the platform add files and both download them', async () => {
      const made = (await raise(c.alphaManager, `Files ${run}`).expect(201))
        .body as Req;
      const mine = await attach(
        c.alphaManager,
        `/support-requests/${made.id}/evidence`,
        PDF,
        'Deepa shot.pdf',
      );
      expect(mine.status, JSON.stringify(mine.body)).toBe(201);
      const theirs = await attach(
        c.operator,
        `/platform/support-requests/${made.id}/evidence`,
        PDF,
        'answer.pdf',
      );
      expect(theirs.status, JSON.stringify(theirs.body)).toBe(201);
      const list = (theirs.body as Files).evidence;
      expect(list.map((e) => e.byAgency)).toEqual([true, false]);
      expect(JSON.stringify(theirs.body)).not.toContain('"key"');

      const agencyView = (
        await get(c.alphaManager, `/support-requests/${made.id}`).expect(200)
      ).body as Files;
      expect(agencyView.evidence).toHaveLength(2);
      for (const [cookie, base] of [
        [c.alphaManager, '/support-requests'],
        [c.alphaOwner, '/support-requests'],
        [c.operator, '/platform/support-requests'],
      ] as const) {
        const res = await get(
          cookie,
          `${base}/${made.id}/evidence/${list[0].id}`,
        );
        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toContain('application/pdf');
      }
    });

    it('keeps scope: other agency, other Manager, other roles and a plain Owner are refused', async () => {
      const made = (await raise(c.alphaManager, `Scope ${run}`).expect(201))
        .body as Req;
      const path = `/support-requests/${made.id}/evidence`;
      expect((await attach(c.betaOwner, path, PDF, 'a.pdf')).status).toBe(404);
      expect((await attach(c.alphaManager2, path, PDF, 'a.pdf')).status).toBe(
        404,
      );
      expect((await attach(c.alphaTl, path, PDF, 'a.pdf')).status).toBe(403);
      expect(
        (
          await attach(
            c.plainOwner,
            `/platform/support-requests/${made.id}/evidence`,
            PDF,
            'a.pdf',
          )
        ).status,
      ).toBe(403);
      const ok = (await attach(c.alphaOwner, path, PDF, 'a.pdf')).body as Files;
      const id = ok.evidence[0].id;
      expect((await get(c.betaOwner, `${path}/${id}`)).status).toBe(404);
      expect((await get(c.alphaManager2, `${path}/${id}`)).status).toBe(404);
      expect(
        (
          await get(
            c.plainOwner,
            `/platform/support-requests/${made.id}/evidence/${id}`,
          )
        ).status,
      ).toBe(403);
      expect(
        (await get(c.alphaManager, `${path}/${randomUUID()}`)).status,
      ).toBe(404);
    });

    it('refuses a wrong type, an empty file, no file and a big one (400), leaving nothing on disk', async () => {
      const made = (await raise(c.alphaManager, `Bad ${run}`).expect(201))
        .body as Req;
      const path = `/support-requests/${made.id}/evidence`;
      const before = (await readdir(uploadDir)).length;
      expect((await attach(c.alphaManager, path, EXE, 'run.pdf')).status).toBe(
        400,
      );
      expect(
        (await attach(c.alphaManager, path, Buffer.alloc(0), 'e.pdf')).status,
      ).toBe(400);
      expect((await post(c.alphaManager, path)).status).toBe(400);
      const big = Buffer.concat([PDF, Buffer.alloc(2 * 1024 * 1024 + 1)]);
      expect((await attach(c.alphaManager, path, big, 'big.pdf')).status).toBe(
        400,
      );
      expect((await readdir(uploadDir)).length).toBe(before);
    });

    it('stops at five files (409) and takes none once the request is ended', async () => {
      const made = (await raise(c.alphaManager, `Five ${run}`).expect(201))
        .body as Req;
      const path = `/support-requests/${made.id}/evidence`;
      for (let i = 0; i < 5; i += 1) {
        expect(
          (await attach(c.alphaManager, path, PDF, `f${i}.pdf`)).status,
        ).toBe(201);
      }
      const before = (await readdir(uploadDir)).length;
      expect((await attach(c.alphaManager, path, PDF, 'six.pdf')).status).toBe(
        409,
      );
      expect((await readdir(uploadDir)).length).toBe(before);

      const other = (await raise(c.alphaManager, `Ended ${run}`).expect(201))
        .body as Req;
      await post(
        c.alphaManager,
        `/support-requests/${other.id}/withdraw`,
      ).expect(200);
      expect(
        (
          await attach(
            c.alphaManager,
            `/support-requests/${other.id}/evidence`,
            PDF,
            'late.pdf',
          )
        ).status,
      ).toBe(409);
      expect(
        (
          await attach(
            c.operator,
            `/platform/support-requests/${other.id}/evidence`,
            PDF,
            'late.pdf',
          )
        ).status,
      ).toBe(409);
    });
  });

  // T-1541 (D-880): a raise and each platform step leave a notice for the right people only.
  it('tells the right people of a raise, a take and an end, and no other agency', async () => {
    const people = [
      operator,
      operator2,
      plainOwner,
      alphaOwner,
      alphaManager,
      alphaManager2,
      alphaAccounts,
      betaOwner,
      betaManager,
    ];
    const notices = async (kind: string, key: string) =>
      (
        await prisma.notification.findMany({
          where: {
            userId: { in: people.map((p) => p.id) },
            kind: kind as 'SUPPORT_REQUEST_RAISED',
            documentKey: { startsWith: `support-request:${key}:` },
          },
          select: { userId: true, message: true },
        })
      )
        .map((n) => n.userId)
        .sort();
    const ids = (...users: TestUser[]) => users.map((u) => u.id).sort();

    const raised = (await raise(c.alphaManager, `Notice ${run}`).expect(201))
      .body as Req;
    expect(await notices('SUPPORT_REQUEST_RAISED', raised.id)).toEqual(
      ids(operator, operator2),
    );
    expect(await notices('SUPPORT_REQUEST_UPDATED', raised.id)).toEqual([]);
    // The raise notice opens the platform inbox, the update notice the agency list.
    expect(notificationKindHref('SUPPORT_REQUEST_RAISED')).toBe(
      '/support?view=platform',
    );
    expect(notificationKindHref('SUPPORT_REQUEST_UPDATED')).toBe('/support');

    await post(
      c.operator,
      `/platform/support-requests/${raised.id}/start`,
    ).expect(200);
    const taken = await notices('SUPPORT_REQUEST_UPDATED', raised.id);
    expect(taken).toEqual(ids(alphaOwner, alphaManager));

    await post(c.operator, `/platform/support-requests/${raised.id}/resolve`, {
      outcome: 'RESOLVED',
      note: 'Done.',
    }).expect(200);
    const all = await prisma.notification.findMany({
      where: {
        kind: 'SUPPORT_REQUEST_UPDATED',
        documentKey: { startsWith: `support-request:${raised.id}:` },
      },
      select: { userId: true, message: true },
    });
    expect(all.map((n) => n.userId).sort()).toEqual(
      [
        ...ids(alphaOwner, alphaManager),
        ...ids(alphaOwner, alphaManager),
      ].sort(),
    );
    // Nobody in another agency, no unflagged platform Owner, and no platform name.
    const outsiders = [
      betaOwner,
      betaManager,
      plainOwner,
      operator,
      alphaManager2,
    ];
    expect(all.filter((n) => outsiders.some((o) => o.id === n.userId))).toEqual(
      [],
    );
    expect(all.some((n) => n.message.includes(operator.name))).toBe(false);
  });
});
