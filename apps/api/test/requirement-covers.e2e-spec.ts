import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import {
  createTransport,
  type SendMailOptions,
  type Transporter,
} from 'nodemailer';
import request from 'supertest';
import {
  MAIL_TRANSPORT_FACTORY,
  type MailTransportFactory,
} from './../src/mail/mail.service.js';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { RequirementCoversService } from './../src/requirements/requirement-covers.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

const MAIL_ENV = {
  SMTP_HOST: 'smtp.example.test',
  SMTP_PORT: '587',
  SMTP_USER: 'accounts@example.test',
  SMTP_PASSWORD: 'e2e-secret-password',
  MAIL_FROM: 'First Attempt <accounts@example.test>',
};

describe('Requirement covers (e2e)', () => {
  const savedEnv = new Map<string, string | undefined>();
  const sentMail: Record<string, unknown>[] = [];
  const mailFactory: MailTransportFactory = (): Transporter => {
    const json = createTransport({ jsonTransport: true });
    return {
      sendMail: async (message: SendMailOptions) => {
        const info = (await json.sendMail(message)) as unknown as {
          message: string;
        };
        sentMail.push(JSON.parse(info.message) as Record<string, unknown>);
        return info;
      },
      close: () => undefined,
    } as unknown as Transporter;
  };
  let app: INestApplication;
  let prisma: PrismaService;
  let covers: RequirementCoversService;
  const clientIds: string[] = [];
  const http = () => request(app.getHttpServer());
  const today = () => indiaDay(new Date());

  /** An Owner, a Manager, a TL and two recruiters; one requirement with `rec1` assigned. */
  async function setup() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const rec1 = await createDeepa('RECRUITER', tl.id);
    const rec2 = await createDeepa('RECRUITER', tl.id);
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa Traders',
        managerId: manager.id,
        createdById: manager.id,
      },
      select: { id: true },
    });
    clientIds.push(client.id);
    const requirement = await prisma.requirement.create({
      data: {
        clientId: client.id,
        title: 'Telecaller',
        openings: 2,
        createdById: manager.id,
      },
      select: { id: true },
    });
    await prisma.requirementAssignment.create({
      data: {
        requirementId: requirement.id,
        userId: rec1.id,
        assignedById: manager.id,
      },
    });
    return {
      boss,
      manager,
      rec1,
      rec2,
      tl,
      requirementId: requirement.id,
      cookie: await sessionFor(manager),
    };
  }

  const post = (cookie: string, url: string, body: object = {}) =>
    http()
      .post(`/api/v1${url}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  const assignedIds = async (requirementId: string) =>
    (
      await prisma.requirementAssignment.findMany({
        where: { requirementId },
        select: { userId: true },
      })
    ).map((a) => a.userId);

  beforeAll(async () => {
    for (const key of Object.keys(MAIL_ENV)) {
      savedEnv.set(key, process.env[key]);
    }
    Object.assign(process.env, MAIL_ENV);
    ({ app, prisma } = await bootApp({
      overrides: [{ provide: MAIL_TRANSPORT_FACTORY, useValue: mailFactory }],
    }));
    covers = app.get(RequirementCoversService);
  });

  afterAll(async () => {
    const where = { requirement: { clientId: { in: clientIds } } };
    await prisma.requirementReminderEmail.deleteMany({ where });
    await prisma.requirementCover.deleteMany({ where });
    await prisma.requirementAssignmentChange.deleteMany({ where });
    await prisma.requirementAssignment.deleteMany({ where });
    await prisma.requirement.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
    for (const [key, value] of savedEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('a cover starting today swaps at once, and the original comes back the day after the end date, both audited', async () => {
    const s = await setup();
    const res = await post(
      s.cookie,
      `/requirements/${s.requirementId}/covers`,
      {
        fromUserId: s.rec1.id,
        toUserId: s.rec2.id,
        startsOn: today(),
        endsOn: addDays(today(), 2),
      },
    ).expect(201);
    expect(res.body).toMatchObject({ status: 'ACTIVE' });
    expect(await assignedIds(s.requirementId)).toEqual([s.rec2.id]);

    // The assignee list reads the active covers on their own (T-2131), past any page of older ones.
    for (let i = 0; i < 3; i += 1) {
      await prisma.requirementCover.create({
        data: {
          requirementId: s.requirementId,
          fromUserId: s.rec1.id,
          toUserId: s.rec2.id,
          startsOn: toDbDate(addDays(today(), 10 + i)),
          endsOn: toDbDate(addDays(today(), 11 + i)),
          status: 'CANCELLED',
          createdById: s.manager.id,
        },
      });
    }
    const firstPage = await http()
      .get(`/api/v1/requirements/${s.requirementId}/covers?pageSize=1`)
      .set('Cookie', s.cookie)
      .expect(200);
    expect(firstPage.body.items[0].status).toBe('CANCELLED');
    const active = await http()
      .get(
        `/api/v1/requirements/${s.requirementId}/covers?status=ACTIVE&pageSize=1`,
      )
      .set('Cookie', s.cookie)
      .expect(200);
    expect(active.body).toMatchObject({ total: 1 });
    expect(active.body.items[0]).toMatchObject({ id: res.body.id });
    await http()
      .get(`/api/v1/requirements/${s.requirementId}/covers?status=SOON`)
      .set('Cookie', s.cookie)
      .expect(400);
    await prisma.requirementCover.deleteMany({
      where: { requirementId: s.requirementId, status: 'CANCELLED' },
    });

    // Still covering on the end date itself.
    await covers.processDue(new Date(Date.now() + 2 * 86_400_000));
    expect(await assignedIds(s.requirementId)).toEqual([s.rec2.id]);

    // The day after, the original is restored.
    await covers.processDue(new Date(Date.now() + 3 * 86_400_000));
    expect(await assignedIds(s.requirementId)).toEqual([s.rec1.id]);
    const cover = await prisma.requirementCover.findFirstOrThrow({
      where: { requirementId: s.requirementId },
    });
    expect(cover.status).toBe('ENDED');

    const trail = await prisma.requirementAssignmentChange.findMany({
      where: { requirementId: s.requirementId },
      orderBy: { createdAt: 'asc' },
    });
    expect(trail.map((t) => `${t.action}:${t.userId}`).sort()).toEqual(
      [
        `REMOVED:${s.rec1.id}`,
        `ASSIGNED:${s.rec2.id}`,
        `REMOVED:${s.rec2.id}`,
        `ASSIGNED:${s.rec1.id}`,
      ].sort(),
    );
    expect(trail.every((t) => t.changedById === s.manager.id)).toBe(true);

    // Both people are told when it starts and when it ends (T-1901).
    const notices = await prisma.notification.findMany({
      where: {
        kind: 'REQUIREMENT_COVER',
        documentKey: { startsWith: `requirement-cover:${cover.id}:` },
      },
      select: { userId: true, documentKey: true, message: true },
    });
    expect(notices.map((n) => `${n.documentKey}=${n.userId}`).sort()).toEqual(
      [
        `requirement-cover:${cover.id}:started=${s.rec2.id}`,
        `requirement-cover:${cover.id}:started=${s.rec1.id}`,
        `requirement-cover:${cover.id}:ended=${s.rec2.id}`,
        `requirement-cover:${cover.id}:ended=${s.rec1.id}`,
      ].sort(),
    );
    expect(
      notices.find(
        (n) => n.documentKey?.endsWith(':started') && n.userId === s.rec2.id,
      )?.message,
    ).toMatch(
      /^You cover .+ on the job Telecaller until \d{1,2} \w{3} \d{4}\.$/,
    );
    // A second tick tells nobody again.
    await covers.processDue(new Date(Date.now() + 3 * 86_400_000));
    expect(
      await prisma.notification.count({
        where: {
          documentKey: { startsWith: `requirement-cover:${cover.id}:` },
        },
      }),
    ).toBe(4);
  });

  it('a cover starting later waits, then starts on its date', async () => {
    const s = await setup();
    const startsOn = addDays(today(), 2);
    const res = await post(
      s.cookie,
      `/requirements/${s.requirementId}/covers`,
      {
        fromUserId: s.rec1.id,
        toUserId: s.rec2.id,
        startsOn,
        endsOn: addDays(startsOn, 3),
      },
    ).expect(201);
    expect(res.body.status).toBe('PENDING');
    expect(await assignedIds(s.requirementId)).toEqual([s.rec1.id]);
    await covers.processDue(new Date(Date.now() + 2 * 86_400_000));
    expect(await assignedIds(s.requirementId)).toEqual([s.rec2.id]);
  });

  it('cancelling a running cover hands the work back at once', async () => {
    const s = await setup();
    const res = await post(
      s.cookie,
      `/requirements/${s.requirementId}/covers`,
      {
        fromUserId: s.rec1.id,
        toUserId: s.rec2.id,
        startsOn: today(),
        endsOn: addDays(today(), 5),
      },
    ).expect(201);
    const done = await post(
      s.cookie,
      `/requirements/${s.requirementId}/covers/${res.body.id}/cancel`,
    ).expect(200);
    expect(done.body.status).toBe('CANCELLED');
    expect(await assignedIds(s.requirementId)).toEqual([s.rec1.id]);
    await post(
      s.cookie,
      `/requirements/${s.requirementId}/covers/${res.body.id}/cancel`,
    ).expect(409);
    const list = await http()
      .get(`/api/v1/requirements/${s.requirementId}/covers`)
      .set('Cookie', s.cookie)
      .expect(200);
    expect(list.body.total).toBe(1);
  });

  it('refuses bad dates, a person who is not assigned, and an already assigned cover', async () => {
    const s = await setup();
    const url = `/requirements/${s.requirementId}/covers`;
    const ok = { fromUserId: s.rec1.id, toUserId: s.rec2.id };
    await post(s.cookie, url, {
      ...ok,
      startsOn: addDays(today(), -1),
      endsOn: today(),
    }).expect(400);
    await post(s.cookie, url, {
      ...ok,
      startsOn: addDays(today(), 3),
      endsOn: addDays(today(), 1),
    }).expect(400);
    await post(s.cookie, url, {
      fromUserId: s.rec2.id,
      toUserId: s.rec1.id,
      startsOn: today(),
      endsOn: addDays(today(), 1),
    }).expect(400);
    await prisma.requirementAssignment.create({
      data: {
        requirementId: s.requirementId,
        userId: s.rec2.id,
        assignedById: s.manager.id,
      },
    });
    await post(s.cookie, url, {
      ...ok,
      startsOn: today(),
      endsOn: addDays(today(), 1),
    }).expect(409);
    await post(s.cookie, url, {
      fromUserId: s.tl.id,
      toUserId: s.rec2.id,
      startsOn: today(),
      endsOn: addDays(today(), 1),
    }).expect(400);
  });

  it('a Recruiter cannot set up a cover (403) and another Manager gets 404', async () => {
    const s = await setup();
    const other = await setup();
    const url = `/requirements/${s.requirementId}/covers`;
    const body = {
      fromUserId: s.rec1.id,
      toUserId: s.rec2.id,
      startsOn: today(),
      endsOn: addDays(today(), 1),
    };
    await post(await sessionFor(s.rec1), url, body).expect(403);
    await post(other.cookie, url, body).expect(404);
  });

  it('during a cover only the covered-in person reaches the requirement and its pipeline, and the original gets access back at the end (T-1731)', async () => {
    const s = await setup();
    const rec1Cookie = await sessionFor(s.rec1);
    const rec2Cookie = await sessionFor(s.rec2);
    const get = (cookie: string, path: string) =>
      http()
        .get(`/api/v1/requirements/${s.requirementId}${path}`)
        .set('Cookie', cookie);
    await get(rec1Cookie, '').expect(200);
    await get(rec2Cookie, '').expect(404);

    await post(s.cookie, `/requirements/${s.requirementId}/covers`, {
      fromUserId: s.rec1.id,
      toUserId: s.rec2.id,
      startsOn: today(),
      endsOn: addDays(today(), 1),
    }).expect(201);
    await get(rec2Cookie, '').expect(200);
    await get(rec2Cookie, '/pipeline').expect(200);
    await get(rec1Cookie, '').expect(404);
    await get(rec1Cookie, '/pipeline').expect(404);

    await covers.processDue(new Date(Date.now() + 2 * 86_400_000));
    await get(rec1Cookie, '').expect(200);
    await get(rec1Cookie, '/pipeline').expect(200);
    await get(rec2Cookie, '').expect(404);
    await get(rec2Cookie, '/pipeline').expect(404);
  });

  it('a Manager and the Owner can cancel a cover, a Team Lead cannot (T-1731)', async () => {
    const s = await setup();
    const url = `/requirements/${s.requirementId}/covers`;
    const body = {
      fromUserId: s.rec1.id,
      toUserId: s.rec2.id,
      startsOn: addDays(today(), 3),
      endsOn: addDays(today(), 4),
    };
    const made = await post(s.cookie, url, body).expect(201);
    const id = (made.body as { id: string }).id;
    await post(await sessionFor(s.tl), `${url}/${id}/cancel`).expect(403);
    const done = await post(s.cookie, `${url}/${id}/cancel`).expect(200);
    expect((done.body as { status: string }).status).toBe('CANCELLED');
    const again = await post(s.cookie, url, body).expect(201);
    const ownerCookie = await sessionFor(s.boss);
    const byOwner = await post(
      ownerCookie,
      `${url}/${(again.body as { id: string }).id}/cancel`,
    ).expect(200);
    expect((byOwner.body as { status: string }).status).toBe('CANCELLED');
  });

  it('a Team Lead cannot create or cancel a cover (403), a Manager can (T-1731)', async () => {
    const s = await setup();
    const url = `/requirements/${s.requirementId}/covers`;
    const body = {
      fromUserId: s.rec1.id,
      toUserId: s.rec2.id,
      startsOn: today(),
      endsOn: addDays(today(), 1),
    };
    const tlCookie = await sessionFor(s.tl);
    await post(tlCookie, url, body).expect(403);
    const made = await post(s.cookie, url, body).expect(201);
    await post(
      tlCookie,
      `${url}/${(made.body as { id: string }).id}/cancel`,
      {},
    ).expect(403);
  });

  it('a cover has no length cap: a 200-day cover is accepted (D-1768, Excel FLOW-052)', async () => {
    const s = await setup();
    const res = await post(
      s.cookie,
      `/requirements/${s.requirementId}/covers`,
      {
        fromUserId: s.rec1.id,
        toUserId: s.rec2.id,
        startsOn: today(),
        endsOn: addDays(today(), 200),
      },
    ).expect(201);
    expect(res.body.status).toBe('ACTIVE');
  });

  it('only the person assigned now sends the reminder: the covered-in person can, the original and an unassigned Owner cannot (T-1768)', async () => {
    const s = await setup();
    await prisma.requirementAssignment.create({
      data: {
        requirementId: s.requirementId,
        userId: s.tl.id,
        assignedById: s.manager.id,
      },
    });
    const url = `/requirements/${s.requirementId}/email-reminder`;
    const rec1 = await sessionFor(s.rec1);
    const rec2 = await sessionFor(s.rec2);
    await post(rec2, url).expect(404);
    await post(s.cookie, url).expect(403);
    await post(await sessionFor(s.boss), url).expect(403);

    await post(s.cookie, `/requirements/${s.requirementId}/covers`, {
      fromUserId: s.rec1.id,
      toUserId: s.rec2.id,
      startsOn: today(),
      endsOn: addDays(today(), 1),
    }).expect(201);
    await post(rec1, url).expect(404);
    sentMail.length = 0;
    const sent = await post(rec2, url).expect(200);
    expect(sent.body).toEqual({ recipients: 2 });
    expect(sentMail).toHaveLength(1);
    expect(String(sentMail[0]!.subject)).toContain('Telecaller');
    const rows = await prisma.requirementReminderEmail.findMany({
      where: { requirementId: s.requirementId },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ sentById: s.rec2.id, status: 'SENT' });
    expect(rows[0]!.toEmails).toContain(s.tl.email);
    expect(rows[0]!.toEmails).not.toContain(s.rec1.email);

    await covers.processDue(new Date(Date.now() + 2 * 86_400_000));
    await post(rec2, url).expect(404);
    await post(rec1, url).expect(200);
  });
});
