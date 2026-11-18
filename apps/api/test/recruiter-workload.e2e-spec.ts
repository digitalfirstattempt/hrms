import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import {
  DEFAULT_RECRUITER_JOB_CAPACITY as RECRUITER_JOB_CAPACITY,
  ROLES,
  type Role,
} from '@fa/shared';
import request from 'supertest';
import type { RecruiterWorkloadResponse } from './../src/reports/dto/workload.response.js';
import type {
  AssigneeLoadResponse,
  JobCapacityResponse,
} from './../src/reports/dto/job-capacity.dto.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

/**
 * Recruiter workload (T-844, F-111, D-157). Acceptance: open jobs and active candidates per
 * recruiter, over-capacity flagged, every number inside the caller's data scope. Names carry this
 * run's id and the list is searched for it, so the rows and totals are exact.
 */
describe('Recruiter workload (e2e, T-844, T-2070)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const candidateIds: string[] = [];
  const requirementIds: string[] = [];
  const clientIds: string[] = [];

  const person = (
    role: Role,
    label: string,
    reportsToId: string | null = null,
  ) => createDeepa(role, reportsToId, { name: `Deepa ${run} ${label}` });

  type Fixture = Awaited<ReturnType<typeof fixture>>;
  let fx: Fixture;

  async function fixture() {
    const boss = await person('BOSS', 'boss');
    const manager = await person('MANAGER', 'manager a', boss.id);
    const otherManager = await person('MANAGER', 'manager b', boss.id);
    const tl = await person('TL', 'tl a', manager.id);
    const otherTl = await person('TL', 'tl b', otherManager.id);
    const busy = await person('RECRUITER', 'busy', tl.id);
    const light = await person('RECRUITER', 'light', tl.id);
    const outsider = await person('RECRUITER', 'outsider', otherTl.id);
    const accounts = await person('ACCOUNTS', 'accounts', manager.id);
    const recruiter = await person('RECRUITER', 'recruiter', tl.id);
    return {
      boss,
      manager,
      otherManager,
      tl,
      otherTl,
      busy,
      light,
      outsider,
      accounts,
      recruiter,
    };
  }

  async function client(label: string, managerId: string) {
    const created = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} ${label}`,
        managerId,
        createdById: fx.boss.id,
      },
      select: { id: true },
    });
    clientIds.push(created.id);
    return created.id;
  }

  async function job(
    clientId: string,
    label: string,
    managerId: string,
    extra: { status?: 'OPEN' | 'ON_HOLD' | 'CLOSED'; archived?: boolean } = {},
  ) {
    const created = await prisma.requirement.create({
      data: {
        clientId,
        title: `Deepa ${run} ${label}`,
        status: extra.status ?? 'OPEN',
        archivedAt: extra.archived ? new Date() : null,
        createdById: managerId,
      },
      select: { id: true },
    });
    requirementIds.push(created.id);
    return created.id;
  }

  const assign = (requirementId: string, user: TestUser) =>
    prisma.requirementAssignment.create({
      data: {
        requirementId,
        userId: user.id,
        assignedById: fx.manager.id,
      },
    });

  async function submit(
    owner: TestUser,
    requirementId: string,
    stage: 'INTERESTED' | 'SCREENING' | 'JOINED' | 'DROPPED' = 'INTERESTED',
    archivedCandidate = false,
  ) {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} candidate`,
        phone: `9${Math.floor(Math.random() * 1e9)
          .toString()
          .padStart(9, '0')}`,
        ownerId: owner.id,
        archivedAt: archivedCandidate ? new Date() : null,
      },
      select: { id: true },
    });
    candidateIds.push(candidate.id);
    await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId,
        ownerId: owner.id,
        stage,
      },
    });
  }

  /**
   * "busy" works RECRUITER_JOB_CAPACITY + 1 open jobs of Manager A's client, a closed one and an
   * archived one (neither counts), plus one open job of Manager B's client. "light" has one open
   * job. "outsider" has one job of Manager B's. One open job of Manager A has nobody on it.
   */
  async function data() {
    const clientA = await client('Textiles', fx.manager.id);
    const clientB = await client('Mills', fx.otherManager.id);
    const jobsA: string[] = [];
    for (let i = 0; i <= RECRUITER_JOB_CAPACITY; i += 1) {
      const id = await job(clientA, `job ${i}`, fx.manager.id);
      jobsA.push(id);
      await assign(id, fx.busy);
    }
    const closed = await job(clientA, 'closed', fx.manager.id, {
      status: 'CLOSED',
    });
    const archived = await job(clientA, 'archived', fx.manager.id, {
      archived: true,
    });
    const onHold = await job(clientA, 'on hold', fx.manager.id, {
      status: 'ON_HOLD',
    });
    await assign(closed, fx.busy);
    await assign(archived, fx.busy);
    await job(clientA, 'nobody', fx.manager.id);
    const jobB = await job(clientB, 'mills', fx.otherManager.id);
    await assign(jobB, fx.busy);
    await assign(jobB, fx.outsider);
    await assign(jobsA[0]!, fx.light);
    // "recruiter" has one open job of Manager A's and five of Manager B's: over capacity for the
    // Owner, within it for Manager A, who sees one.
    await assign(jobsA[0]!, fx.recruiter);
    for (let i = 0; i < RECRUITER_JOB_CAPACITY; i += 1) {
      await assign(
        await job(clientB, `mills ${i}`, fx.otherManager.id),
        fx.recruiter,
      );
    }

    await submit(fx.busy, jobsA[0]!);
    await submit(fx.busy, jobsA[0]!, 'SCREENING');
    await submit(fx.busy, jobsA[1]!, 'JOINED');
    await submit(fx.busy, jobsA[1]!, 'DROPPED');
    await submit(fx.busy, jobB);
    await submit(fx.light, jobsA[0]!);
    await submit(fx.outsider, jobB);
    // None of these is active: closed, on-hold and archived job, archived candidate.
    await submit(fx.recruiter, closed);
    await submit(fx.recruiter, onHold);
    await submit(fx.recruiter, archived);
    await submit(fx.recruiter, jobsA[2]!, 'INTERESTED', true);
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    fx = await fixture();
    await data();
  });

  afterAll(async () => {
    await prisma.submission.deleteMany({
      where: { candidateId: { in: candidateIds } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.requirementAssignment.deleteMany({
      where: { requirementId: { in: requirementIds } },
    });
    await prisma.requirement.deleteMany({
      where: { id: { in: requirementIds } },
    });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    await prisma.jobCapacityChange.deleteMany({
      where: { userId: { in: userIds } },
    });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  async function workload(
    user: TestUser,
    query: Record<string, string> = {},
    status = 200,
  ) {
    const res = await request(app.getHttpServer())
      .get('/api/v1/reports/workload')
      .query({ q: run, ...query })
      .set('Cookie', await sessionFor(user))
      .expect(status);
    return res.body as RecruiterWorkloadResponse;
  }

  const rowOf = (body: RecruiterWorkloadResponse, user: TestUser) =>
    body.items.find((r) => r.id === user.id);

  it('needs a session', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/reports/workload')
      .expect(401);
  });

  it('Accounts and Recruiter are refused', async () => {
    await workload(fx.accounts, {}, 403);
    await workload(fx.busy, {}, 403);
  });

  it('Owner: counts open jobs and active candidates, flags over capacity', async () => {
    const body = await workload(fx.boss);
    expect(body.capacity).toBe(RECRUITER_JOB_CAPACITY);
    expect(body.total).toBe(4);
    expect(rowOf(body, fx.busy)).toMatchObject({
      openJobs: RECRUITER_JOB_CAPACITY + 2,
      activeCandidates: 3,
      level: 'OVER',
      teamLead: `Deepa ${run} tl a`,
    });
    expect(rowOf(body, fx.light)).toMatchObject({
      openJobs: 1,
      activeCandidates: 1,
      loadPercent: 100 / RECRUITER_JOB_CAPACITY,
      level: 'AVAILABLE',
    });
    expect(rowOf(body, fx.recruiter)).toMatchObject({
      openJobs: RECRUITER_JOB_CAPACITY + 1,
      activeCandidates: 0,
      level: 'OVER',
    });
    expect(body.overCapacity).toBe(2);
    expect(body.openJobs).toBe(
      RECRUITER_JOB_CAPACITY + 2 + 1 + 1 + RECRUITER_JOB_CAPACITY + 1,
    );
    expect(body.activeCandidates).toBe(5);
    expect(body.unassignedJobs).toBeGreaterThanOrEqual(1);
  });

  it('Manager: counts only their own clients, so a job of another Manager is left out', async () => {
    const body = await workload(fx.manager);
    expect(body.total).toBe(3);
    expect(rowOf(body, fx.outsider)).toBeUndefined();
    expect(rowOf(body, fx.busy)).toMatchObject({
      openJobs: RECRUITER_JOB_CAPACITY + 1,
      activeCandidates: 2,
      level: 'OVER',
    });
    // Manager B's five jobs are hidden, so "recruiter" is within capacity here.
    expect(rowOf(body, fx.recruiter)).toMatchObject({
      openJobs: 1,
      level: 'AVAILABLE',
    });
    expect(body.overCapacity).toBe(1);
    expect(body.openJobs).toBe(RECRUITER_JOB_CAPACITY + 1 + 1 + 1);
    // The on-hold job counts as nobody's open job but it is not open, so only "nobody" is left.
    expect(body.unassignedJobs).toBe(1);
  });

  it('Team Lead: sees their own team', async () => {
    const body = await workload(fx.tl);
    expect(body.total).toBe(3);
    expect(rowOf(body, fx.outsider)).toBeUndefined();
    expect(rowOf(body, fx.busy)?.level).toBe('OVER');
    expect(body.unassignedJobs).toBeNull();
    const other = await workload(fx.otherTl);
    expect(other.items.map((r) => r.id)).toEqual([fx.outsider.id]);
    expect(other.items[0]).toMatchObject({ openJobs: 1, activeCandidates: 1 });
  });

  it('pages on the server and totals cover every match', async () => {
    const body = await workload(fx.boss, { page: '2', pageSize: '2' });
    expect(body.items).toHaveLength(2);
    expect([body.page, body.pageSize, body.total]).toEqual([2, 2, 4]);
    expect(body.overCapacity).toBe(2);
    const found = await workload(fx.boss, { q: `${run} light` });
    expect(found.items.map((r) => r.id)).toEqual([fx.light.id]);
    expect([found.total, found.openJobs, found.overCapacity]).toEqual([
      1, 1, 0,
    ]);
    const none = await workload(fx.boss, { q: `${run} nobody` });
    expect(none.items).toEqual([]);
    expect(none.total).toBe(0);
    expect(none.openJobs).toBe(0);
  });

  it('rejects a bad page', async () => {
    await workload(fx.boss, { page: '0' }, 400);
  });

  async function setCapacity(
    user: TestUser,
    target: TestUser,
    capacity: number | null | string,
    status = 200,
  ) {
    const res = await request(app.getHttpServer())
      .put(`/api/v1/reports/workload/${target.id}/capacity`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch')
      .send({ capacity })
      .expect(status);
    return res.body as JobCapacityResponse;
  }

  async function load(user: TestUser, people: TestUser[], status = 200) {
    const res = await request(app.getHttpServer())
      .get('/api/v1/reports/workload/assignees')
      .query({ userIds: people.map((p) => p.id) })
      .set('Cookie', await sessionFor(user))
      .expect(status);
    return res.body as AssigneeLoadResponse;
  }

  describe('capacity per person (T-2070)', () => {
    afterAll(async () => {
      await prisma.user.updateMany({
        where: { id: { in: [fx.busy.id, fx.light.id] } },
        data: { jobCapacity: null },
      });
    });

    it('only the Owner or a Manager sets it, for someone they may assign', async () => {
      await setCapacity(fx.tl, fx.light, 3, 403);
      await setCapacity(fx.accounts, fx.light, 3, 403);
      await setCapacity(fx.manager, fx.outsider, 3, 404);
      await setCapacity(fx.manager, fx.light, 0, 400);
      await setCapacity(fx.manager, fx.light, 51, 400);
      await setCapacity(fx.manager, fx.light, '2', 400);
    });

    it('workload measures each person against their own capacity, audited once per change', async () => {
      expect(await setCapacity(fx.manager, fx.light, 1)).toEqual({
        userId: fx.light.id,
        capacity: 1,
        ownCapacity: 1,
      });
      await setCapacity(fx.manager, fx.light, 1);
      await setCapacity(fx.boss, fx.busy, 20);
      const body = await workload(fx.boss);
      expect(body.capacity).toBe(RECRUITER_JOB_CAPACITY);
      expect(rowOf(body, fx.light)).toMatchObject({
        capacity: 1,
        ownCapacity: 1,
        loadPercent: 100,
        level: 'FULL',
      });
      expect(rowOf(body, fx.busy)).toMatchObject({
        capacity: 20,
        level: 'AVAILABLE',
      });
      expect(rowOf(body, fx.recruiter)).toMatchObject({
        capacity: RECRUITER_JOB_CAPACITY,
        ownCapacity: null,
        level: 'OVER',
      });
      expect(body.overCapacity).toBe(1);
      const changes = await prisma.jobCapacityChange.findMany({
        where: { userId: fx.light.id },
      });
      expect(changes).toMatchObject([
        { fromCapacity: null, toCapacity: 1, changedById: fx.manager.id },
      ]);
      expect(await setCapacity(fx.boss, fx.busy, null)).toMatchObject({
        capacity: RECRUITER_JOB_CAPACITY,
        ownCapacity: null,
      });
      expect((await workload(fx.boss)).overCapacity).toBe(2);
    });

    it("the assign picker's lookup gives the whole load of people the caller may assign", async () => {
      const body = await load(fx.manager, [fx.light, fx.outsider, fx.busy]);
      expect(body.items).toEqual([
        { userId: fx.light.id, openJobs: 1, capacity: 1, level: 'FULL' },
        {
          userId: fx.busy.id,
          openJobs: RECRUITER_JOB_CAPACITY + 2,
          capacity: RECRUITER_JOB_CAPACITY,
          level: 'OVER',
        },
      ]);
      const team = await load(fx.otherTl, [fx.busy, fx.outsider]);
      expect(team.items.map((r) => r.userId)).toEqual([fx.outsider.id]);
      await load(fx.busy, [fx.light], 403);
    });
  });
});
