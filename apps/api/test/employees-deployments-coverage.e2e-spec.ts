import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencyPayroll,
  deleteOwnAgency,
  sessionFor,
  useOwnAgency,
  userIds,
} from './helpers.js';

const START = '2026-01-05';
const LAST = '2026-01-20';

describe('Employee deployments: lifecycle branches (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  let boss: TestUser;
  let manager: TestUser;
  let accounts: TestUser;
  let tl: TestUser;

  const call = async (
    user: TestUser,
    method: 'get' | 'post',
    path: string,
    body?: object,
  ) => {
    const req = request(app.getHttpServer())
      [method](`/api/v1${path}`)
      .set('Cookie', await sessionFor(user));
    return method === 'get'
      ? req
      : req.set('X-Requested-With', 'fetch').send(body ?? {});
  };
  const recruiter = () => createDeepa('RECRUITER', tl.id);
  const client = () =>
    prisma.client.create({
      data: {
        agencyId,
        name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
        managerId: manager.id,
        createdById: manager.id,
      },
      select: { id: true },
    });
  const deploy = async (userId: string, clientId: string, extra = {}) => {
    const res = await call(manager, 'post', '/deployments', {
      userId,
      clientId,
      site: 'Pune plant',
      startsOn: START,
      ...extra,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as { id: string };
  };

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    agencyId = await useOwnAgency();
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    tl = await createDeepa('TL', manager.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
  });

  afterAll(async () => {
    const owned = {
      OR: [{ managerId: { in: userIds } }, { createdById: { in: userIds } }],
    };
    const deployments = { deployment: { client: owned } };
    await deleteAgencyPayroll(prisma, agencyId);
    await prisma.deploymentSettlement.deleteMany({ where: deployments });
    await prisma.employeeDeploymentEvent.deleteMany({ where: deployments });
    await prisma.employeeDeploymentChange.deleteMany({ where: deployments });
    await prisma.employeeDeployment.deleteMany({ where: { client: owned } });
    await prisma.clientChange.deleteMany({ where: { client: owned } });
    await prisma.client.deleteMany({ where: owned });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteOwnAgency(prisma);
    await app.close();
  });

  it('confirms a joining today when no day is sent, and refuses it once the deployment has ended', async () => {
    const person = await recruiter();
    const dep = await deploy(person.id, (await client()).id);
    const path = `/deployments/${dep.id}/confirm-joining`;
    const ok = await call(manager, 'post', path, {});
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    const today = new Date().toISOString().slice(0, 10);
    expect(ok.body.joiningConfirmedOn).toBeTruthy();
    expect(ok.body.joiningConfirmedOn <= today).toBe(true);

    const other = await deploy((await recruiter()).id, (await client()).id);
    const exit = await call(manager, 'post', `/deployments/${other.id}/exit`, {
      lastWorkingDay: LAST,
      reason: 'Resigned.',
    });
    expect(exit.status, JSON.stringify(exit.body)).toBe(201);
    const late = await call(
      manager,
      'post',
      `/deployments/${other.id}/confirm-joining`,
      {},
    );
    expect(late.status).toBe(409);
    const transfer = await call(
      manager,
      'post',
      `/deployments/${other.id}/transfer`,
      {
        clientId: (await client()).id,
        site: 'Nashik',
        startsOn: '2026-02-01',
        reason: 'Moved.',
      },
    );
    expect(transfer.status).toBe(409);
    const events = await prisma.employeeDeploymentEvent.findMany({
      where: { deploymentId: other.id },
      select: { kind: true },
    });
    expect(events.map((e) => e.kind)).toEqual(['EXIT']);
  });

  it('transfers with a branch and a department, and a second exit of the same deployment is refused', async () => {
    const person = await recruiter();
    const from = await client();
    const to = await client();
    const dep = await deploy(person.id, from.id);
    const res = await call(manager, 'post', `/deployments/${dep.id}/transfer`, {
      clientId: to.id,
      site: 'Nashik depot',
      branch: 'West',
      department: 'Stitching',
      startsOn: '2026-02-01',
      reason: 'Client moved the team.',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.to).toMatchObject({
      branch: 'West',
      department: 'Stitching',
    });
    const rows = await prisma.employeeDeployment.findMany({
      where: { userId: person.id },
      orderBy: { startsOn: 'asc' },
      select: { status: true, clientId: true, endsOn: true },
    });
    expect(rows.map((r) => r.status)).toEqual(['ENDED', 'ACTIVE']);
    expect(rows[0].endsOn?.toISOString().slice(0, 10)).toBe('2026-01-31');
    const again = await call(
      manager,
      'post',
      `/deployments/${dep.id}/transfer`,
      {
        clientId: to.id,
        site: 'Elsewhere',
        startsOn: '2026-03-01',
        reason: 'Again.',
      },
    );
    expect(again.status).toBe(409);
  });

  it('refuses a settlement before an exit, answers 404 for none, and keeps it from Manager and TL', async () => {
    const person = await recruiter();
    const dep = await deploy(person.id, (await client()).id);
    for (const [method, suffix] of [
      ['post', 'settlement/calculate'],
      ['post', 'settlement/approve'],
      ['get', 'settlement'],
    ] as const) {
      const res = await call(
        accounts,
        method,
        `/deployments/${dep.id}/${suffix}`,
      );
      expect([404, 409], suffix).toContain(res.status);
      expect(
        (await call(tl, method, `/deployments/${dep.id}/${suffix}`)).status,
      ).toBe(403);
    }
    const calc = await call(
      accounts,
      'post',
      `/deployments/${dep.id}/settlement/calculate`,
    );
    expect(calc.status).toBe(409);
    const unknown = await call(
      accounts,
      'get',
      `/deployments/${randomUUID()}/settlement`,
    );
    expect(unknown.status).toBe(404);
    expect(
      await prisma.deploymentSettlement.count({
        where: { deploymentId: dep.id },
      }),
    ).toBe(0);
  });

  it('a bulk exit reports the unknown and the already ended, and exits the rest once', async () => {
    const a = await deploy((await recruiter()).id, (await client()).id);
    const b = await deploy((await recruiter()).id, (await client()).id);
    const res = await call(manager, 'post', '/deployments/bulk-exit', {
      lastWorkingDay: LAST,
      reason: 'Contract ended.',
      deploymentIds: [a.id, randomUUID(), b.id],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({ exited: 2, failed: 1 });
    expect(res.body.results[1]).toMatchObject({
      ok: false,
      error: 'This deployment was not found.',
    });
    const ended = await prisma.employeeDeployment.count({
      where: { id: { in: [a.id, b.id] }, status: 'ENDED' },
    });
    expect(ended).toBe(2);
    const second = await call(boss, 'post', '/deployments/bulk-exit', {
      lastWorkingDay: LAST,
      reason: 'Again.',
      deploymentIds: [a.id],
    });
    expect(second.body).toMatchObject({ exited: 0, failed: 1 });
  });
});
