import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { ClientCoversService } from './../src/clients/client-covers.service.js';
import { addDays, indiaDay } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

/**
 * Client-manager cover (T-1901, D-2301). Acceptance: a client cover ends on its date, and the covered-in and the
 * covered person are told when it starts and when it ends.
 */
describe('Client covers (e2e, T-1901)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let covers: ClientCoversService;
  const clientIds: string[] = [];
  const http = () => request(app.getHttpServer());
  const today = () => indiaDay(new Date());
  const day = (n: number) => new Date(Date.now() + n * 86_400_000);

  /** An Owner, two Managers and a TL; one client run by `manager`. */
  async function setup() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const other = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa Looms',
        managerId: manager.id,
        createdById: manager.id,
      },
      select: { id: true },
    });
    clientIds.push(client.id);
    return {
      boss,
      manager,
      other,
      tl,
      clientId: client.id,
      cookie: await sessionFor(manager),
    };
  }

  const post = (cookie: string, url: string, body: object = {}) =>
    http()
      .post(`/api/v1${url}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  const managerOf = async (clientId: string) =>
    (
      await prisma.client.findUniqueOrThrow({
        where: { id: clientId },
        select: { managerId: true },
      })
    ).managerId;

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    covers = app.get(ClientCoversService);
  });

  afterAll(async () => {
    const where = { clientId: { in: clientIds } };
    await prisma.clientCover.deleteMany({ where });
    await prisma.clientChange.deleteMany({ where });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('a cover starting today hands the client over at once and back the day after its end date, audited and told', async () => {
    const s = await setup();
    const res = await post(s.cookie, `/clients/${s.clientId}/covers`, {
      toUserId: s.other.id,
      startsOn: today(),
      endsOn: addDays(today(), 2),
    }).expect(201);
    expect(res.body).toMatchObject({
      status: 'ACTIVE',
      fromUser: { id: s.manager.id },
      toUser: { id: s.other.id },
    });
    expect(await managerOf(s.clientId)).toBe(s.other.id);
    // The covering Manager reaches the client, the away Manager does not.
    await http()
      .get(`/api/v1/clients/${s.clientId}`)
      .set('Cookie', await sessionFor(s.other))
      .expect(200);
    await http()
      .get(`/api/v1/clients/${s.clientId}`)
      .set('Cookie', s.cookie)
      .expect(404);

    await covers.processDue(day(2));
    expect(await managerOf(s.clientId)).toBe(s.other.id);
    await covers.processDue(day(3));
    expect(await managerOf(s.clientId)).toBe(s.manager.id);
    const cover = await prisma.clientCover.findFirstOrThrow({
      where: { clientId: s.clientId },
    });
    expect(cover.status).toBe('ENDED');

    const changes = await prisma.clientChange.findMany({
      where: { clientId: s.clientId },
      orderBy: { createdAt: 'asc' },
    });
    expect(changes.map((c) => `${c.fromManagerId}>${c.toManagerId}`)).toEqual([
      `${s.manager.id}>${s.other.id}`,
      `${s.other.id}>${s.manager.id}`,
    ]);
    expect(changes.every((c) => c.changedById === s.manager.id)).toBe(true);

    const notices = await prisma.notification.findMany({
      where: { kind: 'CLIENT_COVER', clientId: s.clientId },
      select: { userId: true, documentKey: true, message: true },
    });
    expect(notices.map((n) => `${n.documentKey}=${n.userId}`).sort()).toEqual(
      [
        `client-cover:${cover.id}:started=${s.other.id}`,
        `client-cover:${cover.id}:started=${s.manager.id}`,
        `client-cover:${cover.id}:ended=${s.other.id}`,
        `client-cover:${cover.id}:ended=${s.manager.id}`,
      ].sort(),
    );
    expect(
      notices.find(
        (n) => n.documentKey?.endsWith(':ended') && n.userId === s.manager.id,
      )?.message,
    ).toContain('on the client Deepa Looms has ended. It is back with you.');
  });

  it('a later cover waits, starts on its date, and either person or the Owner may end it early', async () => {
    const s = await setup();
    const res = await post(s.cookie, `/clients/${s.clientId}/covers`, {
      toUserId: s.other.id,
      startsOn: addDays(today(), 2),
      endsOn: addDays(today(), 6),
    }).expect(201);
    expect(res.body.status).toBe('PENDING');
    expect(await managerOf(s.clientId)).toBe(s.manager.id);
    await covers.processDue(day(2));
    expect(await managerOf(s.clientId)).toBe(s.other.id);
    // The away Manager still lists the covers and ends it.
    const list = await http()
      .get(`/api/v1/clients/${s.clientId}/covers`)
      .set('Cookie', s.cookie)
      .expect(200);
    expect(list.body.items.map((c: { status: string }) => c.status)).toEqual([
      'ACTIVE',
    ]);
    const done = await post(
      s.cookie,
      `/clients/${s.clientId}/covers/${res.body.id}/cancel`,
    ).expect(200);
    expect(done.body.status).toBe('CANCELLED');
    expect(await managerOf(s.clientId)).toBe(s.manager.id);
    await post(
      await sessionFor(s.boss),
      `/clients/${s.clientId}/covers/${res.body.id}/cancel`,
    ).expect(409);
    expect(
      await prisma.notification.count({
        where: { kind: 'CLIENT_COVER', clientId: s.clientId },
      }),
    ).toBe(4);
  });

  it('a cover is cancelled at start when the client changed hands meanwhile, and nobody is told', async () => {
    const s = await setup();
    const res = await post(s.cookie, `/clients/${s.clientId}/covers`, {
      toUserId: s.other.id,
      startsOn: addDays(today(), 1),
      endsOn: addDays(today(), 2),
    }).expect(201);
    await prisma.client.update({
      where: { id: s.clientId },
      data: { managerId: s.boss.id },
    });
    await covers.processDue(day(1));
    expect(await managerOf(s.clientId)).toBe(s.boss.id);
    const cover = await prisma.clientCover.findUniqueOrThrow({
      where: { id: res.body.id },
    });
    expect(cover.status).toBe('CANCELLED');
    expect(
      await prisma.notification.count({
        where: { kind: 'CLIENT_COVER', clientId: s.clientId },
      }),
    ).toBe(0);
  });

  it('refuses bad dates, the manager themselves, a second cover, and non-managers', async () => {
    const s = await setup();
    const url = `/clients/${s.clientId}/covers`;
    await post(s.cookie, url, {
      toUserId: s.other.id,
      startsOn: addDays(today(), -1),
      endsOn: today(),
    }).expect(400);
    await post(s.cookie, url, {
      toUserId: s.other.id,
      startsOn: addDays(today(), 3),
      endsOn: addDays(today(), 1),
    }).expect(400);
    await post(s.cookie, url, {
      toUserId: s.manager.id,
      startsOn: today(),
      endsOn: today(),
    }).expect(400);
    await post(s.cookie, url, {
      toUserId: s.tl.id,
      startsOn: today(),
      endsOn: today(),
    }).expect(400);
    const body = {
      toUserId: s.other.id,
      startsOn: addDays(today(), 1),
      endsOn: addDays(today(), 2),
    };
    await post(s.cookie, url, body).expect(201);
    await post(s.cookie, url, body).expect(409);
    await post(await sessionFor(s.tl), url, body).expect(403);
    // Another Manager may not set up a cover on a client they do not run.
    await post(await sessionFor(s.other), url, body).expect(404);
    await http()
      .get(`/api/v1/clients/${s.clientId}/covers`)
      .set('Cookie', await sessionFor(s.tl))
      .expect(403);
  });
});
