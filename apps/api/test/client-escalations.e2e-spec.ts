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

describe('Client escalations (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());

  /**
   * `get(...)` and `post(...)` resolve to `{ expect }`, used as `.then((r) => r.expect(200))`: they
   * sign in first, and a supertest request is itself a thenable, so it is wrapped.
   */
  type Pending = { expect: (status: number | (() => void)) => request.Test };
  const pending = (test: request.Test): Pending => ({
    expect: (status) => test.expect(status as number),
  });

  async function get(user: TestUser, path: string): Promise<Pending> {
    const cookie = await sessionFor(user);
    return pending(http().get(`/api/v1${path}`).set('Cookie', cookie));
  }

  async function post(
    user: TestUser,
    path: string,
    body: object = {},
  ): Promise<Pending> {
    const cookie = await sessionFor(user);
    return pending(
      http()
        .post(`/api/v1${path}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(body),
    );
  }

  /** Any status, for a call whose outcome the test inspects. */
  const anyStatus = () => undefined;

  /** An Owner, two Managers, and a TL, an Accounts user and a Recruiter under the first. */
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

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const owned = {
      OR: [{ managerId: { in: userIds } }, { createdById: { in: userIds } }],
    };
    const escalations = { escalation: { client: owned } };
    await prisma.clientEscalationChange.deleteMany({ where: escalations });
    await prisma.clientEscalation.deleteMany({ where: { client: owned } });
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

  it('a Manager flags an escalation, it lists as open for them and the Owner, and the raise is audited', async () => {
    const { boss, manager } = await org();
    const client = await seedClient(manager);

    const raised = await post(manager, `/clients/${client.id}/escalations`, {
      note: '  Two joiners did not report.  ',
    }).then((r) => r.expect(201));
    expect(raised.body).toMatchObject({
      status: 'OPEN',
      note: 'Two joiners did not report.',
      client: { id: client.id, name: client.name },
      raisedBy: { id: manager.id },
      resolvedBy: null,
      resolvedAt: null,
      resolutionNote: null,
    });

    for (const user of [manager, boss]) {
      const own = await get(
        user,
        `/clients/${client.id}/escalations?status=OPEN`,
      ).then((r) => r.expect(200));
      expect(own.body.items.map((e: { id: string }) => e.id)).toEqual([
        raised.body.id,
      ]);
      const all = await get(
        user,
        '/client-escalations?status=OPEN&pageSize=100',
      ).then((r) => r.expect(200));
      expect(all.body.items.map((e: { id: string }) => e.id)).toContain(
        raised.body.id,
      );
    }

    const log = await prisma.clientEscalationChange.findMany({
      where: { escalationId: raised.body.id },
    });
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      fromStatus: null,
      toStatus: 'OPEN',
      note: 'Two joiners did not report.',
      changedById: manager.id,
    });
  });

  it('resolving needs a note, closes the escalation once, and is audited', async () => {
    const { boss, manager } = await org();
    const client = await seedClient(manager);
    const raised = await post(manager, `/clients/${client.id}/escalations`, {
      note: 'Payment dispute.',
    }).then((r) => r.expect(201));
    const path = `/clients/${client.id}/escalations/${raised.body.id}/resolve`;

    await post(manager, path, { note: '   ' }).then((r) => r.expect(400));
    await post(manager, path, {}).then((r) => r.expect(400));

    const resolved = await post(boss, path, { note: 'Settled by call.' }).then(
      (r) => r.expect(200),
    );
    expect(resolved.body).toMatchObject({
      status: 'RESOLVED',
      resolutionNote: 'Settled by call.',
      resolvedBy: { id: boss.id },
    });
    expect(resolved.body.resolvedAt).toEqual(expect.any(String));

    await post(manager, path, { note: 'Again.' }).then((r) => r.expect(409));

    const open = await get(
      manager,
      `/clients/${client.id}/escalations?status=OPEN`,
    ).then((r) => r.expect(200));
    expect(open.body.total).toBe(0);
    const both = await get(manager, `/clients/${client.id}/escalations`).then(
      (r) => r.expect(200),
    );
    expect(both.body.total).toBe(1);

    const log = await prisma.clientEscalationChange.findMany({
      where: { escalationId: raised.body.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(log.map((l) => [l.fromStatus, l.toStatus, l.changedById])).toEqual([
      [null, 'OPEN', manager.id],
      ['OPEN', 'RESOLVED', boss.id],
    ]);
  });

  it('two resolves at once: one wins, one is a 409, one audit row', async () => {
    const { manager } = await org();
    const client = await seedClient(manager);
    const raised = await post(manager, `/clients/${client.id}/escalations`, {
      note: 'Race.',
    }).then((r) => r.expect(201));
    const path = `/clients/${client.id}/escalations/${raised.body.id}/resolve`;

    const statuses = (
      await Promise.all([
        post(manager, path, { note: 'A' }).then((r) => r.expect(anyStatus)),
        post(manager, path, { note: 'B' }).then((r) => r.expect(anyStatus)),
      ])
    )
      .map((r) => r.status)
      .sort();
    expect(statuses).toEqual([200, 409]);
    expect(
      await prisma.clientEscalationChange.count({
        where: { escalationId: raised.body.id, toStatus: 'RESOLVED' },
      }),
    ).toBe(1);
  });

  it('scope follows client ownership: another Manager gets 404, and sees none in the cross-client list', async () => {
    const { manager, otherManager } = await org();
    const client = await seedClient(manager);
    const raised = await post(manager, `/clients/${client.id}/escalations`, {
      note: 'Mine.',
    }).then((r) => r.expect(201));

    await get(otherManager, `/clients/${client.id}/escalations`).then((r) =>
      r.expect(404),
    );
    await post(otherManager, `/clients/${client.id}/escalations`, {
      note: 'Not mine.',
    }).then((r) => r.expect(404));
    await post(
      otherManager,
      `/clients/${client.id}/escalations/${raised.body.id}/resolve`,
      { note: 'Not mine.' },
    ).then((r) => r.expect(404));
    const all = await get(
      otherManager,
      '/client-escalations?pageSize=100',
    ).then((r) => r.expect(200));
    expect(all.body.items.map((e: { id: string }) => e.id)).not.toContain(
      raised.body.id,
    );
    expect(
      await prisma.clientEscalation.findUniqueOrThrow({
        where: { id: raised.body.id },
      }),
    ).toMatchObject({ status: 'OPEN' });
  });

  it('TL, Accounts and Recruiter are refused everywhere (403)', async () => {
    const { manager, tl, accounts, recruiter } = await org();
    const client = await seedClient(manager);
    const raised = await post(manager, `/clients/${client.id}/escalations`, {
      note: 'Mine.',
    }).then((r) => r.expect(201));
    for (const user of [tl, accounts, recruiter]) {
      await get(user, `/clients/${client.id}/escalations`).then((r) =>
        r.expect(403),
      );
      await get(user, '/client-escalations').then((r) => r.expect(403));
      await post(user, `/clients/${client.id}/escalations`, {
        note: 'Nope.',
      }).then((r) => r.expect(403));
      await post(
        user,
        `/clients/${client.id}/escalations/${raised.body.id}/resolve`,
        { note: 'Nope.' },
      ).then((r) => r.expect(403));
    }
  });

  it('validates the note, the status filter and the ids', async () => {
    const { manager } = await org();
    const client = await seedClient(manager);
    const path = `/clients/${client.id}/escalations`;
    await post(manager, path, {}).then((r) => r.expect(400));
    await post(manager, path, { note: '  ' }).then((r) => r.expect(400));
    await post(manager, path, { note: 'x'.repeat(1001) }).then((r) =>
      r.expect(400),
    );
    await post(manager, path, { note: 'ok', extra: 1 }).then((r) =>
      r.expect(400),
    );
    await get(manager, `${path}?status=DONE`).then((r) => r.expect(400));
    await get(manager, '/clients/not-a-uuid/escalations').then((r) =>
      r.expect(400),
    );
    await post(manager, `${path}/${randomUUID()}/resolve`, {
      note: 'Nothing here.',
    }).then((r) => r.expect(404));
  });

  it('an archived client takes no new escalation and leaves the cross-client list, but still reads', async () => {
    const { boss, manager } = await org();
    const client = await seedClient(manager);
    const raised = await post(manager, `/clients/${client.id}/escalations`, {
      note: 'Before archive.',
    }).then((r) => r.expect(201));
    await post(manager, `/clients/${client.id}/archive`).then((r) =>
      r.expect(200),
    );

    await post(manager, `/clients/${client.id}/escalations`, {
      note: 'After archive.',
    }).then((r) => r.expect(404));
    await post(
      manager,
      `/clients/${client.id}/escalations/${raised.body.id}/resolve`,
      { note: 'After archive.' },
    ).then((r) => r.expect(404));
    const own = await get(manager, `/clients/${client.id}/escalations`).then(
      (r) => r.expect(200),
    );
    expect(own.body.total).toBe(1);
    const all = await get(boss, '/client-escalations?pageSize=100').then((r) =>
      r.expect(200),
    );
    expect(all.body.items.map((e: { id: string }) => e.id)).not.toContain(
      raised.body.id,
    );
  });
});
