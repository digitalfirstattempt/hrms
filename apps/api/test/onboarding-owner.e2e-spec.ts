import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
  type TestUser,
  logInterested,
} from './helpers.js';

// T-1715 (D-2191): a named onboarding owner per client, an agency default, and the Selected notice they get.
describe('Onboarding owner (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());
  const get = async (user: TestUser, path: string) =>
    http()
      .get(`/api/v1${path}`)
      .set('Cookie', await sessionFor(user));
  const send = async (
    method: 'post' | 'put',
    user: TestUser,
    path: string,
    body: object,
  ) =>
    http()
      [method](`/api/v1${path}`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch')
      .send(body);

  async function org() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const ops = await createDeepa('TL', manager.id);
    const recruiter = await createDeepa('RECRUITER', tl.id);
    const otherManager = await createDeepa('MANAGER', boss.id);
    const otherTl = await createDeepa('TL', otherManager.id);
    return { boss, manager, tl, ops, recruiter, otherManager, otherTl };
  }

  /** A candidate of `recruiter` on a job of `clientId`, moved to Selected by `mover`. */
  async function select(
    clientId: string,
    manager: TestUser,
    recruiter: TestUser,
    mover: TestUser,
  ) {
    const requirement = await prisma.requirement.create({
      data: {
        clientId,
        title: `Telecaller ${randomUUID().slice(0, 8)}`,
        createdById: manager.id,
        assignments: {
          create: { userId: recruiter.id, assignedById: manager.id },
        },
      },
      select: { id: true },
    });
    const candidate = await send('post', recruiter, '/candidates', {
      name: `Deepa ${randomUUID().slice(0, 8)}`,
      phone: `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`,
    });
    expect(candidate.status, JSON.stringify(candidate.body)).toBe(201);
    await logInterested(prisma, candidate.body.id);
    const submission = await send('post', recruiter, '/submissions', {
      candidateId: candidate.body.id,
      requirementId: requirement.id,
    });
    expect(submission.status, JSON.stringify(submission.body)).toBe(201);
    const moved = await send(
      'post',
      mover,
      `/submissions/${submission.body.id}/move`,
      { stage: 'SELECTED' },
    );
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
  }

  const selectedNotices = (user: TestUser) =>
    prisma.notification.count({
      // The onboarding person gets the handoff in place of the plain Selected notice (T-2157, D-22157c).
      where: { userId: user.id, kind: 'JOINING_HANDOFF' },
    });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    await prisma.agency.updateMany({
      where: { id: BOOTSTRAP_AGENCY_ID, onboardingOwnerId: { in: userIds } },
      data: { onboardingOwnerId: null },
    });
    const owned = {
      OR: [{ managerId: { in: userIds } }, { createdById: { in: userIds } }],
    };
    const mine = { candidate: { ownerId: { in: userIds } } };
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: mine },
    });
    await prisma.submission.deleteMany({ where: mine });
    await prisma.candidateContact.deleteMany({
      where: { candidate: { ownerId: { in: userIds } } },
    });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.requirementAssignment.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.requirement.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.onboardingOwnerChange.deleteMany({
      where: { changedById: { in: userIds } },
    });
    await prisma.clientChange.deleteMany({ where: { client: owned } });
    await prisma.client.deleteMany({ where: owned });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('lists who may own a client’s onboarding, a Manager only for their own clients', async () => {
    const { manager, tl, ops, otherManager, otherTl, recruiter } = await org();
    const res = await get(
      manager,
      `/onboarding-owner/options?managerId=${manager.id}&pageSize=100`,
    );
    expect(res.status).toBe(200);
    const ids = res.body.items.map((p: { id: string }) => p.id);
    expect(ids).toEqual(expect.arrayContaining([manager.id, tl.id, ops.id]));
    expect(ids).not.toContain(otherTl.id);
    expect(ids).not.toContain(otherManager.id);
    expect(ids).not.toContain(recruiter.id);
    await get(
      manager,
      `/onboarding-owner/options?managerId=${otherManager.id}`,
    ).then((r) => expect(r.status).toBe(403));
    await get(recruiter, '/onboarding-owner/options').then((r) =>
      expect(r.status).toBe(403),
    );
  });

  it('a client names its onboarding owner, who gets the Selected notice', async () => {
    const { manager, recruiter, ops, otherTl } = await org();
    const name = `Deepa Mills ${randomUUID().slice(0, 8)}`;
    const refused = await send('post', manager, '/clients', {
      name,
      onboardingOwnerId: otherTl.id,
    });
    expect(refused.status).toBe(400);
    const created = await send('post', manager, '/clients', {
      name,
      onboardingOwnerId: ops.id,
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.onboardingOwner).toEqual({ id: ops.id, name: 'Deepa' });

    await select(created.body.id, manager, recruiter, manager);
    expect(await selectedNotices(ops)).toBe(1);
  });

  it('the Owner sets the agency default, used for a client with none of its own', async () => {
    const { boss, manager, recruiter, ops, otherTl } = await org();
    await send('put', manager, '/onboarding-owner', { userId: ops.id }).then(
      (r) => expect(r.status).toBe(403),
    );
    await send('put', boss, '/onboarding-owner', {
      userId: recruiter.id,
    }).then((r) => expect(r.status).toBe(400));
    const set = await send('put', boss, '/onboarding-owner', {
      userId: ops.id,
    });
    expect(set.status).toBe(200);
    expect(set.body.owner).toEqual({ id: ops.id, name: 'Deepa' });
    expect((await get(boss, '/onboarding-owner')).body.owner.id).toBe(ops.id);

    const created = await send('post', manager, '/clients', {
      name: `Deepa Foods ${randomUUID().slice(0, 8)}`,
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.onboardingOwner).toBeNull();
    await select(created.body.id, manager, recruiter, manager);
    expect(await selectedNotices(ops)).toBe(1);
    // Another Manager's Team Lead never gets it through the default: they cannot see this client.
    await send('put', boss, '/onboarding-owner', { userId: otherTl.id });
    await select(created.body.id, manager, recruiter, manager);
    expect(await selectedNotices(otherTl)).toBe(0);

    const cleared = await send('put', boss, '/onboarding-owner', {
      userId: null,
    });
    expect(cleared.body.owner).toBeNull();
  });

  it('the Audit Center lists every onboarding owner change, client and default, with before and after (T-2103)', async () => {
    const { boss, manager, tl, ops } = await org();
    const name = `Deepa Looms ${randomUUID().slice(0, 8)}`;
    const created = await send('post', boss, '/clients', {
      name,
      managerId: manager.id,
      onboardingOwnerId: ops.id,
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = created.body.id as string;
    const patch = (body: object) =>
      sessionFor(boss).then((cookie) =>
        http()
          .patch(`/api/v1/clients/${id}`)
          .set('Cookie', cookie)
          .set('X-Requested-With', 'fetch')
          .send(body),
      );
    expect((await patch({ onboardingOwnerId: tl.id })).status).toBe(200);
    // An edit that leaves the owner alone writes no row.
    expect((await patch({ city: 'Pune' })).status).toBe(200);
    expect((await patch({ onboardingOwnerId: null })).status).toBe(200);
    const before = (await get(boss, '/onboarding-owner')).body.owner as {
      id: string;
    } | null;
    await send('put', boss, '/onboarding-owner', { userId: ops.id });
    // Setting the same default again is no change.
    await send('put', boss, '/onboarding-owner', { userId: ops.id });

    const rows = await prisma.onboardingOwnerChange.findMany({
      where: { changedById: boss.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(
      rows.map((r) => [r.clientId === null, r.fromOwnerId, r.toOwnerId]),
    ).toEqual([
      [false, null, ops.id],
      [false, ops.id, tl.id],
      [false, tl.id, null],
      [true, before?.id ?? null, ops.id],
    ]);

    const audit = await get(
      boss,
      `/audit-events?actorId=${boss.id}&area=CLIENTS`,
    );
    expect(audit.status).toBe(200);
    const items = audit.body.items as {
      action: string;
      subject: string | null;
      detail: string | null;
    }[];
    const owners = items.filter((i) => i.action.includes('nboarding owner'));
    expect(owners).toHaveLength(4);
    expect(owners).toContainEqual(
      expect.objectContaining({
        action: 'Onboarding owner changed',
        subject: name,
        detail: 'Deepa → none',
      }),
    );
    expect(owners).toContainEqual(
      expect.objectContaining({
        action: 'Default onboarding owner changed',
        subject: 'Agency default',
      }),
    );
    await send('put', boss, '/onboarding-owner', { userId: null });
  });
});
