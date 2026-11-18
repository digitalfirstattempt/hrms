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

describe('Client commercial terms (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());

  /** Resolves to `{ expect }`: sign in first; a supertest request is a thenable, so it is wrapped. */
  type Pending = { expect: (status: number) => request.Test };
  const pending = (test: request.Test): Pending => ({
    expect: (status) => test.expect(status),
  });

  async function get(user: TestUser, path: string): Promise<Pending> {
    const cookie = await sessionFor(user);
    return pending(http().get(`/api/v1${path}`).set('Cookie', cookie));
  }

  async function put(
    user: TestUser,
    path: string,
    body: object,
  ): Promise<Pending> {
    const cookie = await sessionFor(user);
    return pending(
      http()
        .put(`/api/v1${path}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(body),
    );
  }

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
      select: { id: true },
    });
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const owned = {
      OR: [{ managerId: { in: userIds } }, { createdById: { in: userIds } }],
    };
    await prisma.clientCommercialSnapshot.deleteMany({
      where: { client: owned },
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

  it('a new client is FLAT with version 0, and a percentage with a minimum prices and snapshots', async () => {
    const { boss, manager } = await org();
    const client = await seedClient(manager);
    const base = `/clients/${client.id}/commercial-terms`;

    const before = await get(manager, base).then((r) => r.expect(200));
    expect(before.body).toMatchObject({
      model: 'FLAT',
      feePaise: null,
      version: 0,
    });

    const saved = await put(boss, base, {
      model: 'PERCENT_OF_CTC',
      feeBasisPoints: 833,
      minFeePaise: 4000000,
      feePaise: 999,
      slabs: [{ upToCtcPaise: null, flatPaise: 1, basisPoints: null }],
    }).then((r) => r.expect(200));
    // Fields the model does not use are dropped.
    expect(saved.body).toMatchObject({
      model: 'PERCENT_OF_CTC',
      feePaise: null,
      feeBasisPoints: 833,
      minFeePaise: 4000000,
      slabs: [],
      version: 1,
    });

    const high = await get(manager, `${base}/quote?ctcPaise=100000000`).then(
      (r) => r.expect(200),
    );
    expect(high.body.feePaise).toBe(8330000);
    const low = await get(manager, `${base}/quote?ctcPaise=30000000`).then(
      (r) => r.expect(200),
    );
    expect(low.body.feePaise).toBe(4000000);

    // Saving the same terms again adds no snapshot.
    await put(boss, base, {
      model: 'PERCENT_OF_CTC',
      feeBasisPoints: 833,
      minFeePaise: 4000000,
    }).then((r) => r.expect(200));
    const history = await get(manager, `${base}/history`).then((r) =>
      r.expect(200),
    );
    expect(history.body.total).toBe(1);
    expect(history.body.items[0]).toMatchObject({
      version: 1,
      model: 'PERCENT_OF_CTC',
      changedBy: { id: boss.id },
    });
  });

  it('slab and milestone terms save, price and keep every version', async () => {
    const { boss, manager } = await org();
    const client = await seedClient(manager);
    const base = `/clients/${client.id}/commercial-terms`;

    await put(boss, base, {
      model: 'SLAB',
      slabs: [
        { upToCtcPaise: 50000000, flatPaise: 3000000, basisPoints: null },
        { upToCtcPaise: null, flatPaise: null, basisPoints: 1000 },
      ],
    }).then((r) => r.expect(200));
    const slab = await get(manager, `${base}/quote?ctcPaise=60000000`).then(
      (r) => r.expect(200),
    );
    expect(slab.body.feePaise).toBe(6000000);

    await put(boss, base, {
      model: 'MILESTONE',
      feePaise: 100001,
      milestones: [
        { label: 'On joining', afterDays: 0, shareBasisPoints: 3333 },
        { label: 'After 90 days', afterDays: 90, shareBasisPoints: 6667 },
      ],
    }).then((r) => r.expect(200));
    const ms = await get(manager, `${base}/quote?ctcPaise=1`).then((r) =>
      r.expect(200),
    );
    expect(ms.body.feePaise).toBe(100001);
    expect(
      ms.body.instalments.reduce(
        (s: number, i: { amountPaise: number }) => s + i.amountPaise,
        0,
      ),
    ).toBe(100001);

    const history = await get(manager, `${base}/history`).then((r) =>
      r.expect(200),
    );
    expect(
      history.body.items.map((i: { version: number }) => i.version),
    ).toEqual([2, 1]);
    // The older version still holds its slabs.
    expect(history.body.items[1].slabs).toHaveLength(2);
    // The client's flat amount follows the milestone fee.
    const row = await prisma.client.findUniqueOrThrow({
      where: { id: client.id },
    });
    expect(row.feePaise).toBe(100001);
  });

  it('creating a client and the client form changing the flat amount each add a snapshot', async () => {
    const { boss, manager } = await org();
    const cookie = await sessionFor(manager);
    const bossCookie = await sessionFor(boss);
    const created = await http()
      .post('/api/v1/clients')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send({
        name: `Deepa Mills ${randomUUID().slice(0, 8)}`,
        feePaise: 300000,
      })
      .expect(201);
    const id = created.body.id as string;
    await http()
      .patch(`/api/v1/clients/${id}`)
      .set('Cookie', bossCookie)
      .set('X-Requested-With', 'fetch')
      .send({ feePaise: 500000 })
      .expect(200);
    const history = await get(
      manager,
      `/clients/${id}/commercial-terms/history`,
    ).then((r) => r.expect(200));
    expect(history.body.items).toMatchObject([
      { version: 2, model: 'FLAT', feePaise: 500000 },
      { version: 1, model: 'FLAT', feePaise: 300000 },
    ]);
  });

  it('rejects terms that do not add up', async () => {
    const { boss, manager } = await org();
    const client = await seedClient(manager);
    const base = `/clients/${client.id}/commercial-terms`;
    const bad = [
      { model: 'PERCENT_OF_CTC' },
      {
        model: 'MILESTONE',
        feePaise: 100,
        milestones: [{ label: 'x', afterDays: 0, shareBasisPoints: 5000 }],
      },
      {
        model: 'SLAB',
        slabs: [{ upToCtcPaise: 5, flatPaise: 1, basisPoints: null }],
      },
      {
        model: 'SLAB',
        slabs: [{ upToCtcPaise: null, flatPaise: 1, basisPoints: 10 }],
      },
      { model: 'FLAT', feePaise: 100, minFeePaise: 5 },
      { model: 'NOPE' },
    ];
    for (const body of bad) {
      await put(boss, base, body).then((r) => r.expect(400));
    }
    await get(manager, `${base}/quote?ctcPaise=100`).then((r) => r.expect(400));
    const history = await get(manager, `${base}/history`).then((r) =>
      r.expect(200),
    );
    expect(history.body.total).toBe(0);
  });

  it('enforces roles and scope', async () => {
    const { boss, manager, otherManager, tl, accounts, recruiter } =
      await org();
    const client = await seedClient(manager);
    const base = `/clients/${client.id}/commercial-terms`;
    const body = { model: 'FLAT', feePaise: 100 };

    // A direct edit is the Owner's; the Manager asks through fee revisions (D-336).
    for (const user of [manager, otherManager, tl, accounts, recruiter]) {
      await put(user, base, body).then((r) => r.expect(403));
    }
    // No client rate for a TL or a Recruiter (T-1805, D-2170, Excel FLOW-016).
    for (const user of [tl, recruiter]) {
      await get(user, base).then((r) => r.expect(403));
      await get(user, `${base}/history`).then((r) => r.expect(403));
      await get(user, `${base}/quote?ctcPaise=100000000`).then((r) =>
        r.expect(403),
      );
    }
    for (const user of [boss, manager, accounts]) {
      await get(user, base).then((r) => r.expect(200));
      await get(user, `${base}/history`).then((r) => r.expect(200));
    }
    await get(otherManager, base).then((r) => r.expect(404));

    await prisma.client.update({
      where: { id: client.id },
      data: { archivedAt: new Date() },
    });
    await put(boss, base, body).then((r) => r.expect(404));
    await get(boss, base).then((r) => r.expect(200));
  });
});
