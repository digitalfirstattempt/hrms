import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

describe('Employee deployments (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());

  /** `.then((r) => r.expect(200))`: signs in first, wrapped because a supertest request is a thenable. */
  type Pending = { expect: (status: number) => request.Test };
  const pending = (test: request.Test): Pending => ({
    expect: (status) => test.expect(status),
  });

  async function call(
    method: 'get' | 'post' | 'patch',
    user: TestUser,
    path: string,
    body?: object,
  ): Promise<Pending> {
    const cookie = await sessionFor(user);
    const test = http()[method](`/api/v1${path}`).set('Cookie', cookie);
    if (method === 'get') return pending(test);
    return pending(test.set('X-Requested-With', 'fetch').send(body ?? {}));
  }
  const get = (user: TestUser, path: string) => call('get', user, path);
  const post = (user: TestUser, path: string, body?: object) =>
    call('post', user, path, body);
  const patch = (user: TestUser, path: string, body?: object) =>
    call('patch', user, path, body);

  async function org() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const otherManager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const recruiter = await createDeepa('RECRUITER', tl.id);
    return { boss, manager, otherManager, tl, accounts, recruiter };
  }

  async function seedClient(manager: TestUser) {
    return prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
        managerId: manager.id,
        createdById: manager.id,
      },
      select: { id: true, code: true, name: true },
    });
  }

  const body = (userId: string, clientId: string, extra: object = {}) => ({
    userId,
    clientId,
    site: 'Pune plant',
    startsOn: '2026-11-01',
    ...extra,
  });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const owned = {
      OR: [{ managerId: { in: userIds } }, { createdById: { in: userIds } }],
    };
    await prisma.employeeDeploymentChange.deleteMany({
      where: { deployment: { client: owned } },
    });
    await prisma.employeeDeployment.deleteMany({ where: { client: owned } });
    await prisma.clientAgreement.deleteMany({ where: { client: owned } });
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

  it('a Manager deploys an employee to their client, trimmed and audited; Owner and Accounts read it', async () => {
    const { boss, manager, accounts, recruiter } = await org();
    const client = await seedClient(manager);

    const created = await post(
      manager,
      '/deployments',
      body(recruiter.id, client.id, {
        site: '  Pune plant ',
        branch: ' Hinjewadi ',
        department: '',
        note: 'Night shift',
      }),
    ).then((r) => r.expect(201));
    expect(created.body).toMatchObject({
      employee: { id: recruiter.id },
      client: { id: client.id, name: client.name },
      agreement: null,
      site: 'Pune plant',
      branch: 'Hinjewadi',
      department: null,
      startsOn: '2026-11-01',
      endsOn: null,
      status: 'ACTIVE',
      note: 'Night shift',
    });

    for (const user of [manager, boss, accounts]) {
      const list = await get(user, `/deployments?clientId=${client.id}`).then(
        (r) => r.expect(200),
      );
      expect(list.body.items.map((d: { id: string }) => d.id)).toEqual([
        created.body.id,
      ]);
    }
    const byEmployee = await get(
      boss,
      `/deployments?userId=${recruiter.id}&status=ACTIVE&q=hinje`,
    ).then((r) => r.expect(200));
    expect(byEmployee.body.total).toBe(1);

    const log = await prisma.employeeDeploymentChange.findMany({
      where: { deploymentId: created.body.id },
    });
    expect(log).toEqual([
      expect.objectContaining({
        fromStatus: null,
        toStatus: 'ACTIVE',
        changedById: manager.id,
      }),
    ]);
  });

  it('data scope: another Manager gets 404 and an empty list; TL and Recruiter get 403; Accounts cannot write', async () => {
    const { boss, manager, otherManager, tl, accounts, recruiter } =
      await org();
    const client = await seedClient(manager);
    const row = await post(
      boss,
      '/deployments',
      body(recruiter.id, client.id),
    ).then((r) => r.expect(201));

    await post(otherManager, '/deployments', body(tl.id, client.id)).then((r) =>
      r.expect(404),
    );
    await patch(otherManager, `/deployments/${row.body.id}`, {
      site: 'Elsewhere',
    }).then((r) => r.expect(404));
    const theirs = await get(
      otherManager,
      `/deployments?clientId=${client.id}`,
    ).then((r) => r.expect(200));
    expect(theirs.body.total).toBe(0);

    for (const user of [tl, recruiter]) {
      await get(user, '/deployments').then((r) => r.expect(403));
    }
    await post(accounts, '/deployments', body(tl.id, client.id)).then((r) =>
      r.expect(403),
    );
    await patch(accounts, `/deployments/${row.body.id}`, {
      site: 'Elsewhere',
    }).then((r) => r.expect(403));
  });

  it('an employee has one active deployment; on hold frees the slot, resuming is refused while another is active', async () => {
    const { manager, recruiter } = await org();
    const client = await seedClient(manager);
    const first = await post(
      manager,
      '/deployments',
      body(recruiter.id, client.id),
    ).then((r) => r.expect(201));
    await post(
      manager,
      '/deployments',
      body(recruiter.id, client.id, { site: 'Mumbai' }),
    ).then((r) => r.expect(409));

    await patch(manager, `/deployments/${first.body.id}`, {
      status: 'ON_HOLD',
    }).then((r) => r.expect(200));
    const second = await post(
      manager,
      '/deployments',
      body(recruiter.id, client.id, { site: 'Mumbai' }),
    ).then((r) => r.expect(201));
    await patch(manager, `/deployments/${first.body.id}`, {
      status: 'ACTIVE',
    }).then((r) => r.expect(409));

    const log = await prisma.employeeDeploymentChange.findMany({
      where: { deploymentId: first.body.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(log.map((c) => [c.fromStatus, c.toStatus])).toEqual([
      [null, 'ACTIVE'],
      ['ACTIVE', 'ON_HOLD'],
    ]);
    expect(second.body.status).toBe('ACTIVE');
  });

  it('ending sets today when no date is given, an explicit date is kept, and an ended deployment is final', async () => {
    const { manager, recruiter, tl } = await org();
    const client = await seedClient(manager);
    const a = await post(
      manager,
      '/deployments',
      body(recruiter.id, client.id),
    ).then((r) => r.expect(201));
    const ended = await patch(manager, `/deployments/${a.body.id}`, {
      status: 'ENDED',
    }).then((r) => r.expect(200));
    expect(ended.body.status).toBe('ENDED');
    expect(ended.body.endsOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    await patch(manager, `/deployments/${a.body.id}`, {
      site: 'Other',
    }).then((r) => r.expect(409));

    const b = await post(manager, '/deployments', body(tl.id, client.id)).then(
      (r) => r.expect(201),
    );
    const withDate = await patch(manager, `/deployments/${b.body.id}`, {
      status: 'ENDED',
      endsOn: '2026-12-31',
    }).then((r) => r.expect(200));
    expect(withDate.body.endsOn).toBe('2026-12-31');
  });

  it('validates dates, the contract and the employee', async () => {
    const { manager, otherManager, recruiter, tl } = await org();
    const client = await seedClient(manager);
    const other = await seedClient(otherManager);
    const agreement = await prisma.clientAgreement.create({
      data: {
        clientId: client.id,
        kind: 'MSA',
        title: 'MSA 2026',
        effectiveOn: new Date('2026-04-01T00:00:00.000Z'),
      },
      select: { id: true },
    });
    const foreign = await prisma.clientAgreement.create({
      data: {
        clientId: other.id,
        kind: 'MSA',
        title: 'Other MSA',
        effectiveOn: new Date('2026-04-01T00:00:00.000Z'),
      },
      select: { id: true },
    });

    await post(
      manager,
      '/deployments',
      body(recruiter.id, client.id, { endsOn: '2026-10-31' }),
    ).then((r) => r.expect(400));
    await post(
      manager,
      '/deployments',
      body(recruiter.id, client.id, { startsOn: '2026-02-31' }),
    ).then((r) => r.expect(400));
    await post(
      manager,
      '/deployments',
      body(recruiter.id, client.id, { status: 'ENDED' }),
    ).then((r) => r.expect(400));
    await post(
      manager,
      '/deployments',
      body(recruiter.id, client.id, { agreementId: foreign.id }),
    ).then((r) => r.expect(404));
    await post(manager, '/deployments', body(randomUUID(), client.id)).then(
      (r) => r.expect(404),
    );

    const archived = await createDeepa('RECRUITER', tl.id);
    await prisma.user.update({
      where: { id: archived.id },
      data: { archivedAt: new Date() },
    });
    await post(manager, '/deployments', body(archived.id, client.id)).then(
      (r) => r.expect(404),
    );

    const ok = await post(
      manager,
      '/deployments',
      body(recruiter.id, client.id, { agreementId: agreement.id }),
    ).then((r) => r.expect(201));
    expect(ok.body.agreement).toEqual({ id: agreement.id, title: 'MSA 2026' });
    await patch(manager, `/deployments/${ok.body.id}`, {
      endsOn: '2026-10-01',
    }).then((r) => r.expect(400));
    const cleared = await patch(manager, `/deployments/${ok.body.id}`, {
      agreementId: null,
      branch: 'Baner',
    }).then((r) => r.expect(200));
    expect(cleared.body).toMatchObject({ agreement: null, branch: 'Baner' });
    await patch(manager, `/deployments/${ok.body.id}`, {
      site: null,
    }).then((r) => r.expect(400));
  });

  it('an archived client takes no new deployment', async () => {
    const { manager, recruiter } = await org();
    const client = await seedClient(manager);
    await prisma.client.update({
      where: { id: client.id },
      data: { archivedAt: new Date() },
    });
    await post(manager, '/deployments', body(recruiter.id, client.id)).then(
      (r) => r.expect(404),
    );
  });
});
