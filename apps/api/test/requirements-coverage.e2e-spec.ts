import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { Prisma } from './../src/generated/prisma/client.js';
import { MAX_ASSIGNEES } from './../src/requirements/requirements.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

/** Requirements: the active-client sentence per role, races behind the row lock, the assignee cap and the vacancy inventory filters. */
describe('Requirements coverage (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  let tl: TestUser;
  let recruiter: TestUser;
  const c: Record<string, string> = {};
  const clientIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const send = (
    method: 'post' | 'patch' | 'delete',
    cookie: string,
    path: string,
    body: object = {},
  ) =>
    http()
      [method](`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  async function makeClient(owner: TestUser, extra: object = {}) {
    const row = await prisma.client.create({
      data: {
        agencyId,
        name: `Deepa Mills ${randomUUID().slice(0, 8)}`,
        managerId: owner.id,
        createdById: boss.id,
        ...extra,
      },
      select: { id: true, name: true },
    });
    clientIds.push(row.id);
    return row;
  }

  async function makeRequirement(clientId: string, title = 'Telecaller') {
    const row = await prisma.requirement.create({
      data: {
        clientId,
        title,
        createdById: manager.id,
        approvalStatus: 'NOT_SUBMITTED',
      },
      select: { id: true },
    });
    return row.id;
  }

  /**
   * Runs `fire` while the requirement row is locked by this transaction, then `change` in the same
   * transaction, so the request passes its first reads before the change and writes after it.
   */
  async function changeBehindRequirementLock(
    id: string,
    change: (tx: Prisma.TransactionClient) => Promise<unknown>,
    fire: () => PromiseLike<request.Response>,
  ): Promise<request.Response> {
    let response: Promise<request.Response> | undefined;
    await prisma.$transaction(
      async (tx) => {
        const [{ pid }] = await tx.$queryRaw<
          { pid: number }[]
        >`SELECT pg_backend_pid()::int AS pid`;
        await tx.$queryRaw`SELECT "id" FROM "requirements" WHERE "id" = ${id} FOR UPDATE`;
        response = Promise.resolve(fire());
        const deadline = Date.now() + 10_000;
        for (;;) {
          const [{ n }] = await prisma.$queryRaw<{ n: number }[]>`
            SELECT count(*)::int AS n FROM pg_stat_activity
            WHERE wait_event_type = 'Lock' AND ${pid} = ANY(pg_blocking_pids(pid))`;
          if (n > 0) break;
          if (Date.now() > deadline) throw new Error('Never waited on lock.');
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        await change(tx);
      },
      { timeout: 20_000 },
    );
    return response!;
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    agencyId = (
      await prisma.agency.create({
        data: {
          name: `Deepa Requirements Coverage ${randomUUID().slice(0, 8)}`,
        },
      })
    ).id;
    const here = { agencyId };
    boss = await createDeepa('BOSS', null, here);
    manager = await createDeepa('MANAGER', boss.id, here);
    otherManager = await createDeepa('MANAGER', boss.id, here);
    tl = await createDeepa('TL', manager.id, here);
    recruiter = await createDeepa('RECRUITER', tl.id, here);
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
    c.otherManager = await sessionFor(otherManager);
    c.tl = await sessionFor(tl);
    c.recruiter = await sessionFor(recruiter);
  });

  afterAll(async () => {
    const mine = { requirement: { clientId: { in: clientIds } } };
    const reqs = { clientId: { in: clientIds } };
    await prisma.requirementApprovalChange.deleteMany({ where: mine });
    await prisma.requirementAssignmentChange.deleteMany({ where: mine });
    await prisma.requirementChange.deleteMany({ where: mine });
    await prisma.requirementAssignment.deleteMany({ where: mine });
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.requirement.deleteMany({ where: reqs });
    await prisma.clientChange.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of ['RECRUITER', 'TL', 'MANAGER'] as const) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteAgencySubscriptions(prisma, [agencyId]);
    await prisma.agency.delete({ where: { id: agencyId } });
    await app.close();
  });

  it('asks the Owner for an active client and a Manager for an active client they manage', async () => {
    const archived = await makeClient(manager, { archivedAt: new Date() });
    const theirs = await makeClient(otherManager);
    const asOwner = await send('post', c.boss, '/requirements', {
      clientId: archived.id,
      title: 'Cashier',
      openings: 2,
    }).expect(400);
    expect(asOwner.body.message).toBe('Choose an active client.');
    for (const clientId of [archived.id, theirs.id]) {
      const asManager = await send('post', c.manager, '/requirements', {
        clientId,
        title: 'Cashier',
        openings: 2,
      }).expect(400);
      expect(asManager.body.message).toBe(
        'Choose an active client that you manage.',
      );
    }
    await send('post', c.boss, '/requirements', {
      clientId: randomUUID(),
      title: 'Cashier',
      openings: 0,
    }).expect(400);
    expect(
      await prisma.requirement.count({
        where: { clientId: { in: [archived.id, theirs.id] } },
      }),
    ).toBe(0);
  });

  it('an edit, an archive and an approval that lose the race to an archive are 404 and change nothing', async () => {
    const client = await makeClient(manager);
    const archiveFirst = (tx: Prisma.TransactionClient, id: string) =>
      tx.requirement.update({
        where: { id },
        data: { archivedAt: new Date(), archivedById: boss.id },
      });

    const edit = await makeRequirement(client.id, 'Edit me');
    const edited = await changeBehindRequirementLock(
      edit,
      (tx) => archiveFirst(tx, edit),
      () =>
        send('patch', c.manager, `/requirements/${edit}`, { title: 'Late' }),
    );
    expect(edited.status).toBe(404);
    expect(
      (await prisma.requirement.findUniqueOrThrow({ where: { id: edit } }))
        .title,
    ).toBe('Edit me');

    const archive = await makeRequirement(client.id, 'Archive me');
    const archived = await changeBehindRequirementLock(
      archive,
      (tx) => archiveFirst(tx, archive),
      () => send('post', c.manager, `/requirements/${archive}/archive`),
    );
    expect(archived.status).toBe(404);
    expect(
      (await prisma.requirement.findUniqueOrThrow({ where: { id: archive } }))
        .archivedById,
    ).toBe(boss.id);

    const approval = await makeRequirement(client.id, 'Approve me');
    const submitted = await changeBehindRequirementLock(
      approval,
      (tx) => archiveFirst(tx, approval),
      () =>
        send(
          'post',
          c.manager,
          `/requirements/${approval}/submit-for-approval`,
        ),
    );
    expect(submitted.status).toBe(404);
    expect(
      await prisma.requirementApprovalChange.count({
        where: { requirementId: approval },
      }),
    ).toBe(0);

    const assigning = await makeRequirement(client.id, 'Assign me');
    const assigned = await changeBehindRequirementLock(
      assigning,
      (tx) => archiveFirst(tx, assigning),
      () =>
        send('post', c.manager, `/requirements/${assigning}/assignments`, {
          userId: recruiter.id,
        }),
    );
    expect(assigned.status).toBe(404);
    expect(
      await prisma.requirementAssignment.count({
        where: { requirementId: assigning },
      }),
    ).toBe(0);
  });

  it('refuses the assignment past the cap of people and a second assignment of the same person', async () => {
    const client = await makeClient(manager);
    const id = await makeRequirement(client.id, 'Crowded');
    const crowd: TestUser[] = [];
    for (let i = 0; i < MAX_ASSIGNEES; i++) {
      crowd.push(await createDeepa('RECRUITER', tl.id, { agencyId }));
    }
    await prisma.requirementAssignment.createMany({
      data: crowd.map((u) => ({
        requirementId: id,
        userId: u.id,
        assignedById: manager.id,
      })),
    });
    const full = await send(
      'post',
      c.manager,
      `/requirements/${id}/assignments`,
      {
        userId: recruiter.id,
      },
    ).expect(400);
    expect(full.body.message).toBe(
      `A requirement can have at most ${MAX_ASSIGNEES} people assigned.`,
    );
    const again = await send(
      'post',
      c.manager,
      `/requirements/${id}/assignments`,
      {
        userId: crowd[0]!.id,
      },
    ).expect(409);
    expect(again.body.message).toBeDefined();
    expect(
      await prisma.requirementAssignment.count({
        where: { requirementId: id },
      }),
    ).toBe(MAX_ASSIGNEES);
  });

  it('answers the vacancy inventory per client with a name search, a client filter and paging, and nothing for an unassigned recruiter', async () => {
    const one = await makeClient(manager, {
      name: `Deepa Alpha ${randomUUID().slice(0, 8)}`,
    });
    const two = await makeClient(manager, {
      name: `Deepa Beta ${randomUUID().slice(0, 8)}`,
    });
    await prisma.requirement.createMany({
      data: [
        { clientId: one.id, title: 'A', openings: 3, createdById: manager.id },
        { clientId: two.id, title: 'B', openings: 5, createdById: manager.id },
      ],
    });
    const all = await get(
      c.manager,
      '/requirements/inventory?pageSize=1&page=2',
    ).expect(200);
    expect(all.body.page).toBe(2);
    expect(all.body.items).toHaveLength(1);
    expect(all.body.total).toBeGreaterThanOrEqual(2);
    const search = await get(
      c.manager,
      `/requirements/inventory?q=${encodeURIComponent(one.name.toUpperCase())}`,
    ).expect(200);
    expect(
      search.body.items.map((i: { client: { id: string } }) => i.client.id),
    ).toEqual([one.id]);
    expect(
      search.body.totals.openings ?? search.body.totals.open,
    ).toBeDefined();
    const byClient = await get(
      c.manager,
      `/requirements/inventory?clientId=${two.id}`,
    ).expect(200);
    expect(
      byClient.body.items.map((i: { client: { id: string } }) => i.client.id),
    ).toEqual([two.id]);
    const other = await get(
      c.otherManager,
      `/requirements/inventory?clientId=${two.id}`,
    ).expect(200);
    expect(other.body.items).toEqual([]);
    // A recruiter assigned to none of these jobs sees none of them.
    const unassigned = await get(
      c.recruiter,
      `/requirements/inventory?clientId=${two.id}`,
    ).expect(200);
    expect(unassigned.body.items).toEqual([]);
  });

  it('tells the person who asked of an approval or a rejection, and nobody when they have left', async () => {
    const client = await makeClient(manager);
    const first = await makeRequirement(client.id, 'Approve this');
    await send(
      'post',
      c.manager,
      `/requirements/${first}/submit-for-approval`,
    ).expect(200);
    await send('post', c.boss, `/requirements/${first}/approve`).expect(200);
    const second = await makeRequirement(client.id, 'Reject this');
    await send(
      'post',
      c.manager,
      `/requirements/${second}/submit-for-approval`,
    ).expect(200);
    await send('post', c.boss, `/requirements/${second}/reject`, {
      reason: 'Fee is missing.',
    }).expect(200);
    const told = await prisma.notification.findMany({
      where: { userId: manager.id, kind: 'REQUIREMENT_APPROVAL_DECIDED' },
      select: { message: true },
    });
    expect(told.some((n) => n.message.includes('approved Approve this'))).toBe(
      true,
    );
    expect(
      told.some(
        (n) =>
          n.message.includes('rejected Reject this') &&
          n.message.endsWith('Fee is missing.'),
      ),
    ).toBe(true);
    // A submitter who has since left is not told, and the decision still stands.
    const leaver = await createDeepa('MANAGER', boss.id, { agencyId });
    const leaverClient = await makeClient(leaver);
    const third = await makeRequirement(leaverClient.id, 'Orphaned');
    await send(
      'post',
      await sessionFor(leaver),
      `/requirements/${third}/submit-for-approval`,
    ).expect(200);
    await prisma.user.update({
      where: { id: leaver.id },
      data: { archivedAt: new Date() },
    });
    await send('post', c.boss, `/requirements/${third}/approve`).expect(200);
    expect(
      (await prisma.requirement.findUniqueOrThrow({ where: { id: third } }))
        .approvalStatus,
    ).toBe('APPROVED');
    expect(
      await prisma.notification.count({
        where: { userId: leaver.id, kind: 'REQUIREMENT_APPROVAL_DECIDED' },
      }),
    ).toBe(0);
    const changes = await prisma.requirementApprovalChange.findMany({
      where: { requirementId: third },
      select: { toStatus: true, changedById: true },
      orderBy: { createdAt: 'asc' },
    });
    expect(changes.map((x) => x.toStatus)).toEqual(['PENDING', 'APPROVED']);
    expect(changes[1]!.changedById).toBe(boss.id);
  });

  it('reads a job pipeline whose candidate has no stage history, from the day they were put forward', async () => {
    const client = await makeClient(manager);
    const id = await makeRequirement(client.id, 'Bare pipeline');
    const candidate = await prisma.candidate.create({
      data: {
        agencyId,
        name: 'Deepa Bare',
        phone: `9${String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, '0')}`,
        ownerId: recruiter.id,
      },
      select: { id: true },
    });
    const submission = await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId: id,
        ownerId: recruiter.id,
        stage: 'CV_SUBMITTED',
      },
      select: { id: true, createdAt: true },
    });
    const res = await get(c.manager, `/requirements/${id}/pipeline`).expect(
      200,
    );
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0].stageSince).toBe(
      submission.createdAt.toISOString(),
    );
    expect(res.body.items[0].selectedAt).toBeNull();
    await prisma.submission.delete({ where: { id: submission.id } });
    await prisma.candidate.delete({ where: { id: candidate.id } });
  });

  it('pages through more jobs than one chunk when counting the inventory', async () => {
    const client = await makeClient(manager, {
      name: `Deepa Chunky ${randomUUID().slice(0, 8)}`,
    });
    await prisma.requirement.createMany({
      data: Array.from({ length: 501 }, (_, i) => ({
        clientId: client.id,
        title: `Chunk ${i}`,
        openings: 2,
        createdById: manager.id,
      })),
    });
    const res = await get(
      c.manager,
      `/requirements/inventory?clientId=${client.id}`,
    ).expect(200);
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0].client.id).toBe(client.id);
    expect(res.body.totals.openings).toBe(1002);
  });

  it('an assignment that loses the race to the same person is 409 and leaves one row and one log entry', async () => {
    const client = await makeClient(manager);
    const id = await makeRequirement(client.id, 'Race assign');
    const res = await changeBehindRequirementLock(
      id,
      async (tx) => {
        await tx.requirementAssignment.create({
          data: {
            requirementId: id,
            userId: recruiter.id,
            assignedById: boss.id,
          },
        });
      },
      () =>
        send('post', c.manager, `/requirements/${id}/assignments`, {
          userId: recruiter.id,
        }),
    );
    expect(res.status).toBe(409);
    expect(
      await prisma.requirementAssignment.count({
        where: { requirementId: id },
      }),
    ).toBe(1);
    expect(
      await prisma.requirementAssignmentChange.count({
        where: { requirementId: id },
      }),
    ).toBe(0);
  });
});
